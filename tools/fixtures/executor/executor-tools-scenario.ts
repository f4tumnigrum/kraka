import { createPrivateKey, sign as signP256 } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  DEFAULT_DEVICE_PERMISSIONS,
  CommandReceiptSchema,
  RequestSignerSchema,
  ExecutorPrincipalSchema,
  MessageIdSchema,
  type ThreadId,
  type AttemptId,
  type CommandId,
} from "@kraka/protocol";
import { InstancePublicationSchema, openReceiptReader } from "@kraka/environment";
import { connectCommands } from "@kraka/cli-client";
import { SqliteThreadCache } from "@kraka/cli-client";
import { executorPublicKey } from "@kraka/daemon/testing";
import { connectReplica } from "../common/thread-resume";
import { connectGitClient } from "@kraka/cli-client";
import { startPairedProject } from "../common/paired-project";
import { accepted } from "../common/writer-fixture";
import { seedGit, git } from "../shared/seed-git";
import { dispatchObservationMs } from "../common/observation";
import { Journal } from "../shared/journal";
import { terminate, within, withState } from "../shared/replay-process";
import type { ToolWriterName } from "./tool-writer-scenarios";
import { commandId as id } from "../shared/command-id";

const row = v.object({
  event: v.string(),
  attempt: v.optional(v.string()),
  id: v.optional(v.string()),
  commandId: v.optional(v.string()),
  messageId: v.optional(v.string()),
  text: v.optional(v.string()),
  kind: v.optional(v.string()),
  publication: v.optional(InstancePublicationSchema),
  result: v.optional(v.unknown()),
  receipt: v.optional(CommandReceiptSchema),
  setup: v.optional(
    v.object({
      workingDirectory: v.string(),
      model: v.object({ id: v.string(), options: v.record(v.string(), v.unknown()) }),
      permission: v.object({ selected: v.string() }),
    }),
  ),
  instanceId: v.optional(v.string()),
  session: v.optional(v.string()),
  epoch: v.optional(v.number()),
  point: v.optional(v.string()),
  taskId: v.optional(v.string()),
  transferId: v.optional(v.string()),
  attachmentId: v.optional(v.string()),
  offsetBytes: v.optional(v.number()),
  at: v.optional(v.number()),
  expired: v.optional(v.number()),
  references: v.optional(v.array(v.unknown())),
  claims: v.optional(v.array(v.unknown())),
  parentMessageId: v.optional(v.string()),
  returnedAt: v.optional(v.number()),
  reason: v.optional(v.string()),
});
const storedRound = v.looseObject({
  attempt: v.looseObject({ attemptId: v.string(), phase: v.looseObject({ kind: v.string() }) }),
});
export { git as fixtureGit };

