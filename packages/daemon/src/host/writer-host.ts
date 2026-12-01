import { openAccessHost } from "../connection/access";
import { attachFlow, type SocketApplication } from "../connection/flow-socket";
import { localOwnerReads } from "../connection/local-owner-reads";
import {
  localOwnerSchema,
  localOwnerSocket,
  type CommandSession,
} from "../connection/local-owner-socket";
import { createPublicKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  measureWriterStartup,
  markStartupDetail,
  type WriterStartupMark,
} from "@kraka/environment";
import { checkBusinessUpgrade, type PermissionItem } from "@kraka/protocol";
import * as v from "valibot";
import { threadWork, type ReplayWriter } from "../work/thread-work";
import type { WriterSetup } from "../work/writer-setup";
import { openWriterBase } from "./writer-base";

type Session =
  | CommandSession
  | { app: SocketApplication; flow: ReturnType<typeof attachFlow> | null };
export function startWriter<H extends object>(
  stateDir: string,
  replay: ReplayWriter<H>,
  setup?: WriterSetup,
) {
  return measureWriterStartup((mark) => openDurableWriter(stateDir, replay, setup, mark));
}
async function openDurableWriter<H extends object>(
  stateDir: string,
  replay: ReplayWriter<H>,
  setup: WriterSetup | undefined,
  mark: WriterStartupMark,
) {
  const base = await openWriterBase(stateDir, {
    mark,
    setup: () => setup,
    ...(replay?.recovery ? { recovery: replay.recovery } : {}),
  });
  if (base.kind !== "writer") return base;
  const { lock, store: transaction } = base;
  const { executors, stops, portDiscovery } = base.services;
  const probe = base.setup.probe;
  const cleanup = new AsyncDisposableStack();
  let ownedAccess: Awaited<ReturnType<typeof openAccessHost>> | undefined;
  // Deferred first, closed last. A writer closes its listener and sockets, then its work, then
  // the features, then the access host it opened itself, then the store, then the lock.
  cleanup.defer(base.releaseLock);
  cleanup.defer(base.closeStore);
  cleanup.defer(() => ownedAccess?.close());
  cleanup.defer(base.closeFeatures);
  try {
    const owner = v.parse(
      localOwnerSchema,
      JSON.parse(readFileSync(join(lock.lease.stateDirectory, "local-owner.json"), "utf8")),
    );
    markStartupDetail("owner.read");
    const key = createPublicKey(owner.publicKey);
    if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1")
      throw new Error("Local owner requires a P-256 public key");
    const granted = new Set(owner.permissions);
    const actor = {
      id: owner.principalId,
      environmentId: lock.lease.environmentId,
      allows: (permission: PermissionItem) => granted.has(permission),
    };
    markStartupDetail("owner.key");
    mark("owner");
    const authHost = setup?.options?.accessHost ?? (await openAccessHost(stateDir));
    if (!setup?.options?.accessHost) ownedAccess = authHost;
    if (authHost.identity.id !== lock.lease.environmentId)
      throw Error("Access identity conflicts with durable writer");
    mark("access");
    const reads = localOwnerReads(transaction, actor);

    const sockets = new Set<Bun.ServerWebSocket<Session>>();
    const work = threadWork(
      transaction,
      authHost,
      actor,
      { executors, stops, portDiscovery },
      replay,
      base.setup,
      reads.changed,
    );
    const { openThread } = work;
    const commands = localOwnerSocket({
      store: transaction,
      owner,
      key,
      instanceId: lock.lease.instanceId,
      services: work.services,
      startThread: work.startUncapped,
      executors,
      recipients: work.recipients,
      reads,
      probe,
      accepting: () => work.accepting,
    });
    let stopping: Promise<void> | undefined;
    const stopWork = () => (stopping ??= work.close());
    cleanup.defer(stopWork);
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req, server) {
        const url = new URL(req.url);
        if (!work.accepting || url.hostname !== "127.0.0.1")
          return new Response(null, { status: 403 });
        const origin = req.headers.get("Origin");
        const fixture = probe.browserFixture;
        if (url.pathname === "/ws") {
          const admission = checkBusinessUpgrade(
            url.pathname + url.search,
            origin !== null ? [origin] : [],
            fixture ? [server.url.origin] : [],
            URL,
          );
          if (admission.kind === "reject") return new Response(null, { status: admission.status });
          const app = await openThread(admission.nonce);
          if (!app) return new Response(null, { status: 403 });
          const observe = probe.observeFrame;
          if (observe)
            app.write = (wire, send) => {
              const result = send(wire);
              if (result !== 0) observe(app.epoch, wire);
              return result;
            };
          if (server.upgrade(req, { data: { app, flow: null } })) return;
          return new Response(null, { status: 400 });
        }
        if (
          fixture &&
          req.method === "GET" &&
          !url.search &&
          (origin === null || origin === server.url.origin)
        ) {
          const page = fixture(url.pathname);
          if (page) return page;
        }
        if (origin !== null) return new Response(null, { status: 403 });
        if (/^\/instance\/[0-9a-f]{48}$/.test(url.pathname)) {
          if (url.search === "?idle" && work.busy) return new Response(null, { status: 409 });
          const answer = lock.confirm(url.pathname.slice(10) + url.search);
          return new Response(answer, { status: answer ? 200 : 503 });
        }
        if (
          url.pathname === "/commands" &&
          !url.search &&
          server.upgrade(req, { data: commands.begin() })
        )
          return;
        return new Response(null, { status: 404 });
      },
      websocket: {
        data: {} as Session,
        open(ws) {
          sockets.add(ws);
          if ("app" in ws.data) ws.data.flow = attachFlow(ws.data.app, ws);
          else commands.opened(ws, ws.data);
        },
        async message(ws, frame) {
          try {
            if ("app" in ws.data) {
              if (!work.accepting) throw Error("Writer closed");
              ws.data.flow?.peer.input(frame);
              ws.data.flow?.wake();
            } else await commands.message(ws, ws.data, frame);
          } catch {
            ws.close(1007);
          }
        },
        drain(ws) {
          if ("app" in ws.data) {
            ws.data.flow?.peer.drain();
            ws.data.flow?.wake();
          }
        },
        close(ws) {
          if ("app" in ws.data) ws.data.flow?.dispose();
          commands.closed(ws);
          sockets.delete(ws);
        },
      },
    });
    cleanup.defer(async () => {
      for (const ws of sockets) ws.close(1001);
      stopWork();
      await server.stop(true);
    });
    mark("listener");
    let instance!: ReturnType<typeof lock.publish>;
    work.recover(() => {
      mark("registerRecovery");
      instance = lock.publish(`ws://127.0.0.1:${server.port}/commands`);
      mark("publish");
    });
    let closing: Promise<void> | undefined;
    return {
      kind: "ready" as const,
      instance,
      quotaCounts: () => work.accountQuota.refreshes.counts(),
      openThread,
      /** What this writer gives every source of requests. An identity port in front of it needs it. */
      services: work.services,
      recovered: work.recovered,
      close: () => (closing ??= cleanup.disposeAsync()),
    };
  } catch (e) {
    await cleanup.disposeAsync();
    throw e;
  }
}
