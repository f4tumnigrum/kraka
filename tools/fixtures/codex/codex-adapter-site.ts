import { realpathSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  DeliveryIdSchema,
  ExecutorInstanceIdSchema,
  MessageIdSchema,
  ObjectVersionSchema,
  type CapabilityId,
} from "@kraka/protocol";
import type {
  AdapterAttachment,
  AdapterCommand,
  AdapterEventPayload,
  ExecutorRegistration,
  ExecutorSession,
  SessionSetup,
} from "@kraka/environment";
import { codexFamily } from "@kraka/adapter-codex";
import type { AdvertisedActions } from "./codex-session-peer";
import { buildPeer, peerLedger } from "./codex-turn";
import { fixture } from "../replay/replay-launch";
import { repositoryRoot } from "../shared/repository";
import { Journal } from "../shared/journal";

const observation = v.looseObject({ event: v.string(), session: v.string(), root: v.string() });
export type PeerNote = v.InferOutput<typeof observation>;
export const delivery = () => v.parse(DeliveryIdSchema, crypto.randomUUID());
/** Everything a full Codex app-server lists beyond the basic turn. */
export const fullActions: AdvertisedActions = {
  requests: ["thread/fork", "thread/revert", "thread/turns/list", "thread/compact/start"],
  notices: [
    "thread/tokenUsage/updated",
    "turn/plan/updated",
    "item/reasoning/summaryTextDelta",
    "item/reasoning/summaryPartAdded",
    "item/reasoning/textDelta",
  ],
  server: ["item/tool/call"],
  items: ["fileChange", "reasoning", "collabAgentToolCall", "subAgentActivity"],
  inputs: { "turn/start": ["localImage"], "turn/steer": ["localImage"] },
  echoHome: true,
};
/**
 * One instance, one project directory and one control channel, with the Codex family driving the
 * compiled peer directly. No daemon is involved: the cases read what the adapter itself reports.
 */
export async function codexAdapterSite(
  dir: string,
  advertised: AdvertisedActions,
  options: { home?: boolean } = {},
) {
  const executable = await buildPeer(dir);
  const root = await mkdtemp(join(dir, "site-"));
  const cwd = realpathSync.native(await mkdtemp(join(root, "project-")));
  const home = options.home ? realpathSync.native(await mkdtemp(join(root, "home-"))) : null;
  writeFileSync(join(root, "session-actions.json"), JSON.stringify(advertised));
  const notes = new Journal<PeerNote>(),
    peers = new Set<Bun.ServerWebSocket<null>>(),
    closed: Promise<void>[] = [];
  const pending = new Map<Bun.ServerWebSocket<null>, () => void>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, s) {
      if (s.upgrade(req, { data: null })) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      data: null as null,
      open(ws) {
        peers.add(ws);
        const done = Promise.withResolvers<void>();
        pending.set(ws, done.resolve);
        closed.push(done.promise);
      },
      close(ws) {
        peers.delete(ws);
        pending.get(ws)?.();
      },
      message(_ws, raw) {
        notes.push(v.parse(observation, JSON.parse(String(raw))));
      },
    },
  });
  const ledgerPath = join(root, "peer.jsonl");
  const instanceId = v.parse(ExecutorInstanceIdSchema, "codex-rows");
  const registration: ExecutorRegistration = {
    family: "codex",
    instanceId,
    version: v.parse(ObjectVersionSchema, "1"),
    displayName: "Synthetic Codex",
    enabled: true,
    credential: null,
    driver: {
      executable,
      endpoint: null,
      configurationRoot: home,
      historyRoot: null,
      variables: {},
    },
    model: { id: "gpt-5.4", options: { effort: "medium" } },
    permission: { selected: "ask", ceiling: "edits" },
  };
  const environment = {
    PATH: process.env.PATH ?? "",
    PEER_CONTROL: "ws://127.0.0.1:" + server.port,
    PEER_HISTORY_DIRECTORY: root,
    PEER_LEDGER: ledgerPath,
    PEER_PROFILE: "ready",
    PEER_RECORDING: join(repositoryRoot, fixture),
    PEER_VERSION: "0.159.0",
    SYNTHETIC_ROWS: "site-variable",
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  };
  const probe = await codexFamily.probe(registration, cwd, { ...environment });
  const sessions: ExecutorSession[] = [];
  const setup: SessionSetup = {
    workingDirectory: cwd,
    additionalDirectories: [],
    environment: {},
    model: { id: "gpt-5.4", options: { effort: "medium" } },
    permission: { selected: "ask", ceiling: "edits" },
  };
  async function open(resume: ExecutorSession["nativeSessionId"] = null, model = setup.model) {
    const attemptId = v.parse(AttemptIdSchema, crypto.randomUUID());
    const opened = await probe.driver(sessions.length).open(resume, attemptId, { ...setup, model });
    if (opened.kind !== "ok") throw Error("Codex session rejected: " + opened.message);
    const session = opened.value;
    sessions.push(session);
    const events = new Journal<AdapterEventPayload>();
    const reading = (async () => {
      for await (const event of session.events()) events.push(event.payload);
    })().catch(() => {});
    function invoke<C extends AdapterCommand>(command: C) {
      const support = probe.declaration.matrix[command.capability as CapabilityId];
      if (!support || support.kind === "unsupported") throw Error("Row is not published");
      return session.invoke({ capabilityVersion: probe.declaration.version, support }, command);
    }
    return {
      session,
      attemptId,
      events,
      invoke,
      /** Send one input and wait for the peer to bind its root. */
      async turn(text: string, carriers: readonly AdapterAttachment[] = []) {
        const since = notes.items.length;
        const capability = carriers.some((c) => c.reference.kind === "image")
          ? "submitImageInput"
          : carriers.length
            ? "submitFileInput"
            : "submitTextInput";
        const reply = await invoke({
          kind: "deliverInput",
          capability,
          deliveryId: delivery(),
          attemptId,
          input: {
            id: v.parse(MessageIdSchema, crypto.randomUUID()),
            text,
            references: [],
            attachments: carriers.map((c) => c.reference),
          },
          ...(carriers.length && { carriers }),
        });
        if (reply.kind !== "ok") return { reply, note: null };
        return { reply, note: await notes.until((n) => n.event === "turn", since, 10000) };
      },
      async close() {
        await session.close("finished");
        await reading;
      },
    };
  }
  return {
    cwd,
    home,
    root,
    probe,
    notes,
    open,
    ledger: peerLedger(ledgerPath),
    /** Tell the peer process that owns this session to act. */
    act(action: string) {
      for (const peer of peers) peer.send(action);
    },
    note: (event: string, since = 0) => notes.until((n) => n.event === event, since, 10000),
    async close() {
      for (const session of sessions) await session.close("shutdown").catch(() => {});
      await Promise.all(closed);
      await server.stop(true);
    },
  };
}
