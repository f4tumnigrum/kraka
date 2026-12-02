import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  canonicalJson,
  CommandIdSchema,
  CommandReceiptSchema,
  ControlContentReceiver,
  DataMessageSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  FlowPeer,
  HostInstanceIdSchema,
  NativeItemIdSchema,
  P256PublicKeySchema,
  PrincipalIdSchema,
  RoundIdSchema,
  ThreadIdSchema,
  type CommandReceipt,
  type ControlMessage,
  type DataMessage,
  type SignedRequest,
  type WireMessage,
} from "@kraka/protocol";
import {
  acceptFirstInput,
  GitStatusCache,
  inputHistory,
  openStore,
  openWriter,
  ownerForUpload,
  readThread,
  registerProject,
  type ExecutorToolGrant,
} from "@kraka/environment";
import { AccountQuota } from "../executor/account-quota";
import type { ExecutorToolHost } from "../executor/executor-tool-host";
import type { ExecutorInstances } from "../executor/executor-instances";
import { PreviewHostManager } from "../preview/preview-host";
import { openWriterServices } from "../writer-features/lifecycle";
import { openAccessHost } from "./access";
import { attachFlow } from "./flow-socket";
import { LiveContent } from "./live-content";
import { utf8 } from "@kraka/protocol/utf8";
import type { WriterServices } from "../signed-requests/context";
import { writerProbe, type GivenProbe } from "../work/writer-probe";
import { threadConnection } from "./thread-connection";

const limit = 30_000;
const id = () => crypto.randomUUID();
const tick = () => new Promise<void>((done) => setImmediate(done));
const every = [
  "strictSchemas",
  "signedRequests",
  "objectReplacementSync",
  "perStreamFlowControl",
  "binaryContentChunks",
  "timelineItems",
  "directoryDiff",
  "attachmentTransfers",
  "forgeConflictHistory",
  "privateSecretSubmission",
  "queueEditing",
  "scheduledTasks",
  "startFromCheckout",
  "liveContent",
] as const;
const basic = ["perStreamFlowControl", "objectReplacementSync"] as const;

