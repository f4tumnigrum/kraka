import { expect } from "bun:test";
import { join } from "node:path";
import * as v from "valibot";
import {
  ProjectIdSchema,
  ExecutorInstanceIdSchema,
  type AttemptId,
  type RoundId,
} from "@kraka/protocol";
import { openDeviceCredentials } from "@kraka/cli-client";
import { SqliteThreadCache } from "@kraka/cli-client";
import { browserSocketFactory } from "@kraka/browser-host/testing";
import { connectReplica } from "../common/thread-resume";
import { accepted } from "../common/writer-fixture";
import { connectDevice } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { Journal } from "../shared/journal";
import { startInstalled, pairingRecord, runIdentity, disposableRelease } from "../common/installed";
import { terminate } from "../shared/replay-process";
import { dispatchObservationMs } from "../common/observation";

type Site = Parameters<Parameters<typeof disposableRelease>[1]>[0];
const entry = v.object({
  kind: v.string(),
  pid: v.number(),
  service: v.string(),
  id: v.optional(v.string()),
  sessionID: v.optional(v.string()),
  url: v.optional(v.string()),
});
const content = { text: "Continue", references: [], attachments: [] };
export async function openOpenCodeFixture(
  site: Site,
  dir: string,
  executable: string,
  owned: boolean,
) {
  const ledger = new Journal<v.InferOutput<typeof entry>>();
  const holds = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
  let heldHistory: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let draining = false;
  const control = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(r) {
      const e = v.parse(entry, await r.json());
      if (!draining && e.kind === "postSeen" && e.id) {
        const held = Promise.withResolvers<void>();
        holds.set(e.id, held);
        ledger.push(e);
        await held.promise;
      } else {
        ledger.push(e);
        if (!draining && e.kind === "history" && heldHistory) await heldHistory.promise;
      }
      return new Response("ok");
    },
  });
  const peer = owned
    ? null
    : Bun.spawn([executable, "serve", "--hostname", "127.0.0.1", "--port", "0"], {
        env: { ...process.env, PEER_CONTROL: control.url.href },
        stdout: "ignore",
        stderr: "inherit",
      });
  let daemon: ReturnType<typeof startInstalled> | undefined;
  const cleanup: (() => void | Promise<void>)[] = [];
  let observeWindowsExit: (() => void) | undefined;
  async function close() {
    draining = true;
    heldHistory?.resolve();
    for (const h of holds.values()) h.resolve();
    try {
      for (const item of cleanup.reverse()) await item();
      await daemon?.close();
      if (owned) {
        observeWindowsExit?.();
        if (process.platform !== "win32" && ledger.items.some((e) => e.kind === "ready")) {
          const started = ledger.items.find((e) => e.kind === "ready")!;
          await ledger.until((e) => e.kind === "exit" && e.pid === started.pid);
          expect(() => process.kill(started.pid, 0)).toThrow();
        }
      } else {
        const started = ledger.items.find((e) => e.kind === "ready");
        if (started?.url)
          expect(await (await fetch(started.url + "/api/info")).json()).toMatchObject({
            pid: started.pid,
            paths: { tmp: started.service },
          });
      }
    } finally {
      if (peer) await terminate(peer);
      await control.stop(true);
    }
  }
  try {
    const external = owned ? null : await ledger.until((e) => e.kind === "ready");
    daemon = startInstalled(site, "--print-pairing");
    const publication = await daemon.ready(),
      pair = await daemon.next(pairingRecord),
      { identity, principal } = await daemon.register();
    expect(await runIdentity(site)).toBe(publication.environmentId);
    const credentials = await openDeviceCredentials(join(site.client, "device.sqlite"));
    cleanup.push(() => credentials.close());
    const u = new URL(pair.url),
      projectId = v.parse(ProjectIdSchema, new URLSearchParams(u.hash.slice(1)).get("projectId"));
    const client = await connectDevice(
      u.origin,
      identity,
      credentials,
      principal,
      (address, receive) => {
        const ws = browserSocketFactory(address, (e) => {
          if (e.kind === "message" && typeof e.data === "string")
            receive({ kind: "frame", value: JSON.parse(e.data) });
          else if (e.kind === "close") receive({ kind: "closed", code: e.code });
        });
        return { send: (f) => ws.send(JSON.stringify(f)), close: (c) => ws.close(c, "") };
      },
    );
    cleanup.push(() => client.close());
    const cache = new SqliteThreadCache(join(dir, "reader.sqlite"), "opencode");
    cleanup.push(() => cache.close());
    const reader = await connectReplica(publication.endpoint, identity, client, cache, {
      minor: 2,
      timeline: true,
      subprotocol: "kraka.thread.v1",
    });
    cleanup.push(() => reader.close());
    const instanceId = v.parse(ExecutorInstanceIdSchema, "opencode");
    accepted(
      await client.request({
        method: "executor.configure",
        commandId: commandId(),
        payload: {
          expectedVersion: null,
          registration: {
            family: "opencode",
            instanceId,
            enabled: true,
            displayName: "OpenCode",
            driver: {
              executable: owned ? executable : null,
              endpoint: external?.url ?? null,
              configurationRoot: null,
              historyRoot: null,
              variables: owned
                ? { PEER_CONTROL: { kind: "literal", value: control.url.href } }
                : {},
            },
            credential: null,
            model: null,
            permission: { selected: "ask", ceiling: "edits" },
          },
        },
      }),
      "executorConfigured",
    );
    const refreshed = accepted(
      await client.request({
        method: "executor.refresh",
        commandId: commandId(),
        payload: { instanceId, projectId },
      }),
      "executorRefreshed",
    );
    const ready = await ledger.until((e) => e.kind === "ready");
    if (owned && process.platform === "win32")
      observeWindowsExit = (await import("../common/terminal-exit")).observeExit(ready.pid);
    const url = ready.url;
    if (!url) throw Error("Missing peer URL");
    const first = accepted(
      await client.request({
        method: "thread.start",
        commandId: commandId(),
        payload: { instanceId, projectId, worktreeId: null, content },
      }),
      "threadStarted",
    );
    const sub = await reader.client.open(first.threadId, null, true);
    await sub.receipt;
    const rows = () => Object.values(cache.read().rows).flatMap((r) => (r.row ? [r.row] : []));
    const readRound = (id: RoundId = first.roundId) =>
      rows().flatMap((r) => (r.objectType === "round" && r.value.id === id ? [r.value] : []))[0];
    const observations = () =>
      rows().flatMap((r) =>
        r.objectType === "timelineItem" && r.value.kind === "executorObservation" ? [r.value] : [],
      );
    const wait = (predicate: () => boolean, label: string) => reader.until(predicate, label, 10000);
    const request = async (suffix: string, data?: unknown) => {
      const r = await fetch(
        url + "/control/" + suffix,
        data === undefined ? {} : { method: "POST", body: JSON.stringify(data) },
      );
      if (!r.ok) throw Error("Fixture control failed");
      return r;
    };
    let seq = 0;
    const emitted = new Map<string, object>();
    const posts = () => ledger.items.filter((e) => e.kind === "postSeen");
    const post = async (index: number) => {
      await ledger.until(
        (e) => e.kind === "postSeen" && posts().length > index,
        0,
        dispatchObservationMs,
      );
      const e = posts()[index];
      if (!e?.id || !e.sessionID) throw Error("Missing native post");
      return { id: e.id, sessionID: e.sessionID };
    };
    const event = async (
      type: string,
      sessionID: string,
      fields: object = {},
      id = "evt_" + ++seq,
      created = Date.now(),
    ) => {
      const frame = emitted.get(id) ?? {
        type,
        id,
        created,
        data: { sessionID, ...fields },
        durable: { aggregateID: sessionID, seq: ++seq, version: 1 },
      };
      emitted.set(id, frame);
      await request("emit", frame);
      return id;
    };
    const holdHistory = () => {
      const held = Promise.withResolvers<void>();
      const since = ledger.items.length;
      heldHistory = held;
      return {
        seen: () => ledger.until((e) => e.kind === "history", since),
        release: () => {
          held.resolve();
          heldHistory = undefined;
        },
      };
    };
    const history = (rows: unknown[]) => request("history", rows);
    const linkedRoot = async (
      kind: "started" | "succeeded",
      p: Awaited<ReturnType<typeof post>>,
      root: string,
    ) => {
      const id = "evt_" + ++seq;
      await history([
        {
          type: "idle",
          id: "msg_" + id,
          parentID: p.id,
          sourceEventID: id,
          sourceID: id,
          executionID: root,
        },
      ]);
      return event("session.execution." + kind, p.sessionID, {}, id);
    };
    const steer = async (attemptId: AttemptId) =>
      accepted(
        await reader.client.rpc("input.steer", {
          threadId: first.threadId,
          attemptId,
          mode: "insertCurrent",
          content,
        }),
        "inputScheduled",
      );
    const send = async () =>
      accepted(
        await reader.client.rpc("input.send", { threadId: first.threadId, content }),
        "inputScheduled",
      );
    return {
      close,
      first,
      refreshed,
      readRound,
      observations,
      wait,
      post,
      event,
      history,
      linkedRoot,
      holdHistory,
      steer,
      send,
      release: (id: string) => holds.get(id)?.resolve(),
      ledger: async () =>
        v.parse(
          v.array(
            v.object({
              id: v.string(),
              sessionID: v.string(),
              payload: v.object({ text: v.string() }),
            }),
          ),
          await (await request("ledger")).json(),
        ),
    };
  } catch (e) {
    const detail = daemon?.stderrTail();
    await close();
    throw Error(String(e) + " " + detail, { cause: e });
  }
}