const toolWriter = join(import.meta.dir, "tool-writer.ts");
async function openScenario(dir: string, stop: string, writer: ToolWriterName = "executor-tools") {
  const pairing = await startPairedProject({
    stateDir: dir,
    projectId: "bootstrap",
    requests: [["thread.view"]],
  });
  const host = join(pairing.stateDir, "host"),
    repo = seedGit(dir);
  const cwd = repo.path;
  console.log(
    "Executor checkout fixture",
    repo.version,
    process.env.ImageOS ?? process.platform,
    process.env.ImageVersion ?? "",
  );
  const device = pairing.owner.device;
  const signer = { kind: "device" as const, deviceId: device.deviceId, keyId: device.keyId };
  writeFileSync(
    join(host, "local-owner.json"),
    JSON.stringify({
      principalId: pairing.owner.principal.id,
      signer,
      publicKey: executorPublicKey(device.publicKey).export({ format: "pem", type: "spki" }),
      permissions: DEFAULT_DEVICE_PERMISSIONS,
    }),
    { mode: 0o600 },
  );
  const log = new Journal<v.InferOutput<typeof row>>();
  const seen = (raw: unknown) => log.push(v.parse(row, raw));
  const peer = Bun.spawn([process.execPath, join(import.meta.dir, "executor-tool-client.ts")], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "inherit",
    ipc: seen,
  });
  /**
   * What the writer has stored about each attempt, for the message of a wait that ran out. The
   * events say what the writer reported; the phases say where it stopped. An attempt that is
   * `armed` has not reached its executor yet, and one left `unobserved` had its dispatch fail,
   * which the writer reports nowhere else.
   */
  const storedAttempts = () => {
    try {
      const db = openReceiptReader(host);
      try {
        return JSON.stringify(
          db
            .query<{ data: string }, []>("SELECT data FROM rounds")
            .all()
            .map((stored) => {
              const { attempt } = v.parse(storedRound, JSON.parse(stored.data));
              return `${attempt.attemptId}=${attempt.phase.kind}`;
            }),
        );
      } finally {
        db.close(true);
      }
    } catch (error) {
      return "unreadable, " + (error instanceof Error ? error.message : String(error));
    }
  };
  const until = async (
    event: string,
    fields: {
      id?: string;
      attempt?: string;
      text?: string;
      taskId?: string;
      transferId?: string;
      commandId?: string;
      messageId?: string;
      attachmentId?: string;
      offsetBytes?: number;
      at?: number;
    } = {},
    since = 0,
    ignoreUnmatchedErrors = false,
  ) => {
    const entry = await log
      .until(
        (x) =>
          (x.event === "error" && !(ignoreUnmatchedErrors && x.id !== fields.id)) ||
          (x.event === event &&
            Object.entries(fields).every(([k, value]) => Reflect.get(x, k) === value)),
        since,
        dispatchObservationMs,
      )
      .catch((e) => {
        throw Error(
          "Missing " +
            event +
            "; observed " +
            log.items
              .slice(-10)
              .map((x) => x.event)
              .join(", ") +
            ". Attempts in the writer's database, each with its phase: " +
            storedAttempts(),
          { cause: e },
        );
      });
    if (entry.event === "error") throw Error(entry.reason ?? "Fixture error");
    return entry;
  };
  const toolSigner = v.object({ signer: RequestSignerSchema.options[1], privateKey: v.string() });
  const toolKeys = new Map<string, v.InferOutput<typeof toolSigner>>();
  async function launch(stage: string, hold: boolean) {
    const since = log.items.length;
    const child = Bun.spawn(
      [process.execPath, toolWriter, writer, host, stage, hold ? "hold" : "run"],
      {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "inherit",
        ipc(raw: unknown) {
          const msg = v.parse(v.object({ event: v.string() }), raw);
          if (msg.event === "tools") {
            const offer = v.parse(v.object({ attempt: v.string(), tools: v.unknown() }), raw);
            const [tool] = v.parse(v.array(v.object({ configuration: toolSigner })), offer.tools);
            if (tool) toolKeys.set(offer.attempt, tool.configuration);
            peer.send({ action: "install", ...offer });
            return;
          }
          seen(raw);
        },
      },
    );
    try {
      const ready = await until("ready", {}, since);
      if (!ready.publication) throw Error("Missing publication");
      const client = await connectCommands(
        ready.publication,
        signer,
        (value) => device.sign(value),
        () => {},
      );
      return { child, client, publication: ready.publication };
    } catch (e) {
      await terminate(child);
      throw e;
    }
  }
  const caches: SqliteThreadCache[] = [];
  const sockets: Awaited<ReturnType<typeof connectReplica>>[] = [];
  let active: Awaited<ReturnType<typeof launch>> | undefined;
  const current = () => {
    if (!active) throw Error("Writer unavailable");
    return active;
  };
  async function control(action: string, fields: object = {}) {
    const key = id(),
      since = log.items.length;
    current().child.send({ id: key, action, ...fields });
    return (await until("ack", { id: key }, since, action === "close")).result;
  }
  async function disconnect() {
    await Promise.allSettled(sockets.splice(0).map((socket) => socket.close()));
    for (const c of caches.splice(0)) c.close();
  }
  async function close() {
    const writer = active;
    try {
      await disconnect();
      if (writer) {
        writer.client.close();
        try {
          if (writer.child.exitCode === null && writer.child.signalCode === null) {
            try {
              await control("close");
            } catch (error) {
              if (writer.child.exitCode === null && writer.child.signalCode === null) throw error;
            }
          }
          await writer.child.exited;
        } finally {
          await terminate(writer.child);
        }
      }
    } finally {
      try {
        if (peer.exitCode === null && peer.signalCode === null) {
          peer.send({ action: "close" });
          await within(peer.exited, 15000, "Executor tools client shutdown");
        }
      } finally {
        await terminate(peer);
        await pairing.close();
      }
    }
  }
  try {
    active = await launch(stop, false);
    const project = accepted(
      (await active.client.send("project.register", { realPath: realpathSync.native(cwd) }))
        .receipt,
      "projectRegistered",
    ).project;
    await pairing.host.control("project", {
      projectId: project.id,
      threadId: "provisioned-thread",
    });
    const mobile = pairing.clients[0];
    if (!mobile) throw Error("Missing second device");
    for (const permission of ["thread.view", "owner.decide", "term.input"] as const) {
      const granted = await pairing.owner.request({
        commandId: id(),
        method: "access.grant",
        payload: {
          target: { kind: "project", projectId: project.id },
          principalId: mobile.principal.id,
          permission,
          inheritance: "children",
          modeCeiling: "ask",
        },
      });
      if (granted.kind !== "accepted") throw Error("Could not grant second device scope");
    }
    async function config(
      instanceId: string,
      model: string,
      version: string | null = null,
      displayName = instanceId,
    ) {
      const r = await current().client.send("executor.configure", {
        expectedVersion: version,
        registration: {
          family: "replay",
          instanceId,
          enabled: true,
          displayName,
          driver: {
            executable: null,
            endpoint: null,
            historyRoot: null,
            configurationRoot: null,
            variables: {},
          },
          credential: null,
          model: { id: model, options: {} },
          permission: { ceiling: "open", selected: "edits" },
        },
      });
      accepted(r.receipt, "executorConfigured");
      accepted(
        (await current().client.send("executor.refresh", { projectId: project.id, instanceId }))
          .receipt,
        "executorRefreshed",
      );
    }
    await config("primary", "model-a");
    await config("secondary", "model-b");
    const read = <T>(run: (db: ReturnType<typeof openReceiptReader>) => T) => {
      const db = openReceiptReader(host);
      try {
        return run(db);
      } finally {
        db.close(true);
      }
    };
    return {
      project,
      pairing,
      host,
      log,
      until,
      control,
      config,
      cwd,
      close,
      send(method: string, payload: unknown, command: CommandId = id()) {
        return current().client.send(method, payload, command);
      },
      gitClient(onUpdate: Parameters<typeof connectGitClient>[2]) {
        const device = pairing.owner.device;
        return connectGitClient(
          current().publication.endpoint,
          {
            identity: pairing.identity,
            principal: pairing.owner.principal,
            signer: { kind: "device", deviceId: device.deviceId, keyId: device.keyId },
            sign: (message) => device.sign(message),
          },
          onUpdate,
        );
      },
      read,
      async start(text: string, isolated = false) {
        const r = accepted(
          (
            await current().client.send("thread.start", {
              projectId: project.id,
              worktreeId: isolated ? crypto.randomUUID() : null,
              content: { text, references: [], attachments: [] },
            })
          ).receipt,
          "threadStarted",
        );
        await until("installed", { attempt: r.attemptId });
        await until("start", { attempt: r.attemptId });
        return r;
      },
      async executorSocket(attempt: AttemptId, threadId: ThreadId, minor: 0 | 1 | 2 | 3 = 0) {
        const key = toolKeys.get(attempt),
          opened = await until("open", { attempt });
        if (!key) throw Error("Missing installed key");
        const cache = new SqliteThreadCache(join(dir, crypto.randomUUID() + ".sqlite"), "executor");
        caches.push(cache);
        const privateKey = createPrivateKey(key.privateKey);
        const socket = await connectReplica(
          current().publication.endpoint,
          pairing.identity,
          {
            signer: key.signer,
            principal: v.parse(ExecutorPrincipalSchema, {
              kind: "executor",
              id: key.signer.principalId,
              executorInstanceId: opened.instanceId,
              threadId,
              attemptId: attempt,
            }),
            sign: async (text) =>
              signP256("sha256", Buffer.from(text), {
                key: privateKey,
                dsaEncoding: "ieee-p1363",
              }).toString("base64url"),
          },
          cache,
          { minor },
        );
        sockets.push(socket);
        return socket;
      },
      async callTool(
        attempt: AttemptId,
        name: string,
        payload: unknown,
        command: CommandId = id(),
        fresh = false,
      ) {
        const since = log.items.length;
        peer.send({ action: "call", attempt, name, payload, id: command, fresh });
        const done = await until("completed", { id: command, attempt }, since);
        if (!done.receipt) throw Error("Missing receipt");
        return done.receipt;
      },
      /** Send a tool call whose reply the case does not wait for. */
      postTool(attempt: AttemptId, name: string, payload: unknown, command: CommandId) {
        peer.send({ action: "call", attempt, name, payload, id: command });
      },
      async device(
        which: "owner" | "mobile",
        thread: ThreadId,
        minor: 0 | 1 | 2 | 3 = 1,
        options: Parameters<typeof connectReplica>[4] = {},
      ) {
        const dev = which === "owner" ? pairing.owner : mobile;
        const cache = new SqliteThreadCache(join(dir, crypto.randomUUID() + ".sqlite"), which);
        caches.push(cache);
        const socket = await connectReplica(
          current().publication.endpoint,
          pairing.identity,
          dev,
          cache,
          { ...options, minor },
        );
        sockets.push(socket);
        const sub = await socket.client.open(thread, null);
        if ((await sub.receipt).kind !== "accepted") throw Error("Denied thread read");
        await socket.until(() => socket.heads.length > 0, "installed thread");
        return { ...socket, deviceId: dev.device.deviceId };
      },
      async restart(hold: boolean) {
        await disconnect();
        const old = current();
        old.client.close();
        old.child.kill("SIGKILL");
        await old.child.exited;
        active = undefined;
        active = await launch("", hold);
      },
      async input(threadId: ThreadId, text: string) {
        return accepted(
          (
            await current().client.send("input.send", {
              threadId,
              content: { text, references: [], attachments: [] },
            })
          ).receipt,
          "inputScheduled",
        );
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
export type ToolScenario = Awaited<ReturnType<typeof openScenario>>;
export async function toolScenario(
  run: (f: ToolScenario) => Promise<void>,
  stop = "",
  writer?: ToolWriterName,
) {
  await withState(async (dir) => {
    const f = await openScenario(dir, stop, writer);
    try {
      await run(f);
    } finally {
      await f.close();
    }
  });
}