function keyPair() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const { x, y } = createPublicKey(privateKey).export({ format: "jwk" });
  if (!x || !y) throw Error("Missing public point");
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x, "base64url"),
    Buffer.from(y, "base64url"),
  ]);
  return { privateKey, publicKey: v.parse(P256PublicKeySchema, point.toString("base64url")) };
}
function signed<T extends object>(body: T, key: KeyObject) {
  const signature = sign("sha256", Buffer.from(canonicalJson(body)), {
    key,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return { ...body, signature };
}
const notFound = (commandId: CommandReceipt["commandId"]): CommandReceipt => ({
  kind: "rejected",
  commandId,
  failure: { kind: "notFound" },
});
const acceptedReceipt = (commandId: string, result: object) =>
  ({ kind: "accepted", commandId, result }) as CommandReceipt;

type Overrides = Partial<
  Pick<WriterServices, "executors" | "accepting" | "upgradeEnvironment" | "liveContent">
> & {
  toolHost?: Pick<ExecutorToolHost, "call" | "canDisclose">;
  probe?: GivenProbe;
};

async function fixture() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-connection-")));
  const lock = await openWriter(dir, v.parse(HostInstanceIdSchema, id()), performance.now() + 3000);
  if (lock.kind !== "writer") throw Error(lock.kind);
  const store = openStore(lock.lease);
  const host = await openAccessHost(dir, { present: async () => true, approve: async () => true });
  const services = openWriterServices(store);
  const gitStatusCache = new GitStatusCache(Date.now);
  const accountQuota = new AccountQuota(store, services.executors);
  const previewHosts = new PreviewHostManager(
    dir,
    () => {},
    () => {},
  );
  const sessions: { dispose(): void }[] = [];
  const device = keyPair();
  const signer = {
    kind: "device" as const,
    deviceId: v.parse(DeviceIdSchema, "phone"),
    keyId: v.parse(DeviceKeyIdSchema, "phone-key"),
  };
  const registered = await host.trusted.confirm({
    kind: "bootstrap",
    environment: host.identity,
    deviceId: signer.deviceId,
    keyId: signer.keyId,
    publicKey: device.publicKey,
  });
  if (registered !== "registered") throw Error(`Owner registration ${registered}`);
  const owner = host.store.device(signer.deviceId)?.principal;
  if (!owner) throw Error("Missing owner");
  const actor = { id: owner.id, environmentId: host.identity.id, allows: () => true };
  const root = join(dir, "project");
  mkdirSync(root);
  const project = registerProject({
    transaction: store,
    environmentId: host.identity.id,
    actor,
    realPath: root,
    commandId: v.parse(CommandIdSchema, id()),
  });
  if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
    throw Error("Missing project");
  const projectId = project.result.project.id;
  const projectRoot = project.result.project.root;
  if (!projectRoot) throw Error("Missing project root");
  const workspace = {
    kind: "project" as const,
    projectId,
    directoryId: projectRoot.directoryId,
    generation: projectRoot.generation,
  };
  const started = acceptFirstInput({
    transaction: store,
    verifiedActor: actor,
    commandId: v.parse(CommandIdSchema, id()),
    threadStart: {
      projectId,
      worktreeId: null,
      content: { text: "first", references: [], attachments: [] },
    },
  });
  if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
    throw Error("Missing thread");
  const threadId = started.result.threadId;
  const calls: string[] = [];

  const executorKey = keyPair();
  const executorSigner = { kind: "executor" as const, principalId: "tool-principal", keyId: "k" };
  const grant = {
    principal: {
      kind: "executor",
      id: v.parse(PrincipalIdSchema, executorSigner.principalId),
      executorInstanceId: "primary",
      threadId,
      attemptId: "attempt",
    },
    environmentId: host.identity.id,
    keyId: executorSigner.keyId,
    publicKey: executorKey.publicKey,
    methods: new Set(),
    checkout: null,
  } as unknown as ExecutorToolGrant;
  function admitExecutor() {
    store.services.executorTools.lookup = (asked) => (asked.kind === "executor" ? grant : null);
    store.services.executorTools.isCurrent = () => true;
  }

  async function connect(
    as: "device" | "executor",
    minor: number,
    features: readonly string[],
    overrides: Overrides = {},
  ) {
    const nonce = "n".repeat(43);
    const app = await threadConnection(
      {
        store,
        host,
        executors: overrides.executors ?? services.executors,
        accountQuota,
        previewHosts,
        portDiscovery: services.portDiscovery,
        schedule() {},
        async sendInput(_actor, command) {
          calls.push("sendInput");
          return { kind: "rejected", commandId: command.commandId, failure: { kind: "notFound" } };
        },
        async startThread(_actor, request) {
          calls.push("startThread");
          return { kind: "rejected", commandId: request.commandId, failure: { kind: "notFound" } };
        },
        stopCommand: (_actor, command) => notFound(command.commandId),
        steerCommand: (_actor, command) => notFound(command.commandId),
        ...(overrides.upgradeEnvironment
          ? { upgradeEnvironment: overrides.upgradeEnvironment }
          : {}),
        accepting: overrides.accepting ?? (() => true),
        probe: writerProbe(overrides.probe),
        ...(overrides.liveContent ? { liveContent: overrides.liveContent } : {}),
      },
      {
        toolHost: (overrides.toolHost ?? {
          call: async (_grant: ExecutorToolGrant, request: SignedRequest) => {
            calls.push(`tool:${request.method}`);
            return { kind: "rejected", commandId: request.commandId, failure: { kind: "expired" } };
          },
          canDisclose: () => true,
        }) as ExecutorToolHost,
        gitStatusCache,
      },
      nonce,
    );
    if (!app) throw Error("Connection refused");
    const toClient: WireMessage[] = [],
      toServer: WireMessage[] = [],
      received: ControlMessage[] = [],
      pushed: DataMessage[] = [];
    const subscribed = new Map<number, { parts: Uint8Array[]; length: number } | null>();
    let closed: number | null = null;
    const session = attachFlow(app, {
      send(data) {
        toClient.push(data as WireMessage);
        return 1;
      },
      close(code) {
        closed = code ?? 0;
      },
    });
    sessions.push(session);
    const client = new FlowPeer(
      app.epoch,
      {
        utf8,
        now: () => performance.now(),
        write(data) {
          toServer.push(data);
          return 1;
        },
      },
      {
        control(message) {
          if (message.kind === "transport.content" && subscribed.has(message.streamId)) {
            client.receive.declare(message.streamId, message.transferId, message.byteLength);
            subscribed.set(message.streamId, { parts: [], length: message.byteLength });
          } else if (message.kind === "transport.content") content.declare(message);
          else received.push(message);
        },
        data(frame, size) {
          if (subscribed.has(frame.streamId)) {
            const transfer = subscribed.get(frame.streamId);
            if (!("payload" in frame)) pushed.push(frame.message);
            else if (transfer) {
              transfer.parts.push(frame.payload.slice());
              const bytes = Buffer.concat(transfer.parts);
              if (bytes.length === transfer.length) {
                subscribed.set(frame.streamId, null);
                pushed.push(v.parse(DataMessageSchema, JSON.parse(utf8.decode(bytes))));
              }
            }
            client.control(client.receive.consume(frame.streamId, size));
            return;
          }
          const message = content.read(frame, size);
          if (message) received.push(message);
        },
        discarded() {},
      },
    );
    const content = new ControlContentReceiver(client, 1 << 20);
    function deliver(wake = true) {
      client.pump();
      for (const data of toServer.splice(0)) session.peer.input(data);
      if (wake) session.wake();
    }
    async function settle() {
      for (let round = 0; round < 6; round++) {
        await tick();
        for (const data of toClient.splice(0)) client.input(data);
        deliver();
      }
    }
    await settle();
    const hello = received.find((message) => message.kind === "server.hello");
    if (hello?.kind !== "server.hello") throw Error("Missing hello");
    const common = {
      protocolVersion: { major: 1, minor },
      environmentId: hello.identity.id,
      connectionId: hello.connectionId,
      challengeId: hello.challengeId,
      challenge: hello.challenge,
      signer: as === "device" ? signer : executorSigner,
    };
    const key = as === "device" ? device.privateKey : executorKey.privateKey;
    let sequence = 0;
    client.control(
      signed(
        {
          kind: "client.authenticate",
          ...common,
          clientNonce: nonce,
          sequence: ++sequence,
          features,
          method: "session.authenticate",
        },
        key,
      ) as ControlMessage,
    );
    deliver();
    await settle();
    if (!received.some((message) => message.kind === "session.configuration"))
      throw Error("Session was not configured");
    return {
      hello,
      get closed() {
        return closed;
      },
      send(method: string, payload: unknown, hold = false) {
        const commandId = id();
        client.control(
          signed(
            { kind: "signedRequest", ...common, sequence: ++sequence, commandId, method, payload },
            key,
          ) as ControlMessage,
        );
        deliver(!hold);
        return commandId;
      },
      release: () => session.wake(),
      received,
      pushed,
      settle,
      async subscribe(streamId: number, threadId: string) {
        subscribed.set(streamId, null);
        client.receive.open(streamId);
        const subscriptionId = id();
        const opened = await this.ask("subscription.openThread", {
          subscriptionId,
          streamId,
          threadId,
          knownWindow: [],
          after: null,
          recheckTodos: [],
        });
        if (opened?.kind !== "accepted") throw Error("Subscription refused");
        return subscriptionId;
      },
      async receipt(commandId: string) {
        await settle();
        return (
          received.find(
            (message) =>
              (message.kind === "accepted" ||
                message.kind === "rejected" ||
                message.kind === "programError") &&
              message.commandId === commandId,
          ) ?? null
        );
      },
      async ask(method: string, payload: unknown) {
        return this.receipt(this.send(method, payload));
      },
    };
  }
  return {
    store,
    host,
    projectId,
    workspace,
    threadId,
    calls,
    grant,
    signer,
    connect,
    admitExecutor,
    denyAll() {
      host.store.ceiling = () => null;
    },
    accessChanged() {
      const other = new Database(join(dir, "access.sqlite"));
      try {
        other.run(`PRAGMA user_version=${Math.floor(Math.random() * 1e6) + 1}`);
      } finally {
        other.close(true);
      }
    },
    async close() {
      for (const session of sessions) session.dispose();
      await gitStatusCache.close();
      await accountQuota.refreshes.close();
      await previewHosts.close();
      await services.close();
      store.db.close(true);
      host.close();
      lock.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
async function withFixture(run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const f = await fixture();
  try {
    await run(f);
  } finally {
    await f.close();
  }
}
const failure = (receipt: ControlMessage | null) =>
  receipt?.kind === "rejected" ? receipt.failure.kind : receipt?.kind;

test(
  "the hello lists fourteen features in a fixed order at minor 5",
  () =>
    withFixture(async (f) => {
      const phone = await f.connect("device", 3, every);
      expect(phone.hello.features).toEqual([...every]);
      expect(phone.hello.protocolVersion).toEqual({ major: 1, minor: 5 });
    }),
  limit,
);

const reference = { kind: "file", id: "attachment", version: "1" };
const content = (attachments: unknown[]) => ({ text: "x", references: [], attachments });
const attachmentRows = (f: { projectId: string; threadId: string }) =>
  [
    [
      "attachment.upload",
      {
        transferId: id(),
        attachmentId: id(),
        target: { kind: "thread", threadId: f.threadId },
        byteLength: 4,
        mediaType: "text/plain",
      },
      "accepted",
      null,
    ],
    ["attachment.status", { attachmentId: "missing" }, "notFound", null],
    ["attachment.release", { attachmentId: "missing" }, "notFound", null],
    [
      "attachment.download",
      { transferId: id(), threadId: f.threadId, attachment: reference, streamId: 1 },
      "notFound",
      null,
    ],
    [
      "input.send",
      { threadId: f.threadId, content: content([reference]) },
      "notFound",
      { threadId: f.threadId, content: content([]) },
    ],
    [
      "thread.start",
      { projectId: f.projectId, worktreeId: null, content: content([reference]) },
      "notFound",
      { projectId: f.projectId, worktreeId: null, content: content([]) },
    ],
    [
      "todo.answer",
      {
        threadId: f.threadId,
        todoRequestId: "missing",
        answers: [{ questionKey: "q", answer: "a", attachments: [reference] }],
      },
      "notFound",
      {
        threadId: f.threadId,
        todoRequestId: "missing",
        answers: [{ questionKey: "q", answer: "a" }],
      },
    ],
  ] as const;

test(
  "a request that names an attachment is unsupported without the feature or below minor 3",
  () =>
    withFixture(async (f) => {
      const withoutFeature = await f.connect("device", 3, basic);
      const belowMinor = await f.connect("device", 2, [...basic, "attachmentTransfers"]);
      const capable = await f.connect("device", 3, [...basic, "attachmentTransfers"]);
      for (const [method, naming, reached, plain] of attachmentRows(f)) {
        expect([method, failure(await withoutFeature.ask(method, naming))]).toEqual([
          method,
          "unsupported",
        ]);
        expect([method, failure(await belowMinor.ask(method, naming))]).toEqual([
          method,
          "unsupported",
        ]);
        expect([method, failure(await capable.ask(method, naming))]).toEqual([method, reached]);
        if (plain)
          expect([method, failure(await withoutFeature.ask(method, plain))]).toEqual([
            method,
            "notFound",
          ]);
      }
      expect(f.calls.filter((call) => call === "sendInput")).toHaveLength(2);
      expect(f.calls.filter((call) => call === "startThread")).toHaveLength(2);
    }),
  limit,
);

test(
  "an executor's settings.write is refused before the tool host; other methods reach it",
  () =>
    withFixture(async (f) => {
      f.admitExecutor();
      const tool = await f.connect("executor", 0, basic);
      expect(failure(await tool.ask("settings.write", { anything: true }))).toBe("unsupported");
      expect(f.calls).toEqual([]);
      expect(
        failure(
          await tool.ask("thread.readChild", { threadId: f.threadId, taskId: "t", waitMs: 0 }),
        ),
      ).toBe("expired");
      expect(failure(await tool.ask("thread.rename", { threadId: f.threadId, title: "t" }))).toBe(
        "expired",
      );
      expect(f.calls).toEqual(["tool:thread.readChild", "tool:thread.rename"]);
      expect(failure(await tool.ask("attachment.status", { attachmentId: "missing" }))).toBe(
        "unsupported",
      );
      expect(f.calls).toHaveLength(2);
    }),
  limit,
);

test(
  "an upload the tool host accepts is opened on this connection, or refused when nothing is uploading",
  () =>
    withFixture(async (f) => {
      f.admitExecutor();
      const attachmentId = id(),
        transferId = id();
      const upload = {
        transferId,
        attachmentId,
        target: { kind: "thread", threadId: f.threadId },
        byteLength: 4,
        mediaType: "text/plain",
      };
      let begin = false;
      const tool = await f.connect("executor", 3, [...basic, "attachmentTransfers"], {
        toolHost: {
          async call(_grant, request) {
            if (request.method !== "attachment.upload")
              return acceptedReceipt(request.commandId, { kind: "actionAccepted" });
            if (begin) {
              const attachments = f.store.services.attachments;
              const begun = attachments.beginUpload({
                id: request.payload.attachmentId,
                transferId: request.payload.transferId,
                owner: ownerForUpload({ id: f.grant.principal.id, executor: f.grant.principal }),
                target: request.payload.target,
                byteLength: request.payload.byteLength,
                mediaType: request.payload.mediaType,
                now: attachments.clock(),
              });
              if (begun.kind !== "opened") throw Error(`Upload ${begun.kind}`);
            }
            return acceptedReceipt(request.commandId, {
              kind: "contentTransferOpened",
              transferId: request.payload.transferId,
              streamId: 2_000_000,
            });
          },
          canDisclose: () => true,
        },
      });
      expect(failure(await tool.ask("attachment.upload", upload))).toBe("invalidState");
      begin = true;
      const opened = await tool.ask("attachment.upload", upload);
      expect(opened?.kind === "accepted" && opened.result).toMatchObject({
        kind: "contentTransferOpened",
        transferId,
        offsetBytes: 0,
      });
      expect(
        opened?.kind === "accepted" && "streamId" in opened.result && opened.result.streamId,
      ).not.toBe(2_000_000);
      const other = await tool.ask("attachment.status", { attachmentId });
      expect(other?.kind === "accepted" && other.result).toEqual({ kind: "actionAccepted" });
    }),
  limit,
);

test(
  "a writer that has stopped accepting answers invalidState to everything but environment.upgrade",
  () =>
    withFixture(async (f) => {
      const upgrades: string[] = [];
      const granted = await f.host.trusted.grantOwnerUpgrade({
        environmentId: f.host.identity.id,
        deviceId: f.signer.deviceId,
        keyId: f.signer.keyId,
        commandId: v.parse(CommandIdSchema, id()),
      });
      expect(granted).not.toBeNull();
      const phone = await f.connect("device", 3, every, {
        accepting: () => false,
        upgradeEnvironment: async (_actor, request) => {
          upgrades.push(request.payload.targetVersion);
          return acceptedReceipt(request.commandId, { kind: "actionAccepted" });
        },
      });
      expect(failure(await phone.ask("thread.rename", { threadId: f.threadId, title: "t" }))).toBe(
        "invalidState",
      );
      expect(failure(await phone.ask("thread.readUsage", { threadId: f.threadId }))).toBe(
        "invalidState",
      );
      const upgraded = await phone.ask("environment.upgrade", { targetVersion: "9.9.9" });
      expect(upgraded?.kind).toBe("accepted");
      expect(upgrades).toEqual(["9.9.9"]);
    }),
  limit,
);

test(
  "an upgrade whose requester lost the permission meanwhile, or never had it, is still answered",
  () =>
    withFixture(async (f) => {
      const upgrade = { kind: "environment", environmentId: f.host.identity.id } as const;
      const phone = await f.connect("device", 3, every, {
        upgradeEnvironment: async (actor, request) =>
          actor.allows("environment.upgrade", upgrade)
            ? acceptedReceipt(request.commandId, { kind: "actionAccepted" })
            : {
                kind: "rejected",
                commandId: request.commandId,
                failure: {
                  kind: "missingPermission",
                  permission: "environment.upgrade",
                  target: upgrade,
                },
              },
      });
      const neverHad = failure(await phone.ask("environment.upgrade", { targetVersion: "9.9.9" }));
      const granted = await f.host.trusted.grantOwnerUpgrade({
        environmentId: f.host.identity.id,
        deviceId: f.signer.deviceId,
        keyId: f.signer.keyId,
        commandId: v.parse(CommandIdSchema, id()),
      });
      expect(granted).not.toBeNull();
      const staged = Promise.withResolvers<void>();
      const slow = await f.connect("device", 3, every, {
        upgradeEnvironment: async (_actor, request) => {
          await staged.promise;
          return acceptedReceipt(request.commandId, { kind: "actionAccepted" });
        },
      });
      const command = slow.send("environment.upgrade", { targetVersion: "9.9.9" });
      f.denyAll();
      staged.resolve();
      const lostMeanwhile = failure(await slow.receipt(command));
      expect({ neverHad, lostMeanwhile }).toEqual({
        neverHad: "missingPermission",
        lostMeanwhile: "notFound",
      });
    }),
  limit,
);

const heldRows = (f: { workspace: object; threadId: string }) =>
  [
    ["terminal.list", { threadId: f.threadId }, { denied: "closes", changed: "closes" }],
    [
      "executor.readLogin",
      { instanceId: "primary", flowId: "flow" },
      { denied: "closes", changed: "closes" },
    ],
    ["thread.readUsage", { threadId: f.threadId }, { denied: "delivers", changed: "closes" }],
    [
      "git.readStatus",
      { target: f.workspace, granularity: "branch" },
      { denied: "delivers", changed: "closes" },
    ],
    [
      "thread.rename",
      { threadId: f.threadId, title: "renamed" },
      { denied: "delivers", changed: "delivers" },
    ],
  ] as const;

test(
  "a queued receipt is rechecked before every send, on an access change, or not at all",
  () =>
    withFixture(async (f) => {
      const login = {
        track: <T>(work: Promise<T>) => work,
        clock: { now: Date.now },
        login: {
          command: async (
            _context: unknown,
            _session: unknown,
            request: Extract<SignedRequest, { method: "executor.readLogin" }>,
          ) =>
            acceptedReceipt(request.commandId, {
              kind: "instanceLogin",
              flowId: request.payload.flowId,
              instanceId: request.payload.instanceId,
              expiresAt: Date.now() + 60_000,
              phase: "waiting",
              reason: null,
              interaction: null,
            }),
        },
      } as unknown as ExecutorInstances;
      const ceiling = f.host.store.ceiling;
      for (const [method, payload, expected] of heldRows(f))
        for (const change of ["denied", "changed"] as const) {
          f.host.store.ceiling = ceiling;
          const phone = await f.connect("device", 3, every, { executors: login });
          const command = phone.send(method, payload, true);
          for (let turn = 0; turn < 10; turn++) await Promise.resolve();
          f.denyAll();
          if (change === "changed") f.accessChanged();
          phone.release();
          const receipt = await phone.receipt(command);
          const outcome = phone.closed === 1011 ? "closes" : receipt ? "delivers" : "silent";
          expect([method, change, outcome]).toEqual([method, change, expected[change]]);
        }
    }),
  limit,
);

test(
  "a list summary carries the thread's own version and lineage from minor 4, and a lifecycle change takes the version",
  () =>
    withFixture(async (f) => {
      const page = { query: { kind: "recent", projectId: f.projectId }, continuation: null };
      const summaryOf = (message: unknown) => {
        const receipt = v.parse(CommandReceiptSchema, message);
        if (receipt.kind !== "accepted" || receipt.result.kind !== "threadPage")
          throw Error("Expected a thread page");
        const row = receipt.result.page.rows.find((r) => r.summary.threadId === f.threadId);
        if (!row) throw Error("The thread is missing from its page");
        return row.summary;
      };
      const older = await f.connect("device", 3, every);
      const old = summaryOf(await older.ask("thread.readPage", page));
      expect(old.threadVersion).toBeUndefined();
      expect(old.lineage).toBeUndefined();
      const phone = await f.connect("device", 4, every);
      const [message] = inputHistory(f.store, f.threadId).messages;
      if (!message) throw Error("The thread has no message");
      f.store.db.transaction(() =>
        f.store.sync.record([{ objectType: "message", value: message }]),
      )();
      const summary = summaryOf(await phone.ask("thread.readPage", page));
      expect(summary.threadVersion).toBe(readThread(f.store.db, f.threadId)?.version);
      expect(summary.version).not.toBe(summary.threadVersion);
      expect(summary.lineage).toBe("root");
      const pin = { kind: "pin", position: null };
      const stale = await phone.ask("thread.changeLifecycle", {
        threadId: f.threadId,
        baseVersion: summary.version,
        change: pin,
      });
      expect(stale?.kind === "rejected" && stale.failure.kind).toBe("threadVersionConflict");
      const pinned = await phone.ask("thread.changeLifecycle", {
        threadId: f.threadId,
        baseVersion: summary.threadVersion,
        change: pin,
      });
      if (pinned?.kind !== "accepted" || pinned.result.kind !== "threadChanged")
        throw Error("The pin was not accepted");
      expect(pinned.result.summary.threadVersion).toBe(readThread(f.store.db, f.threadId)?.version);
      const replayed = await older.ask("thread.changeLifecycle", {
        threadId: f.threadId,
        baseVersion: readThread(f.store.db, f.threadId)?.version,
        change: { kind: "unpin" },
      });
      if (replayed?.kind !== "accepted" || replayed.result.kind !== "threadChanged")
        throw Error("The unpin was not accepted");
      expect(replayed.result.summary.threadVersion).toBeUndefined();
      expect(replayed.result.summary.lineage).toBeUndefined();
    }),
  limit,
);

test(
  "a page read and a lifecycle change are held to the visibility they were answered under",
  () =>
    withFixture(async (f) => {
      const page = { query: { kind: "recent", projectId: f.projectId }, continuation: null };
      const generation = f.host.store.visibilityGeneration;
      const version = () => readThread(f.store.db, f.threadId)?.version;
      const settled = { target: { kind: "project", projectId: f.projectId }, after: null };
      for (const [method, payload] of [
        ["thread.readPage", () => page],
        ["thread.readEarlierSettled", () => settled],
        [
          "thread.changeLifecycle",
          (moved: boolean) => ({
            threadId: f.threadId,
            baseVersion: version(),
            change: { kind: moved ? "unarchive" : "archive" },
          }),
        ],
      ] as const)
        for (const moved of [false, true]) {
          f.host.store.visibilityGeneration = generation;
          const phone = await f.connect("device", 3, every);
          const command = phone.send(method, payload(moved), true);
          if (moved) f.host.store.visibilityGeneration = () => "moved";
          f.accessChanged();
          phone.release();
          const receipt = await phone.receipt(command);
          expect([method, moved, phone.closed === 1011 ? "closes" : receipt?.kind]).toEqual([
            method,
            moved,
            moved ? "closes" : "accepted",
          ]);
        }
    }),
  limit,
);

test(
  "a fixture's five hooks on a connection see the request first and decide what follows",
  () =>
    withFixture(async (f) => {
      const seen: string[] = [];
      const held: (() => void)[] = [];
      let inject = true;
      const phone = await f.connect("device", 3, every, {
        probe: {
          threadCommand(request) {
            seen.push(`command ${request.method}`);
            return inject ? acceptedReceipt(request.commandId, { kind: "actionAccepted" }) : null;
          },
          beforeInputReceipt(request, receipt, deliver) {
            seen.push(`inputReceipt ${request.method} ${receipt.kind}`);
            held.push(deliver);
          },
          beforeTodo(_id, proceed) {
            seen.push("todo");
            held.push(proceed);
          },
          settingReply(request) {
            seen.push(`setting ${request.method}`);
            return {
              kind: "rejected",
              commandId: request.commandId,
              failure: { kind: "notFound" },
            };
          },
          inspectPage(page) {
            seen.push("page");
            return page;
          },
        },
      });
      const input = { threadId: f.threadId, content: content([]) };

      const injected = await phone.ask("input.send", input);
      expect(injected?.kind === "accepted" && injected.result).toEqual({ kind: "actionAccepted" });
      expect(f.calls).toEqual([]);

      inject = false;
      const sent = phone.send("input.send", input);
      expect(await phone.receipt(sent)).toBeNull();
      expect(f.calls).toEqual(["sendInput"]);
      held.shift()?.();
      expect(failure(await phone.receipt(sent))).toBe("notFound");

      const todo = { threadId: f.threadId, todoRequestId: "missing" };
      const answered = phone.send("todo.answer", {
        ...todo,
        answers: [{ questionKey: "q", answer: "a" }],
      });
      expect(await phone.receipt(answered)).toBeNull();
      held.shift()?.();
      expect(failure(await phone.receipt(answered))).toBe("notFound");
      expect(failure(await phone.ask("todo.readAnswer", todo))).toBe("notFound");

      expect(failure(await phone.ask("settings.write", { anything: true }))).toBe("notFound");

      const opened = await phone.ask("subscription.openThread", {
        subscriptionId: id(),
        streamId: 1,
        threadId: f.threadId,
        knownWindow: [],
        after: null,
        recheckTodos: [],
      });
      expect(opened?.kind).toBe("accepted");
      expect(seen).toEqual([
        "command input.send",
        "command input.send",
        "inputReceipt input.send rejected",
        "todo",
        "setting settings.write",
        "page",
      ]);
    }),
  limit,
);

test(
  "live content reaches each thread subscription that negotiated it and stays out of the sync log",
  () =>
    withFixture(async (f) => {
      const liveContent = new LiveContent();
      const watcher = await f.connect("device", 5, every, { liveContent });
      const plain = await f.connect(
        "device",
        5,
        every.filter((feature) => feature !== "liveContent"),
        { liveContent },
      );
      const watching = await watcher.subscribe(1, f.threadId);
      await plain.subscribe(1, f.threadId);
      await watcher.settle();
      const passes = (peer: typeof watcher) =>
        peer.received.filter((message) => message.kind === "subscription.begin").length;
      const kinds = (peer: typeof watcher) => peer.pushed.map((message) => message.kind);
      expect([passes(watcher), passes(plain)]).toEqual([1, 1]);
      expect([kinds(watcher), kinds(plain)]).toEqual([
        ["subscription.page"],
        ["subscription.page"],
      ]);
      const head = f.store.db.query("SELECT head FROM sync_meta").get();

      const part = {
        threadId: f.threadId,
        roundId: v.parse(RoundIdSchema, "round"),
        attemptId: v.parse(AttemptIdSchema, "attempt"),
        itemId: v.parse(NativeItemIdSchema, "thought"),
        role: "reasoning" as const,
      };
      liveContent.publish({ ...part, text: "Weighing ", finalText: null });
      liveContent.publish({ ...part, text: "two outlines", finalText: null });
      liveContent.publish({
        ...part,
        threadId: v.parse(ThreadIdSchema, "another-thread"),
        text: "elsewhere",
        finalText: null,
      });
      await watcher.settle();
      liveContent.publish({ ...part, text: "", finalText: "Weighing two outlines." });
      await watcher.settle();
      await plain.settle();

      const frame = { kind: "round.live", subscriptionId: watching, ...part };
      expect(watcher.pushed.slice(1)).toEqual([
        { ...frame, offset: 0, text: "Weighing two outlines", final: false },
        { ...frame, offset: 0, text: "Weighing two outlines.", final: true },
      ] as DataMessage[]);
      expect(kinds(plain)).toEqual(["subscription.page"]);
      expect([passes(watcher), passes(plain)]).toEqual([1, 1]);
      expect(f.store.db.query("SELECT head FROM sync_meta").get()).toEqual(head);
      expect(watcher.closed ?? plain.closed).toBeNull();

      const late = await f.connect("device", 5, every, { liveContent });
      liveContent.publish({
        ...part,
        itemId: v.parse(NativeItemIdSchema, "answer"),
        role: "assistant",
        text: "Draft",
        finalText: null,
      });
      const joined = await late.subscribe(1, f.threadId);
      await late.settle();
      expect(
        late.pushed.filter((message) => message.kind === "round.live") as DataMessage[],
      ).toEqual([
        {
          ...frame,
          subscriptionId: joined,
          itemId: "answer",
          role: "assistant",
          offset: 0,
          text: "Draft",
          final: false,
        },
      ] as DataMessage[]);
    }),
  limit,
);
