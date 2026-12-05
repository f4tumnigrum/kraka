import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  AttemptIdSchema,
  canonicalJson,
  CapabilityMatrixSchema,
  CATALOG_CHANGES_MINOR,
  CHANGE_LINES_MINOR,
  CHILD_CONTROL_MINOR,
  DEFAULT_DEVICE_PERMISSIONS,
  DEVICE_ADMIN_MINOR,
  DEVICE_FORGET_MINOR,
  QUEUE_SEND_NOW_MINOR,
  EXECUTOR_EDIT_MINOR,
  EXECUTOR_WARM_MINOR,
  LINKED_ORIGINS_MINOR,
  MACHINE_LABEL_MINOR,
  THREAD_MODE_MINOR,
  EXECUTOR_ENABLE_MINOR,
  DeviceLabelSchema,
  LifecycleSettingsSchema,
  keyRenewalProofText,
  ConnectionChallengeIdSchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
  GIT_STATUS_WATCH_LIMIT,
  PROJECT_ADDING_MINOR,
  LINK_FACTS_MINOR,
  TOOL_FACTS_MINOR,
  USAGE_CONTEXT_MINOR,
  NativeSessionIdSchema,
  CheckpointCaptureSchema,
  checkpointSummary,
  CommandIdSchema,
  CommandReceiptSchema,
  ControlContentReceiver,
  DataMessageSchema,
  DelegatedChildRecordSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  ExecutorInstanceIdSchema,
  FlowPeer,
  HostInstanceIdSchema,
  LIST_BRANCH_EXECUTOR_MINOR,
  NativeItemIdSchema,
  P256PublicKeySchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  RoundIdSchema,
  RoundPhaseSchema,
  sendLogicalRequest,
  SERVER_STREAMS_MINOR,
  SessionSwitchHistoryItemSchema,
  ThreadIdSchema,
  TodoRequestSchema,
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
  observeThreadContext,
  openStore,
  openWriter,
  ownerForUpload,
  readRound,
  readThread,
  registerProject,
  renameThread,
  replaceBinding,
  setRoundPhase,
  type ExecutorToolGrant,
  exchangeVerified,
} from "@kraka/environment";
import {
  childOverviewsOf,
  descendantRequestsOf,
  emptyThreadCache,
  threadContextOf,
  threadSessionOf,
  ThreadInstallation,
  deviceKeyRenewal,
  renewedDeviceKey,
  type SuccessorKey,
} from "@kraka/client-runtime";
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
import { machineLabel } from "@kraka/client-runtime/machine-label";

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
  socket?: { reading: boolean };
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
    identity: { signer: typeof signer; privateKey: KeyObject } | null = null,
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
        if (overrides.socket && !overrides.socket.reading) return 0;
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
      signer: as === "device" ? (identity?.signer ?? signer) : executorSigner,
    };
    const key =
      as === "device" ? (identity?.privateKey ?? device.privateKey) : executorKey.privateKey;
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
        sendLogicalRequest(
          client,
          signed(
            { kind: "signedRequest", ...common, sequence: ++sequence, commandId, method, payload },
            key,
          ) as SignedRequest,
        );
        deliver(!hold);
        return commandId;
      },
      release: () => session.wake(),
      session,
      resume() {
        session.peer.drain();
        session.wake();
      },
      received,
      pushed,
      settle,
      async subscribe(streamId: number, threadId: string) {
        return (await this.open(streamId, threadId)).payload.subscriptionId;
      },
      async open(streamId: number, threadId: string) {
        subscribed.set(streamId, null);
        client.receive.open(streamId);
        const payload = {
          subscriptionId: id(),
          streamId,
          threadId,
          knownWindow: [],
          after: null,
          recheckTodos: [],
        };
        const commandId = this.send("subscription.openThread", payload);
        const opened = await this.receipt(commandId);
        if (opened?.kind !== "accepted") throw Error("Subscription refused");
        return { commandId, payload };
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
    root,
    workspace,
    threadId,
    calls,
    grant,
    signer,
    owner: owner.id,
    connect,
    admitExecutor,
    pair(name: string, onProject = projectId) {
      const keys = keyPair();
      const paired = {
        kind: "device" as const,
        deviceId: v.parse(DeviceIdSchema, name),
        keyId: v.parse(DeviceKeyIdSchema, `${name}-key`),
      };
      const principalId = v.parse(PrincipalIdSchema, `${name}-principal`);
      const principal = {
        kind: "device",
        id: principalId,
        deviceId: paired.deviceId,
        ownerId: owner.ownerId,
      };
      const deviceKey = {
        id: paired.keyId,
        deviceId: paired.deviceId,
        publicKey: keys.publicKey,
        state: { kind: "usable", expiresAt: Date.now() + 86_400_000 },
      };
      host.store.db.run("INSERT INTO devices VALUES(?,?,?,?,?,0)", [
        paired.deviceId,
        paired.keyId,
        principalId,
        JSON.stringify(principal),
        JSON.stringify(deviceKey),
      ]);
      host.store.provisionProject(onProject);
      for (const permission of DEFAULT_DEVICE_PERMISSIONS) {
        const grant = id();
        host.store.db.run("INSERT INTO grants VALUES(?,?,?)", [
          grant,
          principalId,
          JSON.stringify({
            id: grant,
            target: { kind: "project", projectId: onProject },
            principalId,
            permission,
            inheritance: "children",
            modeCeiling: "open",
            grantedBy: { kind: "device", deviceId: signer.deviceId, principalId: owner.id },
          }),
        ]);
      }
      return { signer: paired, privateKey: keys.privateKey, principalId };
    },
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
  "the hello lists fourteen features in a fixed order at minor 23",
  () =>
    withFixture(async (f) => {
      const phone = await f.connect("device", 3, every);
      expect(phone.hello.features).toEqual([...every]);
      expect(phone.hello.protocolVersion).toEqual({ major: 1, minor: LINKED_ORIGINS_MINOR });
      expect(LINKED_ORIGINS_MINOR).toBe(MACHINE_LABEL_MINOR + 1);
      expect(MACHINE_LABEL_MINOR).toBe(EXECUTOR_WARM_MINOR + 1);
      expect(THREAD_MODE_MINOR).toBe(EXECUTOR_WARM_MINOR - 1);
      expect(EXECUTOR_EDIT_MINOR).toBe(THREAD_MODE_MINOR - 1);
      expect(QUEUE_SEND_NOW_MINOR).toBe(EXECUTOR_EDIT_MINOR - 1);
      expect(EXECUTOR_ENABLE_MINOR).toBe(DEVICE_FORGET_MINOR);
    }),
  limit,
);

test(
  "the session configuration names the daemon version from minor 11",
  () =>
    withFixture(async (f) => {
      const configuration = (minor: number) =>
        f
          .connect("device", minor, every)
          .then((c) => c.received.find((m) => m.kind === "session.configuration"));
      expect(await configuration(LINK_FACTS_MINOR)).toMatchObject({ daemonVersion: "0.1.0" });
      expect(await configuration(LINK_FACTS_MINOR - 1)).not.toHaveProperty("daemonVersion");
    }),
  limit,
);

test(
  "the session configuration names the machine from minor 22",
  () =>
    withFixture(async (f) => {
      const configuration = (minor: number) =>
        f
          .connect("device", minor, every)
          .then((c) => c.received.find((m) => m.kind === "session.configuration"));
      const label = machineLabel();
      expect(await configuration(MACHINE_LABEL_MINOR)).toMatchObject(
        label ? { machineLabel: label } : {},
      );
      expect(await configuration(MACHINE_LABEL_MINOR - 1)).not.toHaveProperty("machineLabel");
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
        revision: () => 0,
        list: () => [],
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
  "a list summary carries the thread's branch and executor from minor 6 and neither below it",
  () =>
    withFixture(async (f) => {
      f.store.db.run("INSERT INTO round_executors SELECT id,'primary','1',? FROM rounds", [
        JSON.stringify({ id: "gpt-5.4", options: { effort: "high" } }),
      ]);
      const page = { query: { kind: "recent", projectId: f.projectId }, continuation: null };
      const read = async (minor: number) => {
        const client = await f.connect("device", minor, every);
        const receipt = v.parse(CommandReceiptSchema, await client.ask("thread.readPage", page));
        if (receipt.kind !== "accepted" || receipt.result.kind !== "threadPage")
          throw Error("Expected a thread page");
        const row = receipt.result.page.rows.find((r) => r.summary.threadId === f.threadId);
        if (!row) throw Error("The thread is missing from its page");
        return { client, summary: row.summary };
      };
      const current = await read(LIST_BRANCH_EXECUTOR_MINOR);
      expect(current.summary.branch).toBeNull();
      expect(current.summary.executor).toEqual({
        instanceId: v.parse(ExecutorInstanceIdSchema, "primary"),
        model: "gpt-5.4",
      });
      const older = await read(LIST_BRANCH_EXECUTOR_MINOR - 1);
      expect(older.summary).toEqual({
        ...current.summary,
        branch: undefined,
        executor: undefined,
      });
      expect(older.summary).not.toHaveProperty("branch");
      expect(older.summary).not.toHaveProperty("executor");
      const changed = async (client: typeof older.client, kind: "pin" | "unpin") => {
        const receipt = await client.ask("thread.changeLifecycle", {
          threadId: f.threadId,
          baseVersion: readThread(f.store.db, f.threadId)?.version,
          change: kind === "pin" ? { kind, position: null } : { kind },
        });
        if (receipt?.kind !== "accepted" || receipt.result.kind !== "threadChanged")
          throw Error("The change was not accepted");
        return receipt.result.summary;
      };
      expect((await changed(current.client, "pin")).executor).toEqual(current.summary.executor);
      const unpinned = await changed(older.client, "unpin");
      expect(unpinned.threadVersion).toBe(readThread(f.store.db, f.threadId)?.version);
      expect(unpinned).not.toHaveProperty("branch");
      expect(unpinned).not.toHaveProperty("executor");
    }),
  limit,
);

test(
  "a thread subscription sends a round's changed lines from minor 7 and only its file count below it",
  () =>
    withFixture(async (f) => {
      const round = inputHistory(f.store, f.threadId).rounds[0];
      if (!round) throw Error("Missing round");
      const summary = { kind: "changed" as const, fileCount: 2, insertions: 15, deletions: 7 };
      const capture = v.parse(CheckpointCaptureSchema, {
        id: "capture",
        roundId: round.id,
        attemptId: round.attempt.attemptId,
        version: "1",
        result: {
          kind: "ready",
          directoryId: f.workspace.directoryId,
          generation: f.workspace.generation,
          comparison: { before: "a".repeat(40), after: "b".repeat(40), summary },
        },
      });
      setRoundPhase(
        f.store,
        round,
        v.parse(RoundPhaseSchema, {
          kind: "finished",
          root: { sessionId: "native", id: "root", beganAt: 1 },
          receipt: null,
          endedAt: 2,
          captureId: capture.id,
        }),
        capture,
      );
      const read = async (minor: number) => {
        const client = await f.connect("device", minor, every);
        await client.subscribe(1, f.threadId);
        await client.settle();
        const sent = client.pushed.flatMap((message) =>
          message.kind === "subscription.page"
            ? message.changes.flatMap((change) =>
                change.kind === "object.replace" && change.object.objectType === "checkpointCapture"
                  ? [change.object.value]
                  : [],
              )
            : [],
        );
        expect(sent).toHaveLength(1);
        const through = client.received.find((message) => message.kind === "subscription.begin");
        if (through?.kind !== "subscription.begin" || !sent[0]) throw Error("Missing pass");
        return { summary: checkpointSummary(sent[0].result), shape: through.through.shapeVersion };
      };
      const current = await read(CHANGE_LINES_MINOR);
      expect(current.summary).toEqual(summary);
      const older = await read(CHANGE_LINES_MINOR - 1);
      expect(older.summary).toEqual({ kind: "changed", fileCount: 2 });
      expect(older.summary).not.toHaveProperty("insertions");
      expect(older.summary).not.toHaveProperty("deletions");
      expect(older.shape).not.toBe(current.shape);
    }),
  limit,
);

test(
  "a thread subscription sends a call's facts and a sub-agent's calls from minor 8 and neither below it",
  () =>
    withFixture(async (f) => {
      const round = inputHistory(f.store, f.threadId).rounds[0];
      if (!round) throw Error("Missing round");
      const call = {
        threadId: f.threadId,
        roundId: round.id,
        instanceId: "instance",
        nativeSessionId: "native",
        epoch: 1,
        attemptId: round.attempt.attemptId,
        nativeRootTurnId: "root",
        phase: "started" as const,
        outputText: null,
        exitCode: null,
        at: 10,
      };
      expect(
        f.store.sync.recordToolActivity({
          ...call,
          eventId: "agent",
          callId: "agent",
          inputJson: JSON.stringify({ description: "Review the notes" }),
          tool: { name: "Task" },
          facts: { taskId: "task-1" },
        }),
      ).toBe("stored");
      expect(
        f.store.sync.recordToolActivity({
          ...call,
          eventId: "inner",
          callId: "inner",
          parentCallId: "agent",
          inputJson: JSON.stringify({ file_path: "notes/outline.md", offset: 3 }),
          tool: { name: "Read" },
        }),
      ).toBe("stored");
      const read = async (minor: number) => {
        const client = await f.connect("device", minor, every);
        await client.subscribe(1, f.threadId);
        await client.settle();
        const items = client.pushed.flatMap((message) =>
          message.kind === "subscription.page"
            ? message.changes.flatMap((change) =>
                change.kind === "tool.activity" ? [change.item] : [],
              )
            : [],
        );
        const through = client.received.find((message) => message.kind === "subscription.begin");
        if (through?.kind !== "subscription.begin") throw Error("Missing pass");
        return { items, shape: through.through.shapeVersion };
      };
      const current = await read(TOOL_FACTS_MINOR);
      const agent = current.items.find((item) => item.source.callId === "agent");
      const inner = current.items.find((item) => item.source.callId === "inner");
      expect(current.items).toHaveLength(2);
      expect(agent?.facts).toEqual({ kind: "agent", childThreadId: null, taskId: "task-1" });
      expect(agent).not.toHaveProperty("parentItemId");
      expect(inner?.parentItemId).toBe(agent?.id);
      expect(inner?.facts).toEqual({
        kind: "read",
        path: "notes/outline.md",
        startLine: 3,
        lineCount: null,
      });
      const older = await read(TOOL_FACTS_MINOR - 1);
      expect(older.items).toHaveLength(1);
      expect(older.items[0]?.id).toBe(agent?.id);
      expect(older.items[0]?.tool).toEqual(agent?.tool);
      expect(older.items[0]).not.toHaveProperty("facts");
      expect(older.shape).not.toBe(current.shape);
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

function delegate(f: Awaited<ReturnType<typeof fixture>>, instruction: string) {
  const parentRound = inputHistory(f.store, f.threadId).rounds[0];
  if (!parentRound) throw Error("Missing parent round");
  const childCommandId = v.parse(CommandIdSchema, id());
  const environmentId = f.host.identity.id;
  const started = acceptFirstInput({
    transaction: f.store,
    verifiedActor: {
      id: f.grant.principal.id,
      environmentId,
      allows: () => true,
      executor: { ...f.grant.principal, attemptId: parentRound.attempt.attemptId },
    },
    commandId: childCommandId,
    threadStart: {
      projectId: f.projectId,
      worktreeId: null,
      content: { text: instruction, references: [], attachments: [] },
    },
  });
  if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
    throw Error("Missing child");
  const { threadId, roundId } = started.result;
  const record = v.parse(DelegatedChildRecordSchema, {
    taskId: id(),
    parentThreadId: f.threadId,
    parentRoundId: parentRound.id,
    childCommandId,
    childThreadId: threadId,
    childRoundId: roundId,
    instanceId: "primary",
    model: { id: "model-a", options: {} },
    requestedMode: "edits",
    effectiveMode: "ask",
    returnTransferId: id(),
    state: { kind: "queued" },
  });
  if (f.store.services.childTransfers.accept(record) !== "stored") throw Error("Missing record");
  f.store.db.run(
    "INSERT INTO child_launches(parent,command,intent,owner,child,receipt) VALUES(?,?,?,?,?,?)",
    [
      f.threadId,
      childCommandId,
      canonicalJson({
        attemptId: parentRound.attempt.attemptId,
        item: { childCommandId, projectId: f.projectId, instruction, checkout: "shared" },
      }),
      f.owner,
      threadId,
      JSON.stringify({
        kind: "accepted",
        taskId: record.taskId,
        childCommandId,
        threadId,
        roundId,
      }),
    ],
  );
  f.store.sync.notify();
  return record;
}
type Phone = Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>["connect"]>>;
async function replica(phone: Phone, streamId: number, threadId: string) {
  const { commandId, payload } = await phone.open(streamId, threadId);
  let cache = emptyThreadCache();
  const installation = new ThreadInstallation(
    {
      kind: "signedRequest",
      method: "subscription.openThread",
      environmentId: phone.hello.identity.id,
      connectionId: phone.hello.connectionId,
      commandId,
      payload,
    } as never,
    {
      store: {
        async transact(edit) {
          const { next, result } = edit(cache);
          cache = next;
          return result;
        },
      },
      ack: (ack) => void phone.send(ack.method, ack.payload),
    },
  );
  let controls = 0;
  const epoch = phone.hello.connectionId;
  return {
    read: () => cache,
    installation,
    async sync() {
      for (let turn = 0; turn < 3; turn++) {
        await phone.settle();
        for (const message of phone.received.slice(controls)) {
          controls++;
          if (message.kind === "subscription.seal")
            for (const page of phone.pushed)
              if (page.kind === "subscription.page" && page.passId === message.passId)
                installation.frame({ epoch, streamId, message: page });
          installation.frame({ epoch, streamId: 0, message });
        }
        await installation.settled;
      }
      await phone.settle();
      return cache;
    },
  };
}
function changesOf(phone: Phone) {
  return phone.pushed.flatMap((message) =>
    message.kind === "subscription.page" ? message.changes : [],
  );
}

test(
  "a parent thread's subscription carries its delegated children and their requests from minor 9",
  () =>
    withFixture(async (f) => {
      const child = delegate(f, "Review the notes");
      const environmentId = f.host.identity.id;
      const phone = await f.connect("device", CHILD_CONTROL_MINOR, every);
      const parent = await replica(phone, 1, f.threadId);
      const first = await parent.sync();
      expect(parent.installation.state.status).toBe("current");
      expect(childOverviewsOf(first, environmentId, f.threadId)).toMatchObject([
        {
          taskId: child.taskId,
          parentThreadId: f.threadId,
          parentRoundId: child.parentRoundId,
          childThreadId: child.childThreadId,
          title: "Review the notes",
          instruction: "Review the notes",
          state: { kind: "queued" },
          activity: { kind: "working", roundId: child.childRoundId },
          instanceId: "primary",
          model: { id: "model-a", options: {} },
          effectiveMode: "ask",
          checkout: "shared",
          startedAt: null,
          endedAt: null,
          deletedAt: null,
        },
      ]);
      expect(descendantRequestsOf(first, environmentId, f.threadId)).toEqual([]);
      expect(childOverviewsOf(first, environmentId, child.childThreadId)).toEqual([]);

      const round = readRound(f.store.db, child.childRoundId);
      if (!round) throw Error("Missing child round");
      setRoundPhase(
        f.store,
        round,
        v.parse(RoundPhaseSchema, {
          kind: "working",
          root: { sessionId: "native", id: "root", beganAt: 40 },
          receipt: null,
        }),
      );
      const todo = v.parse(TodoRequestSchema, {
        id: "approval",
        threadId: child.childThreadId,
        roundId: child.childRoundId,
        body: { kind: "approval", tool: "command", choices: [] },
        state: {
          kind: "open",
          route: {
            kind: "live",
            subject: "approval",
            sessionId: "native",
            requestId: "native-approval",
            fallback: { kind: "expire" },
          },
        },
        version: "1",
      });
      f.store.db.transaction(() => {
        f.store.db.run("INSERT INTO todo_requests VALUES(?,?,?)", [
          todo.id,
          JSON.stringify(todo),
          "{}",
        ]);
        f.store.sync.record([{ objectType: "todoRequest", value: todo }]);
      })();
      renameThread({
        actor: { id: f.owner, environmentId, allows: () => true },
        commandId: v.parse(CommandIdSchema, id()),
        transaction: f.store,
        threadId: child.childThreadId,
        title: "Notes review",
      });
      const waiting = await parent.sync();
      expect(childOverviewsOf(waiting, environmentId, f.threadId)).toMatchObject([
        {
          taskId: child.taskId,
          title: "Notes review",
          state: { kind: "waitingApproval", requestId: "approval" },
          activity: { kind: "waiting", roundId: child.childRoundId, requestId: "approval" },
          startedAt: 40,
        },
      ]);
      expect(descendantRequestsOf(waiting, environmentId, f.threadId)).toEqual([
        {
          ancestorThreadId: f.threadId,
          childTaskId: child.taskId,
          threadId: child.childThreadId,
          title: "Notes review",
          answerable: false,
          request: todo,
        },
      ]);
      expect(
        changesOf(phone).filter(
          (change) =>
            change.kind === "object.replace" && change.object.objectType === "todoRequest",
        ),
      ).toEqual([]);

      f.store.db.transaction(() =>
        f.store.services.todos.save(todo, { kind: "expired", reason: "settled" }),
      )();
      f.store.sync.notify();
      const settled = await parent.sync();
      expect(descendantRequestsOf(settled, environmentId, f.threadId)).toEqual([]);
      expect(childOverviewsOf(settled, environmentId, f.threadId)).toMatchObject([
        { state: { kind: "working" }, activity: { kind: "working" } },
      ]);
      expect(parent.installation.state.status).toBe("current");
      expect(phone.closed).toBeNull();

      const inside = await replica(phone, 2, child.childThreadId);
      const own = (await inside.sync()).rows[JSON.stringify(["thread", child.childThreadId])]?.row;
      expect(own?.objectType === "thread" && own.value.lineage).toEqual({
        kind: "child",
        parentThreadId: f.threadId,
        taskId: child.taskId,
        parentRoundId: child.parentRoundId,
        effectiveMode: "ask",
      });

      const older = await f.connect("device", CHILD_CONTROL_MINOR - 1, every);
      await older.subscribe(1, f.threadId);
      await older.subscribe(2, child.childThreadId);
      await older.settle();
      const sent = changesOf(older);
      expect(
        sent.filter(
          (change) => change.kind === "child.overview" || change.kind === "descendant.request",
        ),
      ).toEqual([]);
      expect(
        sent.flatMap((change) =>
          change.kind === "object.replace" &&
          change.object.objectType === "thread" &&
          change.object.value.id === child.childThreadId
            ? [change.object.value.lineage]
            : [],
        ),
      ).toEqual([{ kind: "child", parentThreadId: f.threadId }]);
      const shape = (client: Phone) =>
        client.received.flatMap((message) =>
          message.kind === "subscription.begin" ? [message.through.shapeVersion] : [],
        )[0];
      expect(shape(older)).not.toBe(shape(phone));
      const related = async (client: Phone) => {
        const receipt = await client.ask("thread.readPage", {
          query: { kind: "related", threadId: f.threadId },
          continuation: null,
        });
        if (receipt?.kind !== "accepted" || receipt.result.kind !== "threadPage")
          throw Error("Missing page");
        return receipt.result.page.rows.map((row) => row.lineage);
      };
      expect(await related(phone)).toEqual([
        {
          kind: "child",
          parentThreadId: f.threadId,
          taskId: child.taskId,
          parentRoundId: child.parentRoundId,
          effectiveMode: "ask",
        },
      ]);
      expect(await related(older)).toEqual([{ kind: "child", parentThreadId: f.threadId }]);
    }),
  limit,
);

test(
  "a person reads, cancels and stops the delegated children of a thread, and deleting it cancels them",
  () =>
    withFixture(async (f) => {
      const [one, two, three] = ["one", "two", "three"].map((name) => delegate(f, name));
      if (!one || !two || !three) throw Error("Missing children");
      const phone = await f.connect("device", CHILD_CONTROL_MINOR, every);
      const result = async (method: string, payload: unknown) => {
        const receipt = await phone.ask(method, payload);
        return receipt?.kind === "accepted" ? receipt.result : failure(receipt);
      };
      expect(
        await result("thread.readChild", { threadId: f.threadId, taskId: one.taskId, waitMs: 0 }),
      ).toEqual({
        kind: "childStatus",
        child: {
          taskId: one.taskId,
          childCommandId: one.childCommandId,
          threadId: one.childThreadId,
          state: { kind: "queued" },
        },
      });
      expect(
        await result("thread.readChild", { threadId: f.threadId, taskId: "missing", waitMs: 0 }),
      ).toBe("notFound");
      expect(
        await result("thread.cancelChild", { threadId: one.childThreadId, taskId: one.taskId }),
      ).toBe("notFound");
      expect(
        await result("thread.cancelChild", { threadId: f.threadId, taskId: one.taskId }),
      ).toMatchObject({ kind: "childStatus", child: { state: { kind: "cancelled" } } });
      expect(readRound(f.store.db, one.childRoundId)?.attempt.phase.kind).toBe("notDelivered");
      expect(readRound(f.store.db, two.childRoundId)?.attempt.phase.kind).toBe("filed");
      const parentRound = inputHistory(f.store, f.threadId).rounds[0];
      expect(parentRound?.attempt.phase.kind).toBe("filed");

      expect(await result("thread.stopChildren", { threadId: f.threadId })).toEqual({
        kind: "childrenStopped",
        threadId: f.threadId,
        stopped: 2,
      });
      expect(await result("thread.stopChildren", { threadId: f.threadId })).toEqual({
        kind: "childrenStopped",
        threadId: f.threadId,
        stopped: 0,
      });
      for (const record of [two, three])
        expect(readRound(f.store.db, record.childRoundId)?.attempt.phase.kind).toBe("notDelivered");
      expect(inputHistory(f.store, f.threadId).rounds[0]?.attempt.phase.kind).toBe("filed");

      const late = delegate(f, "late");
      const thread = readThread(f.store.db, f.threadId);
      expect(
        await result("thread.delete", { threadId: f.threadId, baseVersion: thread?.version }),
      ).toMatchObject({ kind: "threadDeleted", threadId: f.threadId });
      expect(readRound(f.store.db, late.childRoundId)?.attempt.phase).toMatchObject({
        kind: "notDelivered",
        reason: "Parent cancelled",
      });
      expect(f.store.services.childTransfers.status(late.taskId, f.threadId)?.state).toEqual({
        kind: "cancelled",
      });

      f.denyAll();
      f.accessChanged();
      expect(await result("thread.stopChildren", { threadId: f.threadId })).toBe(
        "missingPermission",
      );
    }),
  limit,
);

test(
  "a thread's subscription carries the session binding a preview expects and each switch from minor 11",
  () =>
    withFixture(async (f) => {
      const environmentId = f.host.identity.id;
      const binding = (epoch: number) => ({
        family: "codex" as const,
        instanceId: v.parse(ExecutorInstanceIdSchema, "primary"),
        nativeSessionId: v.parse(NativeSessionIdSchema, `native-${epoch}`),
        attemptId: v.parse(AttemptIdSchema, `attempt-${epoch}`),
        threadId: f.threadId,
        epoch,
        context: "",
      });
      expect(replaceBinding(f.store, null, binding(1))).toBe(true);
      const phone = await f.connect("device", LINK_FACTS_MINOR, every);
      const thread = await replica(phone, 1, f.threadId);
      const first = threadSessionOf(await thread.sync(), environmentId, f.threadId);
      if (!first) throw Error("Missing session");
      const { context: _first, ...bound } = binding(1);
      expect<unknown>(first).toEqual({
        threadId: f.threadId,
        binding: bound,
        version: first.version,
      });
      const preview = async (expectedBinding: unknown) => {
        const receipt = await phone.ask("thread.previewSession", {
          threadId: f.threadId,
          sourceRoundId: null,
          targetInstanceId: "primary",
          model: { id: "model-a", options: {} },
          expectedBinding,
          proposedInput: { text: "next", references: [], attachments: [] },
        });
        if (receipt?.kind !== "accepted" || receipt.result.kind !== "sessionTransitionPreview")
          throw Error(`Missing preview: ${failure(receipt)}`);
        return receipt.result.preview;
      };
      const invalid = { kind: "reject", reason: "invalidState" };
      expect(await preview(first.binding)).not.toMatchObject(invalid);
      expect(await preview(null)).toMatchObject(invalid);

      expect(replaceBinding(f.store, binding(1), binding(2))).toBe(true);
      const second = threadSessionOf(await thread.sync(), environmentId, f.threadId);
      if (!second) throw Error("Missing switched session");
      expect(second.binding).toMatchObject({ epoch: 2, nativeSessionId: "native-2" });
      expect(BigInt(second.version)).toBeGreaterThan(BigInt(first.version));
      expect(await preview(first.binding)).toMatchObject(invalid);
      expect(await preview(second.binding)).not.toMatchObject(invalid);

      const item = v.parse(SessionSwitchHistoryItemSchema, {
        kind: "sessionSwitch",
        id: "switch-1",
        threadId: f.threadId,
        roundId: "round",
        operationId: "operation",
        from: { instanceId: "primary", model: { id: "model-a", options: {} } },
        to: { instanceId: "primary", model: { id: "model-a", options: { effort: "high" } } },
        changes: ["options"],
        at: 10,
        createdPosition: f.store.sync.nextPosition(),
        version: "1",
      });
      f.store.db.transaction(() =>
        f.store.sync.record([{ objectType: "timelineItem", value: item }]),
      )();
      f.store.sync.notify();
      const cache = await thread.sync();
      expect(
        Object.values(cache.rows).flatMap((saved) =>
          saved.row?.objectType === "timelineItem" && saved.row.value.kind === "sessionSwitch"
            ? [saved.row.value]
            : [],
        ),
      ).toEqual([item]);

      const older = await f.connect("device", LINK_FACTS_MINOR - 1, every);
      await older.subscribe(1, f.threadId);
      await older.settle();
      expect(
        changesOf(older).filter(
          (change) => change.kind === "thread.session" || change.kind === "timeline.sessionSwitch",
        ),
      ).toEqual([]);
      expect(changesOf(older).length).toBeGreaterThan(0);
    }),
  limit,
);

test(
  "a thread's subscription carries its context state and announces usage changes from minor 10",
  () =>
    withFixture(async (f) => {
      const environmentId = f.host.identity.id;
      const instanceId = v.parse(ExecutorInstanceIdSchema, "primary");
      const observe = (usedTokens: number, windowTokens?: number) =>
        observeThreadContext(f.store, {
          threadId: f.threadId,
          instanceId,
          model: "model-a",
          usedTokens,
          windowTokens,
          observedAt: 10,
        });
      const spend = (thread: typeof f.threadId, output: number) =>
        f.store.services.accountUsage.recordUsage({
          instanceId,
          threadId: thread,
          nativeSessionId: v.parse(NativeSessionIdSchema, "native"),
          sourceId: "step-1",
          scope: { kind: "step", roundId: v.parse(RoundIdSchema, "round"), stepId: "step-1" },
          model: "model-a",
          observedAt: 20,
          counters: {
            uncachedInput: 10,
            cacheRead: 0,
            cacheWrite: 0,
            output,
            reasoning: null,
            total: null,
          },
          amount: 0.25,
          currency: "USD",
          priceSource: "reported",
        });
      const notices = (client: Phone) =>
        client.received.filter((message) => message.kind === "thread.usageChanged");
      const usage = async (client: Phone) => {
        const receipt = await client.ask("thread.readUsage", { threadId: f.threadId });
        if (receipt?.kind !== "accepted" || receipt.result.kind !== "threadUsage")
          throw Error("Missing usage");
        return receipt.result;
      };

      observe(1200);
      const phone = await f.connect("device", USAGE_CONTEXT_MINOR, every);
      const thread = await replica(phone, 1, f.threadId);
      expect<unknown>(threadContextOf(await thread.sync(), environmentId, f.threadId)).toEqual({
        threadId: f.threadId,
        instanceId,
        model: "model-a",
        usedTokens: 1200,
        windowTokens: 128000,
        windowSource: "estimated",
        autoCompactAt: null,
        observedAt: 10,
        version: "1",
      });
      expect(thread.installation.state.status).toBe("current");
      observe(4800, 200000);
      observe(4800, 200000);
      expect(threadContextOf(await thread.sync(), environmentId, f.threadId)).toMatchObject({
        usedTokens: 4800,
        windowTokens: 200000,
        windowSource: "reported",
        version: "2",
      });
      expect(threadContextOf(thread.read(), environmentId, "another-thread")).toBeNull();

      const older = await f.connect("device", USAGE_CONTEXT_MINOR - 1, every);
      await older.subscribe(1, f.threadId);
      await older.settle();
      expect(changesOf(older).filter((change) => change.kind === "thread.context")).toEqual([]);

      spend(f.threadId, 4);
      spend(f.threadId, 4);
      spend(v.parse(ThreadIdSchema, "another-thread"), 4);
      await phone.settle();
      await older.settle();
      expect(notices(phone)).toEqual([
        { kind: "thread.usageChanged", threadId: f.threadId, version: 1 },
      ]);
      expect(notices(older)).toEqual([]);
      expect(await usage(phone)).toMatchObject({
        version: 1,
        buckets: [{ sourceId: "step-1", amount: 0.25 }],
        rounds: [
          {
            roundId: "round",
            basis: "steps",
            records: 1,
            counters: { uncachedInput: 10, output: 4, reasoning: null, total: 14 },
            amount: 0.25,
            currency: "USD",
            incomplete: false,
          },
        ],
      });
      const legacy = await usage(older);
      expect(legacy.buckets).toHaveLength(1);
      expect(legacy).not.toHaveProperty("version");
      expect(legacy).not.toHaveProperty("rounds");

      spend(f.threadId, 9);
      await phone.settle();
      expect(notices(phone).at(-1)).toEqual({
        kind: "thread.usageChanged",
        threadId: f.threadId,
        version: 2,
      });
      await phone.ask("subscription.close", {
        subscriptionId: thread.installation.state.request.payload.subscriptionId,
      });
      spend(f.threadId, 12);
      await phone.settle();
      expect(notices(phone)).toHaveLength(2);

      const day = 86_400_000;
      const history = await phone.ask("usage.readHistory", {
        from: 0,
        to: 2 * day,
        grain: "day",
        timeZone: "UTC",
      });
      expect(history).toMatchObject({
        kind: "accepted",
        result: {
          kind: "usageHistory",
          grain: "day",
          starts: [0, day],
          buckets: [
            {
              start: 0,
              instanceId,
              model: "model-a",
              counters: { uncachedInput: 20, output: 16, reasoning: null, total: 36 },
              amount: 0.5,
              currency: "USD",
              amountByKind: null,
              cacheSavings: null,
              records: 2,
              unpricedRecords: 0,
              unpricedTokens: 0,
            },
          ],
          threads: [{ instanceId, count: 2 }],
          threadCount: 2,
        },
      });
      const refused = async (payload: object) => {
        const receipt = await phone.ask("usage.readHistory", payload);
        return receipt?.kind === "rejected" ? receipt.failure : receipt?.kind;
      };
      expect(
        await refused({ from: 0, to: 49 * 3_600_000, grain: "hour", timeZone: "UTC" }),
      ).toEqual({ kind: "usageWindowTooWide", grain: "hour", maxBuckets: 48 });
      expect(await refused({ from: 0, to: 93 * day, grain: "day", timeZone: "UTC" })).toEqual({
        kind: "usageWindowTooWide",
        grain: "day",
        maxBuckets: 92,
      });
      expect(await refused({ from: day, to: day, grain: "day", timeZone: "UTC" })).toEqual({
        kind: "invalidState",
      });
      expect(await refused({ from: 0, to: day, grain: "day", timeZone: "Mars/Olympus" })).toEqual({
        kind: "invalidState",
      });
      f.denyAll();
      expect(await refused({ from: 0, to: day, grain: "day", timeZone: "UTC" })).toMatchObject({
        kind: "missingPermission",
        permission: "thread.view",
      });
    }),
  limit,
);

test(
  "git status reports upstream counts from local refs from minor 11 and pushes changes to a watch",
  () =>
    withFixture(async (f) => {
      const config = join(f.root, "..", "gitconfig");
      writeFileSync(config, "");
      const git = (...args: string[]) => {
        const result = Bun.spawnSync(["git", "-C", f.root, ...args], {
          stdout: "pipe",
          stderr: "pipe",
          env: {
            ...process.env,
            GIT_CONFIG_GLOBAL: config,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_AUTHOR_NAME: "fixture",
            GIT_AUTHOR_EMAIL: "fixture@example.invalid",
            GIT_COMMITTER_NAME: "fixture",
            GIT_COMMITTER_EMAIL: "fixture@example.invalid",
          },
        });
        if (result.exitCode !== 0) throw Error(result.stderr.toString());
        return result.stdout.toString().trim();
      };
      git("init", "-q", "-b", "main");
      git("commit", "--allow-empty", "-qm", "base");
      git("config", "remote.origin.url", join(f.root, "..", "missing.git"));
      git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
      git("config", "branch.main.remote", "origin");
      git("config", "branch.main.merge", "refs/heads/main");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      const request = { target: f.workspace, granularity: "detailed" };
      const status = async (client: Phone, payload: object = request) => {
        const receipt = await client.ask("git.readStatus", payload);
        if (receipt?.kind !== "accepted" || receipt.result.kind !== "gitStatus")
          throw Error(`Missing status: ${failure(receipt)}`);
        if (receipt.result.snapshot.kind !== "detailed") throw Error("Expected detailed status");
        return receipt.result.snapshot;
      };
      const notices = (client: Phone) =>
        client.received.filter((message) => message.kind === "git.statusChanged");
      const until = async (client: Phone, count: number, rounds = 80) => {
        for (let round = 0; round < rounds && notices(client).length < count; round++) {
          await Bun.sleep(50);
          await client.settle();
        }
        return notices(client);
      };

      const older = await f.connect("device", LINK_FACTS_MINOR - 1, every);
      expect((await status(older)).remote).toEqual({ kind: "unverified" });
      expect(failure(await older.ask("git.readStatus", { ...request, watch: true }))).toBe(
        "unsupported",
      );

      const phone = await f.connect("device", LINK_FACTS_MINOR, every);
      const first = await status(phone, { ...request, watch: true });
      expect(first.remote).toEqual({ kind: "local", upstream: "origin/main", ahead: 0, behind: 0 });

      git("commit", "--allow-empty", "-qm", "local");
      const [ahead] = await until(phone, 1);
      expect(ahead).toEqual({
        kind: "git.statusChanged",
        target: f.workspace,
        granularity: "detailed",
        sequence: first.sequence + 1,
      });
      const afterCommit = await status(phone);
      expect(afterCommit).toMatchObject({
        sequence: first.sequence + 1,
        remote: { kind: "local", ahead: 1, behind: 0 },
      });

      const theirs = git("commit-tree", "HEAD~1^{tree}", "-p", "HEAD~1", "-m", "theirs");
      git("update-ref", "refs/remotes/origin/main", theirs);
      expect((await until(phone, 2)).at(-1)?.sequence).toBe(first.sequence + 2);
      expect((await status(phone)).remote).toEqual({
        kind: "local",
        upstream: "origin/main",
        ahead: 1,
        behind: 1,
      });
      expect((await status(older)).remote).toEqual({ kind: "unverified" });
      expect(notices(older)).toEqual([]);

      await status(phone, { ...request, watch: false });
      git("commit", "--allow-empty", "-qm", "unwatched");
      expect(await until(phone, 3, 30)).toHaveLength(2);

      const generation = (n: number) => ({ ...f.workspace, generation: String(100 + n) });
      for (let n = 0; n < GIT_STATUS_WATCH_LIMIT; n++)
        expect(
          (await phone.ask("git.readStatus", { ...request, target: generation(n), watch: true }))
            ?.kind,
        ).toBe("accepted");
      expect(
        failure(
          await phone.ask("git.readStatus", {
            ...request,
            target: generation(GIT_STATUS_WATCH_LIMIT),
            watch: true,
          }),
        ),
      ).toBe("invalidState");
      await phone.ask("git.readStatus", { ...request, target: generation(0), watch: false });
      await status(phone, { ...request, watch: true });
      git("commit", "--allow-empty", "-qm", "watched again");
      expect(await until(phone, 3)).toHaveLength(3);

      f.denyAll();
      f.accessChanged();
      await phone.settle();
      git("commit", "--allow-empty", "-qm", "after revoke");
      expect(await until(phone, 4, 30)).toHaveLength(3);
      expect(failure(await phone.ask("git.readStatus", request))).toBe("missingPermission");
    }),
  limit,
);

function gitIn(root: string) {
  const config = join(root, "..", "gitconfig");
  writeFileSync(config, "");
  return (...args: string[]) => {
    const result = Bun.spawnSync(["git", "-C", root, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: config,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.invalid",
        GIT_COMMITTER_NAME: "fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      },
    });
    if (result.exitCode !== 0) throw Error(result.stderr.toString());
    return result.stdout.toString().trim();
  };
}
async function caughtErrors(run: (errors: unknown[]) => Promise<void>) {
  const errors: unknown[] = [];
  const hear = (error: unknown) => errors.push(error);
  process.on("uncaughtException", hear);
  process.on("unhandledRejection", hear);
  try {
    await run(errors);
  } finally {
    process.off("uncaughtException", hear);
    process.off("unhandledRejection", hear);
  }
}

test(
  "a connection that stops reading with git watches active coalesces notices and the daemon keeps running",
  () =>
    caughtErrors((errors) =>
      withFixture(async (f) => {
        const git = gitIn(f.root);
        git("init", "-q", "-b", "main");
        git("commit", "--allow-empty", "-qm", "base");
        const socket = { reading: true };
        const phone = await f.connect("device", LINK_FACTS_MINOR, every, { socket });
        const request = { target: f.workspace, granularity: "detailed", watch: true };
        const generation = (n: number) => ({ ...f.workspace, generation: String(200 + n) });
        for (let n = 0; n < GIT_STATUS_WATCH_LIMIT - 1; n++)
          expect(
            (await phone.ask("git.readStatus", { ...request, target: generation(n) }))?.kind,
          ).toBe("accepted");
        const watched = await phone.ask("git.readStatus", request);
        if (watched?.kind !== "accepted" || watched.result.kind !== "gitStatus")
          throw Error("Missing watch");
        const base = watched.result.snapshot.sequence;
        socket.reading = false;
        for (let n = 0; n < 12; n++) {
          git("commit", "--allow-empty", "-qm", `stalled ${n}`);
          await Bun.sleep(80);
          phone.release();
          await tick();
        }
        expect(errors).toEqual([]);
        expect(phone.closed).toBeNull();
        expect(phone.session.peer.deferredNotices).toBeLessThanOrEqual(1);
        const before = phone.received.filter((m) => m.kind === "git.statusChanged").length;
        const asked = phone.send("git.readStatus", {
          target: f.workspace,
          granularity: "detailed",
        });
        await tick();
        socket.reading = true;
        phone.resume();
        await phone.settle();
        expect((await phone.receipt(asked))?.kind).toBe("accepted");
        const after = phone.received.filter((m) => m.kind === "git.statusChanged").slice(before);
        expect(after.length).toBeGreaterThan(0);
        expect(after.length).toBeLessThanOrEqual(2);
        const last = after.at(-1);
        expect(last?.kind === "git.statusChanged" && last.sequence).toBeGreaterThan(base);
        expect((await phone.ask("git.readStatus", { ...request, watch: false }))?.kind).toBe(
          "accepted",
        );
        expect(errors).toEqual([]);
      }),
    ),
  limit,
);

test(
  "a connection closed while a git watch is active drops its notices without throwing",
  () =>
    caughtErrors((errors) =>
      withFixture(async (f) => {
        const git = gitIn(f.root);
        git("init", "-q", "-b", "main");
        git("commit", "--allow-empty", "-qm", "base");
        const phone = await f.connect("device", LINK_FACTS_MINOR, every);
        expect(
          (
            await phone.ask("git.readStatus", {
              target: f.workspace,
              granularity: "detailed",
              watch: true,
            })
          )?.kind,
        ).toBe("accepted");
        phone.session.peer.close();
        git("commit", "--allow-empty", "-qm", "after close");
        await Bun.sleep(600);
        phone.session.dispose();
        git("commit", "--allow-empty", "-qm", "after dispose");
        await Bun.sleep(600);
        expect(errors).toEqual([]);
        expect(phone.session.peer.deferredNotices).toBe(0);
      }),
    ),
  limit,
);

type Fixture = Awaited<ReturnType<typeof fixture>>;
function scopeTo(
  f: Fixture,
  projectId: string,
  permissions: readonly string[] = ["thread.view"],
  environmentRights: readonly string[] = [],
) {
  f.host.store.provisionProject(v.parse(ProjectIdSchema, projectId));
  const original = f.host.store.ceiling.bind(f.host.store);
  f.host.store.ceiling = (principal, target, permission) => {
    if (target.kind === "environment")
      return environmentRights.includes(permission) ? "open" : null;
    if (!permissions.includes(permission)) return null;
    const inside =
      target.kind === "project"
        ? target.projectId === projectId
        : target.kind === "thread" &&
          readThread(f.store.db, target.threadId)?.projectId === projectId;
    return inside ? "open" : null;
  };
  f.accessChanged();
  return () => {
    f.host.store.ceiling = original;
    f.accessChanged();
  };
}
function otherProject(f: Fixture) {
  const root = join(f.root, "..", `other-${id()}`);
  mkdirSync(root);
  const actor = { id: f.owner, environmentId: f.host.identity.id, allows: () => true };
  const project = registerProject({
    transaction: f.store,
    environmentId: f.host.identity.id,
    actor,
    realPath: root,
    commandId: v.parse(CommandIdSchema, id()),
  });
  if (project.kind !== "accepted" || project.result.kind !== "projectRegistered")
    throw Error("Missing project");
  const started = acceptFirstInput({
    transaction: f.store,
    verifiedActor: actor,
    commandId: v.parse(CommandIdSchema, id()),
    threadStart: {
      projectId: project.result.project.id,
      worktreeId: null,
      content: { text: "other", references: [], attachments: [] },
    },
  });
  if (started.kind !== "accepted" || started.result.kind !== "threadStarted")
    throw Error("Missing thread");
  f.host.store.provisionProject(project.result.project.id);
  return { projectId: project.result.project.id, threadId: started.result.threadId, root };
}
const codexRegistration = (enabled: boolean, expectedVersion: string | null = null) => ({
  expectedVersion,
  registration: {
    family: "codex",
    instanceId: "codex-main",
    displayName: "Codex",
    enabled,
    driver: {
      executable: null,
      endpoint: null,
      historyRoot: null,
      configurationRoot: null,
      variables: {},
    },
    credential: null,
    model: null,
    permission: { ceiling: "edits", selected: "ask" },
  },
});

test(
  "executor.list reports the configured instances from minor 12 to the owner and to a project device, and a change is announced",
  () =>
    withFixture(async (f) => {
      const listed = async (client: Phone) => {
        const receipt = await client.ask("executor.list", {});
        if (receipt?.kind !== "accepted" || receipt.result.kind !== "executorList")
          throw Error(`Missing list: ${failure(receipt)}`);
        return receipt.result.executors;
      };
      const notices = (client: Phone) =>
        client.received.filter((message) => message.kind === "executor.listChanged");

      const older = await f.connect("device", CATALOG_CHANGES_MINOR - 1, every);
      expect(failure(await older.ask("executor.list", {}))).toBe("unsupported");

      const owner = await f.connect("device", CATALOG_CHANGES_MINOR, every);
      const configured = owner.received.find((m) => m.kind === "session.configuration");
      expect(configured?.kind === "session.configuration" && configured.executors).toEqual([]);
      expect(await listed(owner)).toEqual([]);

      const saved = await owner.ask("executor.configure", codexRegistration(true));
      expect(saved).toMatchObject({ kind: "accepted", result: { kind: "executorConfigured" } });
      await owner.settle();
      expect(notices(owner)).toHaveLength(1);
      expect(notices(older)).toEqual([]);
      expect<unknown>(await listed(owner)).toEqual([
        {
          instanceId: "codex-main",
          family: "codex",
          displayName: "Codex",
          enabled: true,
          configurationVersion: "1",
          permission: { ceiling: "edits", selected: "ask" },
          snapshot: null,
          readiness: null,
        },
      ]);

      const restore = scopeTo(f, f.projectId, ["thread.view"], ["settings.change"]);
      const device = await f.connect("device", CATALOG_CHANGES_MINOR, every);
      expect(await listed(device)).toHaveLength(1);
      await owner.ask("executor.configure", codexRegistration(false, "1"));
      await device.settle();
      await owner.settle();
      expect(notices(device)).toHaveLength(1);
      expect((await listed(device))[0]).toMatchObject({
        enabled: false,
        configurationVersion: "2",
      });

      f.denyAll();
      f.accessChanged();
      const refused = await device.ask("executor.list", {});
      expect(refused).toMatchObject({
        kind: "rejected",
        failure: { kind: "missingPermission", permission: "thread.view" },
      });
      restore();
    }),
  limit,
);

test(
  "a sign-in change is announced, a new probe time alone is not, and the configuration stays within a control frame",
  () =>
    withFixture(async (f) => {
      const snapshot = {
        instanceId: "codex-main",
        family: "codex",
        version: 3,
        checkedAt: 10,
        matrix: Object.fromEntries(
          Object.keys(CapabilityMatrixSchema.entries).map((key) => [key, { kind: "native" }]),
        ),
        permission: { ceiling: "edits", selected: "ask" },
      };
      const layer = (state: "yes" | "no") => ({ state, verifiedAt: 10 });
      const readiness = (signedIn: "yes" | "no") => ({
        configured: layer("yes"),
        installed: layer("yes"),
        authenticated: layer(signedIn),
        model: layer("yes"),
        operation: layer("yes"),
      });
      const listing = {
        instanceId: "codex-main",
        family: "codex",
        displayName: "Codex",
        enabled: true,
        configurationVersion: "1",
        permission: { ceiling: "edits", selected: "ask" },
        snapshot,
        readiness: readiness("yes"),
      };
      let revision = 1;
      let current = [listing];
      const executors = {
        revision: () => revision,
        list: () => current,
      } as unknown as ExecutorInstances;
      const owner = await f.connect("device", CATALOG_CHANGES_MINOR, every, { executors });
      const configured = owner.received.find((m) => m.kind === "session.configuration");
      expect(configured?.kind === "session.configuration" && configured.executors).toEqual([]);
      const listed = await owner.ask("executor.list", {});
      expect<unknown>(listed).toMatchObject({
        kind: "accepted",
        result: { kind: "executorList", executors: [listing] },
      });
      const notices = () => owner.received.filter((m) => m.kind === "executor.listChanged");
      revision++;
      current = [{ ...listing, snapshot: { ...snapshot, checkedAt: 20 } }];
      await owner.settle();
      expect(notices()).toEqual([]);
      revision++;
      current = [{ ...listing, readiness: readiness("no") }];
      await owner.settle();
      expect(notices()).toEqual([{ kind: "executor.listChanged" }]);
    }),
  limit,
);

test(
  "a project device reads the usage of the threads it may view, and the owner reads all of it",
  () =>
    withFixture(async (f) => {
      const other = otherProject(f);
      const instanceId = v.parse(ExecutorInstanceIdSchema, "primary");
      const spend = (thread: string, output: number) =>
        f.store.services.accountUsage.recordUsage({
          instanceId,
          threadId: v.parse(ThreadIdSchema, thread),
          nativeSessionId: v.parse(NativeSessionIdSchema, "native"),
          sourceId: `step-${thread}`,
          scope: { kind: "step", roundId: v.parse(RoundIdSchema, `round-${thread}`), stepId: "s" },
          model: "model-a",
          observedAt: 20,
          counters: {
            uncachedInput: 1,
            cacheRead: 0,
            cacheWrite: 0,
            output,
            reasoning: null,
            total: null,
          },
          amount: null,
          currency: null,
          priceSource: "unknown",
        });
      spend(f.threadId, 10);
      spend(other.threadId, 100);
      spend("deleted-thread", 1000);
      const query = { from: 0, to: 86_400_000, grain: "day", timeZone: "UTC" };
      const history = async (client: Phone) => {
        const receipt = await client.ask("usage.readHistory", query);
        if (receipt?.kind !== "accepted" || receipt.result.kind !== "usageHistory")
          return failure(receipt);
        return {
          output: receipt.result.buckets.map((bucket) => bucket.counters.output),
          threads: receipt.result.threadCount,
        };
      };

      const owner = await f.connect("device", USAGE_CONTEXT_MINOR, every);
      expect(await history(owner)).toEqual({ output: [1110], threads: 3 });

      const restore = scopeTo(f, f.projectId);
      const device = await f.connect("device", USAGE_CONTEXT_MINOR, every);
      expect(await history(device)).toEqual({ output: [10], threads: 1 });
      restore();

      scopeTo(f, "no-such-project");
      expect(await history(device)).toBe("missingPermission");
      const refused = await device.ask("usage.readHistory", query);
      expect(refused).toMatchObject({
        kind: "rejected",
        failure: { kind: "missingPermission", permission: "thread.view" },
      });
    }),
  limit,
);

test(
  "a project device that may start threads reads an enabled instance's quota but not a disabled one, and never refreshes it",
  () =>
    withFixture(async (f) => {
      const owner = await f.connect("device", CATALOG_CHANGES_MINOR, every);
      await owner.ask("executor.configure", codexRegistration(true));
      const read = { instanceId: "codex-main" };
      expect(failure(await owner.ask("executor.readQuota", read))).toBe("accepted");

      scopeTo(f, f.projectId, ["thread.view", "thread.send"]);
      const sender = await f.connect("device", CATALOG_CHANGES_MINOR, every);
      expect(failure(await sender.ask("executor.readQuota", read))).toBe("accepted");
      expect(failure(await sender.ask("executor.refreshQuota", read))).toBe("missingPermission");

      scopeTo(f, f.projectId, ["thread.view"]);
      const viewer = await f.connect("device", CATALOG_CHANGES_MINOR, every);
      expect(failure(await viewer.ask("executor.readQuota", read))).toBe("missingPermission");

      scopeTo(f, f.projectId, ["thread.view", "thread.send"], ["settings.change"]);
      await owner.ask("executor.configure", codexRegistration(false, "1"));
      expect(failure(await sender.ask("executor.readQuota", read))).toBe("missingPermission");
    }),
  limit,
);

test(
  "attention.read answers the current facts of a thread the reader may view",
  () =>
    withFixture(async (f) => {
      const owner = await f.connect("device", 3, every);
      const current = await owner.ask("attention.read", {
        threadId: f.threadId,
        selection: { kind: "current" },
      });
      expect(current).toMatchObject({
        kind: "accepted",
        result: {
          kind: "attentionFacts",
          facts: {
            ownerId: f.owner,
            environmentId: f.host.identity.id,
            root: { threadId: f.threadId, grouping: "ordinary" },
            descendants: [],
          },
        },
      });
      expect(
        failure(
          await owner.ask("attention.read", {
            threadId: f.threadId,
            selection: {
              kind: "object",
              databaseGeneration: "1",
              object: { kind: "request", requestId: "r" },
            },
          }),
        ),
      ).toBe("unsupported");

      const other = otherProject(f);
      scopeTo(f, other.projectId);
      expect(
        failure(
          await owner.ask("attention.read", {
            threadId: f.threadId,
            selection: { kind: "current" },
          }),
        ),
      ).toBe("notFound");
      expect(
        await owner.ask("attention.read", {
          threadId: other.threadId,
          selection: { kind: "current" },
        }),
      ).toMatchObject({
        kind: "accepted",
        result: { facts: { root: { threadId: other.threadId } } },
      });
    }),
  limit,
);

test(
  "a project change is announced from minor 12 to the sessions that may view the project",
  () =>
    withFixture(async (f) => {
      const notices = (client: Phone) =>
        client.received.filter((message) => message.kind === "project.listChanged");
      const owner = await f.connect("device", CATALOG_CHANGES_MINOR, every);
      const older = await f.connect("device", CATALOG_CHANGES_MINOR - 1, every);
      const spare = join(f.root, "..", "spare");
      mkdirSync(spare);
      const registered = await owner.ask("project.register", { realPath: spare });
      expect(registered).toMatchObject({ result: { kind: "projectRegistered" } });
      await owner.settle();
      await older.settle();
      expect(notices(owner)).toEqual([{ kind: "project.listChanged" }]);
      expect(notices(older)).toEqual([]);

      const restore = scopeTo(f, f.projectId);
      const device = await f.connect("device", CATALOG_CHANGES_MINOR, every);
      otherProject(f);
      await device.settle();
      expect(notices(device)).toEqual([]);
      restore();
      await device.settle();
      expect(notices(device)).toEqual([{ kind: "project.listChanged" }]);
    }),
  limit,
);

test(
  "project.list names each project's conversation count from minor 14, the count project.remove expects",
  () =>
    withFixture(async (f) => {
      const spare = join(f.root, "..", "counted-spare");
      mkdirSync(spare);
      const owner = await f.connect("device", SERVER_STREAMS_MINOR, every);
      const registered = await owner.ask("project.register", { realPath: spare });
      if (registered?.kind !== "accepted" || registered.result.kind !== "projectRegistered")
        throw Error("Missing spare project");
      const spareId = registered.result.project.id;
      const listed = await owner.ask("project.list", {});
      if (listed?.kind !== "accepted" || listed.result.kind !== "projectList")
        throw Error("Expected a project list");
      const counts = listed.result.threadCounts ?? {};
      expect(counts[spareId]).toBe(0);
      expect(counts[f.projectId]).toBeGreaterThan(0);
      expect(Object.keys(counts).sort()).toEqual(listed.result.projects.map((p) => p.id).sort());
      const removal = await owner.ask("project.remove", {
        projectId: f.projectId,
        expectedThreadCount: 100_000,
      });
      expect(removal).toMatchObject({
        kind: "rejected",
        failure: { threadCount: counts[f.projectId] },
      });
      const older = await f.connect("device", SERVER_STREAMS_MINOR - 1, every);
      const legacy = await older.ask("project.list", {});
      if (legacy?.kind !== "accepted" || legacy.result.kind !== "projectList")
        throw Error("Expected a project list");
      expect("threadCounts" in legacy.result).toBe(false);
      expect(legacy.result.projects.map((p) => p.id)).toEqual(
        listed.result.projects.map((p) => p.id),
      );
    }),
  limit,
);

test(
  "a paired device works across the whole environment but does not administer access",
  () =>
    withFixture(async (f) => {
      const outside = realpathSync.native(mkdtempSync(join(tmpdir(), "kraka-paired-")));
      const otherRoot = join(outside, "other-project");
      mkdirSync(otherRoot);
      const other = registerProject({
        transaction: f.store,
        environmentId: f.host.identity.id,
        actor: { id: f.owner, environmentId: f.host.identity.id, allows: () => true },
        realPath: otherRoot,
        commandId: v.parse(CommandIdSchema, id()),
      });
      if (other.kind !== "accepted" || other.result.kind !== "projectRegistered")
        throw Error("Missing second project");
      const otherId = other.result.project.id;
      const browser = f.pair("browser");
      const stranger = f.pair("stranger");
      const device = await f.connect("device", PROJECT_ADDING_MINOR, every, {}, browser);
      const accepted = async (method: string, payload: unknown) => {
        const receipt = await device.ask(method, payload);
        if (receipt?.kind !== "accepted") throw Error(`${method}: ${JSON.stringify(receipt)}`);
        return receipt.result;
      };
      expect(await accepted("project.access", {})).toEqual({
        kind: "projectAccess",
        access: {
          scope: "environment",
          pairedDevicesFullAccess: true,
          addProjects: true,
          browseHost: true,
          manageProjects: true,
          refreshQuota: true,
          administerAccess: false,
        },
      });
      const listed = await accepted("project.list", {});
      if (listed.kind !== "projectList") throw Error("Expected a project list");
      expect(listed.projects.map((p) => p.id).sort()).toEqual([f.projectId, otherId].sort());
      const usage = await accepted("usage.readHistory", {
        from: 0,
        to: 86_400_000,
        grain: "day",
        timeZone: "UTC",
      });
      expect(usage.kind).toBe("usageHistory");
      const root = await accepted("host.listDirectory", {
        directory: "/",
        after: null,
        directoriesOnly: true,
      });
      expect(root).toMatchObject({
        kind: "hostDirectoryListed",
        directory: { kind: "listed", path: "/" },
      });
      if (root.kind !== "hostDirectoryListed" || root.directory.kind !== "listed")
        throw Error("Expected a listing");
      expect(root.directory.entries.every((entry) => entry.kind === "directory")).toBe(true);
      const state = await device.ask("host.listDirectory", {
        directory: realpathSync.native(f.store.writer.stateDirectory),
        after: null,
      });
      expect(state).toMatchObject({
        kind: "rejected",
        failure: { kind: "workspaceRefused", reason: "privatePath" },
      });
      const fresh = join(outside, "made", "by", "browser");
      const added = await accepted("project.add", { path: fresh, createMissing: true });
      if (added.kind !== "projectAdded") throw Error("Expected an added project");
      expect(added.added).toMatchObject({ existing: false, createdDirectories: 3, relations: [] });
      const renamed = await accepted("project.rename", {
        projectId: otherId,
        baseVersion: other.result.project.version,
        name: "Other work",
      });
      expect(renamed).toMatchObject({ kind: "projectRenamed", project: { name: "Other work" } });
      expect(
        await accepted("project.remove", { projectId: otherId, expectedThreadCount: 0 }),
      ).toEqual({ kind: "projectRemoved", removed: { projectId: otherId, threadIds: [] } });
      const strangerView = await f.connect("device", PROJECT_ADDING_MINOR, every, {}, stranger);
      const seen = await strangerView.ask("project.list", {});
      if (seen?.kind !== "accepted" || seen.result.kind !== "projectList")
        throw Error("Expected a list");
      expect(seen.result.projects.map((p) => p.id).sort()).toEqual(
        [f.projectId, added.added.project.id].sort(),
      );
      const browserActor = f.host.store.device(browser.signer.deviceId);
      if (!browserActor) throw Error("Missing paired device");
      const administer = (method: "device.pairing.invite" | "device.revoke", payload: object) =>
        f.host.store.command(browserActor, {
          method,
          commandId: v.parse(CommandIdSchema, id()),
          payload,
        } as Parameters<typeof f.host.store.command>[1]);
      expect(failure(administer("device.pairing.invite", { projectId: f.projectId }))).toBe(
        "missingPermission",
      );
      expect(
        failure(
          administer("device.revoke", {
            deviceId: stranger.signer.deviceId,
            deviceKeyId: stranger.signer.keyId,
          }),
        ),
      ).toBe("missingPermission");
      expect(f.host.store.device(stranger.signer.deviceId)?.deviceKey.state.kind).toBe("usable");
      rmSync(outside, { recursive: true, force: true });
    }),
  limit,
);

test(
  "with the owner's switch off a paired device is scoped to its project again",
  () =>
    withFixture(async (f) => {
      const browser = f.pair("browser");
      const owner = await f.connect("device", PROJECT_ADDING_MINOR, every);
      const target = { kind: "environment", environmentId: f.host.identity.id };
      const read = await owner.ask("settings.read", {
        field: "pairedDevicesFullAccess",
        target,
        checkout: null,
      });
      if (read?.kind !== "accepted" || read.result.kind !== "settingRead")
        throw Error(JSON.stringify(read));
      const write = await owner.ask("settings.write", {
        field: "pairedDevicesFullAccess",
        target,
        checkout: null,
        baseVersion: read.result.readback.fieldVersion,
        change: { kind: "set", value: false },
      });
      expect(write?.kind).toBe("accepted");
      const device = await f.connect("device", PROJECT_ADDING_MINOR, every, {}, browser);
      expect(await device.ask("project.access", {})).toMatchObject({
        kind: "accepted",
        result: {
          access: {
            scope: "project",
            pairedDevicesFullAccess: false,
            addProjects: false,
            browseHost: false,
            manageProjects: false,
          },
        },
      });
      expect(
        failure(await device.ask("project.add", { path: join(f.root, "x"), createMissing: true })),
      ).toBe("missingPermission");
      expect(failure(await device.ask("host.listDirectory", { directory: "/", after: null }))).toBe(
        "missingPermission",
      );
      const listed = await device.ask("project.list", {});
      expect(listed).toMatchObject({
        kind: "accepted",
        result: { projects: [{ id: f.projectId }] },
      });
    }),
  limit,
);

test(
  "revoking a paired device ends its session and every right",
  () =>
    withFixture(async (f) => {
      const browser = f.pair("browser");
      const device = await f.connect("device", PROJECT_ADDING_MINOR, every, {}, browser);
      expect((await device.ask("project.access", {}))?.kind).toBe("accepted");
      const ownerDevice = f.host.store.device(f.signer.deviceId);
      if (!ownerDevice) throw Error("Missing owner");
      expect(
        f.host.store.revokeDevice({
          actor: ownerDevice,
          deviceId: browser.signer.deviceId,
          deviceKeyId: browser.signer.keyId,
          commandId: v.parse(CommandIdSchema, id()),
        }).kind,
      ).toBe("accepted");
      expect(
        f.host.store.ceiling(
          browser.principalId,
          { kind: "environment", environmentId: f.host.identity.id },
          "thread.view",
        ),
      ).toBeNull();
      const after = await device.ask("project.access", {}).then(
        (receipt) => receipt?.kind ?? "none",
        (error: unknown) => (error instanceof Error ? error.message : "failed"),
      );
      expect(after).toBe("Invalid signed session");
    }),
  limit,
);

test(
  "a large command reply never takes the stream id a newer client picks for its next subscription",
  () =>
    withFixture(async (f) => {
      const crowded = mkdtempSync(join(tmpdir(), "kraka-crowded-"));
      try {
        for (let n = 0; n < 60; n++)
          writeFileSync(join(crowded, `a-rather-long-file-name-number-${n}.txt`), "x");
        for (const minor of [SERVER_STREAMS_MINOR - 1, SERVER_STREAMS_MINOR]) {
          const phone = await f.connect("device", minor, every);
          const listed = await phone.ask("host.listDirectory", { directory: crowded, after: null });
          expect(listed?.kind).toBe("accepted");
          const opened = await phone.ask("subscription.openThread", {
            subscriptionId: id(),
            streamId: 1,
            threadId: f.threadId,
            knownWindow: [],
            after: null,
            recheckTodos: [],
          });
          expect(opened?.kind).toBe(minor < SERVER_STREAMS_MINOR ? "rejected" : "accepted");
        }
      } finally {
        rmSync(crowded, { recursive: true, force: true });
      }
    }),
  limit,
);

test(
  "a paired device works in its projects but administers nothing, with the full-access switch on and off",
  () =>
    withFixture(async (f) => {
      const upgrades: string[] = [];
      const overrides = {
        upgradeEnvironment: async (_actor: unknown, request: SignedRequest) => {
          upgrades.push(request.commandId);
          return notFound(request.commandId);
        },
      } as Overrides;
      const browser = f.pair("browser");
      const environment = { kind: "environment", environmentId: f.host.identity.id };
      const registration = {
        family: "codex",
        instanceId: "added-by-device",
        displayName: "Device codex",
        enabled: true,
        driver: {
          executable: "/bin/false",
          endpoint: null,
          configurationRoot: null,
          historyRoot: null,
          variables: {},
        },
        credential: null,
        model: null,
        permission: { ceiling: "edits", selected: "ask" },
      };
      const administration = [
        ["executor.configure", { expectedVersion: null, registration }],
        [
          "executor.startLogin",
          { instanceId: "primary", interaction: "nativeCli", expectedAccount: "someone" },
        ],
        ["executor.readLogin", { instanceId: "primary", flowId: id() }],
        ["executor.cancelLogin", { instanceId: "primary", flowId: id() }],
        ["environment.upgrade", { targetVersion: "9.9.9" }],
      ] as const;
      const accessCommands = [
        ["device.pairing.invite", { projectId: f.projectId }],
        ["device.revoke", { deviceId: f.signer.deviceId, deviceKeyId: f.signer.keyId }],
        ["access.listSessions", {}],
        [
          "access.grant",
          {
            target: environment,
            principalId: browser.principalId,
            permission: "settings.change",
            inheritance: "children",
            modeCeiling: "open",
          },
        ],
      ] as const;
      const administer = (method: string, payload: object) => {
        const actor = f.host.store.device(browser.signer.deviceId);
        if (!actor) throw Error("Missing paired device");
        return f.host.store.command(actor, {
          method,
          commandId: v.parse(CommandIdSchema, id()),
          payload,
        } as Parameters<typeof f.host.store.command>[1]);
      };
      const owner = await f.connect("device", SERVER_STREAMS_MINOR, every, overrides);
      const switchTo = async (value: boolean) => {
        const read = await owner.ask("settings.read", {
          field: "pairedDevicesFullAccess",
          target: environment,
          checkout: null,
        });
        if (read?.kind !== "accepted" || read.result.kind !== "settingRead")
          throw Error(JSON.stringify(read));
        return owner.ask("settings.write", {
          field: "pairedDevicesFullAccess",
          target: environment,
          checkout: null,
          baseVersion: read.result.readback.fieldVersion,
          change: { kind: "set", value },
        });
      };
      for (const full of [true, false]) {
        if (!full) expect((await switchTo(false))?.kind).toBe("accepted");
        const device = await f.connect("device", SERVER_STREAMS_MINOR, every, overrides, browser);
        for (const [method, payload] of administration)
          expect([full, method, failure(await device.ask(method, payload))]).toEqual([
            full,
            method,
            "missingPermission",
          ]);
        for (const [method, payload] of accessCommands)
          expect([full, method, failure(administer(method, payload))]).toEqual([
            full,
            method,
            "missingPermission",
          ]);
        const read = await device.ask("settings.read", {
          field: "pairedDevicesFullAccess",
          target: environment,
          checkout: null,
        });
        const fieldVersion =
          read?.kind === "accepted" && read.result.kind === "settingRead"
            ? read.result.readback.fieldVersion
            : "1";
        expect(
          failure(
            await device.ask("settings.write", {
              field: "pairedDevicesFullAccess",
              target: environment,
              checkout: null,
              baseVersion: fieldVersion,
              change: { kind: "set", value: !full },
            }),
          ),
        ).toBe("missingPermission");
        expect(failure(await device.ask("executor.list", {}))).toBe("accepted");
        const opened = await device.ask("terminal.open", {
          threadId: f.threadId,
          grid: { cols: 80, rows: 24 },
        });
        expect(failure(opened)).not.toBe("missingPermission");
        if (opened?.kind === "accepted" && opened.result.kind === "terminalSession") {
          const { threadId, terminalId, generation } = opened.result.session;
          const closing = device.send("terminal.close", { threadId, terminalId, generation });
          let closed = await device.receipt(closing);
          for (let n = 0; !closed && n < 200; n++) {
            await Bun.sleep(10);
            closed = await device.receipt(closing);
          }
          expect(failure(closed)).toBe("accepted");
        }
        expect(
          failure(
            await device.ask("executor.refresh", { projectId: f.projectId, instanceId: "primary" }),
          ),
        ).not.toBe("missingPermission");
        expect(
          failure(await device.ask("executor.refresh", { projectId: null, instanceId: "primary" })),
        ).toBe(
          full
            ? failure(
                await owner.ask("executor.refresh", { projectId: null, instanceId: "primary" }),
              )
            : "missingPermission",
        );
      }
      expect(upgrades).toEqual([]);
      expect(
        failure(await owner.ask("executor.configure", { expectedVersion: null, registration })),
      ).not.toBe("missingPermission");
      expect(failure(await switchTo(true))).toBe("accepted");
    }),
  limit,
);

const iphone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const linuxFirefox = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
const tailnet = "https://studio.example-tailnet.ts.net";
function applicant(
  f: Fixture,
  inviteId: string,
  target: { kind: "environment"; environmentId: string },
  label: string | undefined,
  userAgent: string,
) {
  const keys = keyPair();
  const deviceId = v.parse(DeviceIdSchema, id());
  const requestId = v.parse(PairingRequestIdSchema, id());
  const request = {
    kind: "pairing.request" as const,
    environmentId: f.host.identity.id,
    inviteId: v.parse(PairingInviteIdSchema, inviteId),
    requestId,
    deviceId,
    publicKey: keys.publicKey,
    target: target as Parameters<typeof f.host.store.application>[0]["target"],
    requestedPermissions: [...DEFAULT_DEVICE_PERMISSIONS],
    ...(label === undefined ? {} : { label }),
  };
  return {
    keys,
    deviceId,
    requestId,
    apply: () => f.host.store.application(request, { userAgent, origin: tailnet }),
  };
}
async function exchange(f: Fixture, who: ReturnType<typeof applicant>, inviteId: string) {
  const state = f.host.store.invitation(v.parse(PairingInviteIdSchema, inviteId));
  if (state?.kind !== "selected") throw Error("Expected a selected invite");
  const challenge = {
    kind: "pairing.challenge" as const,
    requestId: who.requestId,
    claimId: state.selection.claimId,
    challengeId: v.parse(ConnectionChallengeIdSchema, id()),
    challenge: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"),
  };
  const keyId = v.parse(DeviceKeyIdSchema, id());
  const fields = {
    kind: "pairing.exchange" as const,
    protocolVersion: { major: 1, minor: 0 },
    environmentId: f.host.identity.id,
    inviteId: state.inviteId,
    requestId: who.requestId,
    claimId: state.selection.claimId,
    deviceId: who.deviceId,
    deviceKeyId: keyId,
    challengeId: challenge.challengeId,
    challenge: challenge.challenge,
    sequence: 1,
    publicKey: who.keys.publicKey,
    method: "pairing.exchange" as const,
  };
  const result = await exchangeVerified({
    exchange: signed(fields, who.keys.privateKey) as Parameters<
      typeof exchangeVerified
    >[0]["exchange"],
    challenge,
    issuedAt: Date.now(),
    now: Date.now,
    store: f.host.store,
  });
  return {
    result,
    identity: {
      signer: { kind: "device" as const, deviceId: who.deviceId, keyId },
      privateKey: who.keys.privateKey,
    },
  };
}
const notices = (received: readonly ControlMessage[], kind: string) =>
  received.filter((message) => message.kind === kind);

test(
  "only an owner device administers devices, access, reach and lifecycle on the thread connection, from minor 16",
  () =>
    withFixture(async (f) => {
      const browser = f.pair("browser");
      const owner = await f.connect("device", DEVICE_ADMIN_MINOR, every);
      const older = await f.connect("device", DEVICE_ADMIN_MINOR - 1, every);
      const paired = await f.connect("device", DEVICE_ADMIN_MINOR, every, {}, browser);
      const environment = { kind: "environment", environmentId: f.host.identity.id };
      const administration: [string, object][] = [
        ["device.list", {}],
        ["device.invite", {}],
        ["device.pairing.listPending", {}],
        ["device.pairing.invite", { projectId: f.projectId }],
        [
          "device.pairing.listInvites",
          { target: { kind: "project", projectId: f.projectId }, after: null },
        ],
        ["device.rename", { deviceId: browser.signer.deviceId, label: "Taken over" }],
        ["device.revoke", { deviceId: f.signer.deviceId }],
        ["access.listSessions", {}],
        [
          "access.grant",
          {
            target: environment,
            principalId: browser.principalId,
            permission: "access.give",
            inheritance: "children",
            modeCeiling: "open",
          },
        ],
        ["reach.read", {}],
        ["reach.setTailscale", { enabled: true }],
        ["host.readLifecycle", {}],
        ["host.setLifecycle", { idleExitMinutes: 1 }],
      ];
      for (const [method, payload] of administration) {
        expect([method, failure(await paired.ask(method, payload))]).toEqual([
          method,
          "missingPermission",
        ]);
        expect([method, failure(await older.ask(method, payload))]).toEqual([
          method,
          "unsupported",
        ]);
      }
      expect(f.host.store.device(f.signer.deviceId)?.deviceKey.state.kind).toBe("usable");
      expect(f.host.store.hostSettings().idleExitMinutes).toBe(15);
      const listed = await owner.ask("device.list", {});
      if (listed?.kind !== "accepted" || listed.result.kind !== "devicesListed")
        throw Error(JSON.stringify(listed));
      const byId = new Map(listed.result.devices.map((d) => [d.deviceId, d]));
      expect(byId.get(f.signer.deviceId)).toMatchObject({
        role: "owner",
        current: true,
        online: true,
      });
      expect(byId.get(browser.signer.deviceId)).toMatchObject({
        role: "paired",
        current: false,
        online: true,
        renewalPending: false,
        addressRetired: false,
      });
      expect(await owner.ask("reach.read", {})).toMatchObject({
        kind: "accepted",
        result: { kind: "reachRead", reach: { tailscale: { enabled: false, phase: "off" } } },
      });
      expect(failure(await owner.ask("reach.setTailscale", { enabled: true }))).toBe("unsupported");
      expect(await owner.ask("host.setLifecycle", { idleExitMinutes: 5 })).toMatchObject({
        kind: "accepted",
        result: { kind: "lifecycleRead", lifecycle: { runsAs: "foreground", idleExitMinutes: 5 } },
      });
      expect(v.is(LifecycleSettingsSchema.entries.idleExitMinutes, 0)).toBe(false);
      expect(f.host.store.hostSettings().idleExitMinutes).toBe(5);
    }),
  limit,
);

test(
  "an environment-wide invite admits one device the owner recognises by its code, and a rejected applicant cannot return",
  () =>
    withFixture(async (f) => {
      const owner = await f.connect("device", DEVICE_ADMIN_MINOR, every);
      const invited = await owner.ask("device.invite", {});
      if (invited?.kind !== "accepted" || invited.result.kind !== "deviceInvited")
        throw Error(JSON.stringify(invited));
      const invitation = invited.result.invitation;
      const target = { kind: "environment" as const, environmentId: f.host.identity.id };
      expect(invitation).toMatchObject({ target, identity: f.host.identity });
      expect(invitation.expiresAt - Date.now()).toBeLessThanOrEqual(600_000);
      const hidden = String.fromCharCode(0x202e);
      const ana = applicant(f, invitation.inviteId, target, `  Ana's phone${hidden}  `, iphone);
      const other = applicant(f, invitation.inviteId, target, undefined, linuxFirefox);
      const first = ana.apply();
      const second = other.apply();
      if (typeof first === "string" || typeof second === "string")
        throw Error("Application refused");
      expect(first.confirmationCode).not.toBe(second.confirmationCode);
      await owner.settle();
      expect(
        notices(owner.received, "device.pairingChanged").map((n) =>
          n.kind === "device.pairingChanged" ? [n.change, n.requestId] : [],
        ),
      ).toEqual([
        ["invited", null],
        ["applied", ana.requestId],
        ["applied", other.requestId],
      ]);
      expect(JSON.stringify(notices(owner.received, "device.pairingChanged"))).not.toContain(
        first.confirmationCode,
      );
      const pending = await owner.ask("device.pairing.listPending", {});
      if (pending?.kind !== "accepted" || pending.result.kind !== "pendingListed")
        throw Error(JSON.stringify(pending));
      const working = [
        "thread.view",
        "thread.send",
        "thread.reply",
        "term.view",
        "term.input",
        "workspace.change",
        "owner.decide",
      ];
      expect(pending.result.applications).toEqual([
        expect.objectContaining({
          requestId: ana.requestId,
          label: "Ana's phone",
          platform: "ios",
          browser: "safari",
          confirmationCode: first.confirmationCode,
          permissions: working,
          state: "waiting",
        }),
        expect.objectContaining({
          requestId: other.requestId,
          label: "Firefox on Linux computer",
          platform: "linux",
          browser: "firefox",
        }),
      ]);
      expect(pending.result.invites.map((i) => i.inviteId)).toEqual([invitation.inviteId]);
      expect(
        await owner.ask("device.pairing.reject", { requestId: other.requestId }),
      ).toMatchObject({
        kind: "accepted",
        result: { kind: "applicationRejected", requestId: other.requestId },
      });
      expect(other.apply()).toBe("cancelled");
      expect(
        failure(
          await owner.ask("device.pairing.approve", {
            requestId: ana.requestId,
            confirmationCode: second.confirmationCode,
            permissions: working,
          }),
        ),
      ).toBe("invalidState");
      expect(
        failure(
          await owner.ask("device.pairing.approve", {
            requestId: ana.requestId,
            confirmationCode: first.confirmationCode,
            permissions: working,
          }),
        ),
      ).toBe("accepted");
      const paired = await exchange(f, ana, invitation.inviteId);
      expect(paired.result.kind).toBe("pairing.completed");
      const late = applicant(f, invitation.inviteId, target, "Late", iphone);
      expect(late.apply()).toBe("alreadyExchanged");
      const listed = await owner.ask("device.list", {});
      if (listed?.kind !== "accepted" || listed.result.kind !== "devicesListed")
        throw Error(JSON.stringify(listed));
      expect(listed.result.devices.find((d) => d.deviceId === ana.deviceId)).toMatchObject({
        label: "Ana's phone",
        role: "paired",
        platform: "ios",
        browser: "safari",
        pairedThrough: tailnet,
        online: false,
        lastSeenAt: null,
      });
      const principal = f.host.store.device(ana.deviceId)?.principal.id;
      if (!principal) throw Error("Missing paired principal");
      const environment = { kind: "environment" as const, environmentId: f.host.identity.id };
      expect(f.host.store.ceiling(principal, environment, "thread.send")).toBe("open");
      expect(f.host.store.ceiling(principal, environment, "access.give")).toBeNull();
      expect(f.host.store.ceiling(principal, environment, "settings.change")).toBeNull();
      const read = await owner.ask("settings.read", {
        field: "pairedDevicesFullAccess",
        target: environment,
        checkout: null,
      });
      if (read?.kind !== "accepted" || read.result.kind !== "settingRead")
        throw Error("No setting");
      expect(
        failure(
          await owner.ask("settings.write", {
            field: "pairedDevicesFullAccess",
            target: environment,
            checkout: null,
            baseVersion: read.result.readback.fieldVersion,
            change: { kind: "set", value: false },
          }),
        ),
      ).toBe("accepted");
      expect(f.host.store.ceiling(principal, environment, "thread.view")).toBeNull();
      const phone = await f.connect("device", DEVICE_ADMIN_MINOR, every, {}, paired.identity);
      expect(failure(await phone.ask("device.list", {}))).toBe("missingPermission");
      await owner.settle();
      expect(notices(owner.received, "device.listChanged").length).toBeGreaterThan(0);
    }),
  limit,
);

test(
  "a device forgets itself from minor 17, owners hear of it, another device id and the last owner are refused",
  () =>
    withFixture(async (f) => {
      const browser = f.pair("browser");
      const tablet = f.pair("tablet");
      const owner = await f.connect("device", DEVICE_FORGET_MINOR, every);
      const older = await f.connect("device", DEVICE_ADMIN_MINOR, every, {}, tablet);
      const device = await f.connect("device", DEVICE_FORGET_MINOR, every, {}, browser);
      expect(failure(await older.ask("device.forget", { deviceId: tablet.signer.deviceId }))).toBe(
        "unsupported",
      );
      expect(failure(await device.ask("device.forget", { deviceId: tablet.signer.deviceId }))).toBe(
        "missingPermission",
      );
      expect(failure(await device.ask("device.forget", { deviceId: f.signer.deviceId }))).toBe(
        "missingPermission",
      );
      expect(f.host.store.device(tablet.signer.deviceId)?.deviceKey.state.kind).toBe("usable");
      expect(f.host.store.device(f.signer.deviceId)?.deviceKey.state.kind).toBe("usable");
      expect(failure(await owner.ask("device.forget", { deviceId: f.signer.deviceId }))).toBe(
        "invalidState",
      );
      expect(f.host.store.device(f.signer.deviceId)?.deviceKey.state.kind).toBe("usable");
      await owner.settle();
      const heard = notices(owner.received, "device.listChanged").length;
      const commandId = device.send("device.forget", { deviceId: browser.signer.deviceId });
      expect(await device.receipt(commandId)).toMatchObject({
        kind: "accepted",
        result: { kind: "actionAccepted" },
      });
      for (let round = 0; round < 20 && device.closed === null; round++) {
        await Bun.sleep(50);
        await device.settle();
      }
      expect(device.closed).not.toBeNull();
      expect(f.host.store.device(browser.signer.deviceId)?.deviceKey.state.kind).toBe("revoked");
      expect(
        f.host.store.ceiling(
          browser.principalId,
          { kind: "project", projectId: f.projectId },
          "thread.view",
        ),
      ).toBeNull();
      for (let round = 0; round < 20; round++) {
        await Bun.sleep(50);
        await owner.settle();
        if (notices(owner.received, "device.listChanged").length > heard) break;
      }
      expect(notices(owner.received, "device.listChanged").length).toBeGreaterThan(heard);
      await expect(f.connect("device", DEVICE_FORGET_MINOR, every, {}, browser)).rejects.toThrow(
        "Session was not configured",
      );
      expect(f.host.store.device(tablet.signer.deviceId)?.deviceKey.state.kind).toBe("usable");
    }),
  limit,
);

test(
  "a paired device is refused executor setup and switching, but may ask for a re-check",
  () =>
    withFixture(async (f) => {
      const browser = f.pair("browser");
      const paired = await f.connect("device", EXECUTOR_ENABLE_MINOR, every, {}, browser);
      const refused: [string, object][] = [
        [
          "executor.register",
          {
            family: "codex",
            executable: null,
            configurationRoot: null,
            displayName: null,
            ceiling: null,
          },
        ],
        ["executor.forget", { instanceId: "primary", expectedVersion: "1" }],
        ["executor.startLogin", { instanceId: "primary", interaction: "nativeCli" }],
        ["executor.setEnabled", { instanceId: "primary", enabled: false, expectedVersion: "1" }],
      ];
      for (const [method, payload] of refused)
        expect([method, failure(await paired.ask(method, payload))]).toEqual([
          method,
          "missingPermission",
        ]);
      expect(await paired.ask("executor.recheck", { instanceId: null })).toMatchObject({
        kind: "accepted",
        result: { kind: "executorRecheck" },
      });
      const owner = await f.connect("device", EXECUTOR_ENABLE_MINOR - 1, every);
      expect(
        failure(
          await owner.ask("executor.setEnabled", {
            instanceId: "primary",
            enabled: false,
            expectedVersion: "1",
          }),
        ),
      ).toBe("unsupported");
    }),
  limit,
);

test(
  "from minor 19 the listing carries each instance's settings without secret values, older sessions see none of it, and only the owner changes an executor",
  () =>
    withFixture(async (f) => {
      const secret = "sk-connection-fixture-41d7-never-sent";
      const owner = await f.connect("device", EXECUTOR_EDIT_MINOR, every);
      expect(await owner.ask("executor.configure", codexRegistration(false))).toMatchObject({
        kind: "accepted",
      });
      const change = {
        instanceId: "codex-main",
        expectedVersion: "1",
        displayName: "Work Codex",
        variables: [
          { kind: "literal", name: "OPENAI_BASE_URL", value: "https://gateway.example/v1" },
          { kind: "secret", name: "OPENAI_API_KEY", value: secret },
        ],
        ceiling: "open",
        mode: "open",
      };
      expect(await owner.ask("executor.change", change)).toMatchObject({
        kind: "accepted",
        result: { kind: "executorConfigured", instanceId: "codex-main", version: "2" },
      });
      expect(failure(await owner.ask("executor.change", { ...change, displayName: "Again" }))).toBe(
        "idConflict",
      );
      const listing = async (client: Phone) => {
        const receipt = await client.ask("executor.list", {});
        if (receipt?.kind !== "accepted" || receipt.result.kind !== "executorList")
          throw Error(`Missing list: ${failure(receipt)}`);
        return receipt.result.executors;
      };
      const [mine] = await listing(owner);
      expect(mine).toMatchObject({
        displayName: "Work Codex",
        permission: { ceiling: "open", selected: "open" },
        setup: {
          settings: {
            variables: [
              { name: "OPENAI_BASE_URL", kind: "literal", value: "https://gateway.example/v1" },
              { name: "OPENAI_API_KEY", kind: "secret", value: null },
            ],
            launch: [],
            takesEndpoint: false,
          },
        },
      });
      const older = await f.connect("device", EXECUTOR_EDIT_MINOR - 1, every);
      const [earlier] = await listing(older);
      expect(earlier?.setup).toBeDefined();
      expect(earlier?.setup && "settings" in earlier.setup).toBe(false);
      expect(failure(await older.ask("executor.addable", {}))).toBe("unsupported");
      expect(failure(await older.ask("executor.change", { ...change, expectedVersion: "2" }))).toBe(
        "unsupported",
      );
      expect(
        failure(
          await older.ask("executor.register", {
            family: "codex",
            executable: null,
            configurationRoot: null,
            displayName: null,
            ceiling: null,
            ownAccount: true,
          }),
        ),
      ).toBe("unsupported");
      const browser = f.pair("browser");
      const paired = await f.connect("device", EXECUTOR_EDIT_MINOR, every, {}, browser);
      expect(
        failure(await paired.ask("executor.change", { ...change, expectedVersion: "2" })),
      ).toBe("missingPermission");
      expect(
        failure(
          await paired.ask("executor.register", {
            family: "acp",
            executable: null,
            configurationRoot: null,
            displayName: null,
            ceiling: null,
            agentId: "gemini",
          }),
        ),
      ).toBe("missingPermission");
      const addable = await paired.ask("executor.addable", {});
      expect(addable).toMatchObject({ kind: "accepted", result: { kind: "executorAddable" } });
      if (addable?.kind === "accepted" && addable.result.kind === "executorAddable")
        expect(addable.result.agents.some((agent) => agent.agentId === "gemini")).toBe(true);
      const [theirs] = await listing(paired);
      expect(theirs?.setup?.settings).toMatchObject({ account: null });
      for (const client of [owner, older, paired])
        expect(JSON.stringify(client.received)).not.toContain(secret);
    }),
  limit,
);

test(
  "the owner renames a device and revokes it by its id alone, which ends its session",
  () =>
    withFixture(async (f) => {
      const browser = f.pair("browser");
      const owner = await f.connect("device", DEVICE_ADMIN_MINOR, every);
      const device = await f.connect("device", DEVICE_ADMIN_MINOR, every, {}, browser);
      expect(failure(await device.ask("project.list", {}))).toBe("accepted");
      expect(v.is(DeviceLabelSchema, " padded")).toBe(false);
      expect(v.is(DeviceLabelSchema, `a${String.fromCharCode(0x202e)}b`)).toBe(false);
      expect(
        await owner.ask("device.rename", {
          deviceId: browser.signer.deviceId,
          label: "Kitchen tablet",
        }),
      ).toMatchObject({ kind: "accepted", result: { device: { label: "Kitchen tablet" } } });
      expect(failure(await owner.ask("device.revoke", { deviceId: browser.signer.deviceId }))).toBe(
        "accepted",
      );
      const after = await device.ask("project.list", {}).then(
        (receipt) => receipt?.kind ?? "none",
        (error: unknown) => (error instanceof Error ? error.message : "failed"),
      );
      expect(after).toBe("Invalid signed session");
      const listed = await owner.ask("device.list", {});
      if (listed?.kind !== "accepted" || listed.result.kind !== "devicesListed")
        throw Error(JSON.stringify(listed));
      expect(
        listed.result.devices.find((d) => d.deviceId === browser.signer.deviceId),
      ).toBeUndefined();
      expect(f.host.store.device(browser.signer.deviceId)?.deviceKey.state.kind).toBe("revoked");
      await expect(f.connect("device", DEVICE_ADMIN_MINOR, every, {}, browser)).rejects.toThrow(
        "Session was not configured",
      );
    }),
  limit,
);

test(
  "from minor 20 thread.setMode changes the thread's mode within the executor's and the device's ceilings, and older sessions are refused",
  () =>
    withFixture(async (f) => {
      const set = (client: Phone, mode: string, baseVersion: string) =>
        client.ask("thread.setMode", { threadId: f.threadId, mode, baseVersion });
      const older = await f.connect("device", THREAD_MODE_MINOR - 1, every);
      expect(failure(await set(older, "ask", "1"))).toBe("unsupported");
      const owner = await f.connect("device", THREAD_MODE_MINOR, every);
      expect(await set(owner, "edits", "1")).toMatchObject({
        kind: "rejected",
        failure: { kind: "modeLimited", limitedBy: "session", allowedModes: ["ask"] },
      });
      expect(await owner.ask("executor.configure", codexRegistration(true))).toMatchObject({
        kind: "accepted",
      });
      const round = f.store.db
        .query<{ id: string }, [string]>(
          "SELECT id FROM rounds WHERE json_extract(data,'$.threadId')=? LIMIT 1",
        )
        .get(f.threadId);
      if (!round) throw Error("Missing round");
      f.store.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
        round.id,
        "codex-main",
        "1",
        JSON.stringify({ id: "model", options: {} }),
      ]);
      expect(await set(owner, "open", "1")).toMatchObject({
        kind: "rejected",
        failure: {
          kind: "modeLimited",
          threadId: f.threadId,
          requestedMode: "open",
          limitedBy: "executor",
          allowedModes: ["ask", "edits"],
        },
      });
      expect(await set(owner, "edits", "7")).toMatchObject({
        kind: "rejected",
        failure: { kind: "threadVersionConflict", threadId: f.threadId, currentVersion: "1" },
      });
      expect(await set(owner, "edits", "1")).toMatchObject({
        kind: "accepted",
        result: {
          kind: "threadModeSet",
          threadId: f.threadId,
          mode: "edits",
          version: "2",
          effectiveAt: "nextTurn",
        },
      });
      expect(readThread(f.store.db, f.threadId)?.requestedMode).toBe("edits");
      const browser = f.pair("browser");
      f.host.store.db.run(
        "UPDATE grants SET body=json_set(body,'$.modeCeiling','ask') WHERE principal=?",
        [browser.principalId],
      );
      const paired = await f.connect("device", THREAD_MODE_MINOR, every, {}, browser);
      expect(await set(paired, "open", "2")).toMatchObject({
        kind: "rejected",
        failure: { kind: "modeLimited", limitedBy: "grant", allowedModes: ["ask"] },
      });
      expect(await set(paired, "ask", "2")).toMatchObject({
        kind: "accepted",
        result: { kind: "threadModeSet", mode: "ask", version: "3" },
      });
      expect(readThread(f.store.db, f.threadId)?.requestedMode).toBe("ask");
    }),
  limit,
);

test(
  "a device renews its own key near expiry with a proof from the new key; the old key retires on first use",
  () =>
    withFixture(async (f) => {
      const browser = f.pair("browser");
      const device = await f.connect("device", DEVICE_ADMIN_MINOR, every, {}, browser);
      const current = f.host.store.device(browser.signer.deviceId)?.deviceKey;
      if (current?.state.kind !== "usable") throw Error("Expected a usable key");
      const next = keyPair();
      const successor: SuccessorKey = {
        keyId: v.parse(DeviceKeyIdSchema, "browser-key-2"),
        publicKey: next.publicKey,
        sign: async (text) =>
          sign("sha256", Buffer.from(text), {
            key: next.privateKey,
            dsaEncoding: "ieee-p1363",
          }).toString("base64url"),
      };
      const renewal = await deviceKeyRenewal({
        environmentId: f.host.identity.id,
        deviceId: browser.signer.deviceId,
        current: { keyId: browser.signer.keyId, expiresAt: current.state.expiresAt },
        successor,
        now: Date.now(),
      });
      if (!renewal) throw Error("Expected a renewal near expiry");
      expect(
        await deviceKeyRenewal({
          environmentId: f.host.identity.id,
          deviceId: browser.signer.deviceId,
          current: { keyId: browser.signer.keyId, expiresAt: Date.now() + 20 * 86_400_000 },
          successor,
          now: Date.now(),
        }),
      ).toBeNull();
      const forged = { ...renewal.payload, proof: await successor.sign("something else") };
      expect(failure(await device.ask(renewal.method, forged))).toBe("invalidProof");
      const renewed = await device.ask(renewal.method, renewal.payload);
      if (!renewed || (renewed.kind !== "accepted" && renewed.kind !== "rejected"))
        throw Error("No receipt");
      expect(renewedDeviceKey(renewed, successor, browser.signer.deviceId)).toMatchObject({
        id: successor.keyId,
        state: { kind: "usable" },
      });
      expect(failure(await device.ask("project.list", {}))).toBe("accepted");
      const fresh = {
        signer: { ...browser.signer, keyId: successor.keyId },
        privateKey: next.privateKey,
      };
      const renewedSession = await f.connect("device", DEVICE_ADMIN_MINOR, every, {}, fresh);
      expect(failure(await renewedSession.ask("project.list", {}))).toBe("accepted");
      expect(f.host.store.device(browser.signer.deviceId)?.deviceKey.id).toBe(successor.keyId);
      const retired = await device.ask("project.list", {}).then(
        (receipt) => receipt?.kind ?? "none",
        (error: unknown) => (error instanceof Error ? error.message : "failed"),
      );
      expect(retired).toBe("Invalid signed session");
      await expect(f.connect("device", DEVICE_ADMIN_MINOR, every, {}, browser)).rejects.toThrow(
        "Session was not configured",
      );
      const owner = await f.connect("device", DEVICE_ADMIN_MINOR, every);
      const ownerNext = keyPair();
      const ownerKey = f.host.store.device(f.signer.deviceId)?.deviceKey;
      const ownerProof = sign(
        "sha256",
        Buffer.from(
          keyRenewalProofText({
            kind: "device.renewKey",
            environmentId: f.host.identity.id,
            deviceId: f.signer.deviceId,
            oldKeyId: f.signer.keyId,
            keyId: v.parse(DeviceKeyIdSchema, "phone-key-2"),
            publicKey: ownerNext.publicKey,
          }),
        ),
        { key: ownerNext.privateKey, dsaEncoding: "ieee-p1363" },
      ).toString("base64url");
      expect(ownerKey?.state.kind).toBe("usable");
      expect(
        failure(
          await owner.ask("device.renewKey", {
            keyId: "phone-key-2",
            publicKey: ownerNext.publicKey,
            proof: ownerProof,
          }),
        ),
      ).toBe("invalidState");
      const actor = f.host.store.device(browser.signer.deviceId);
      const ownerActor = f.host.store.device(f.signer.deviceId);
      if (!actor || !ownerActor) throw Error("Missing devices");
      expect(
        f.host.store.revokeDevice({
          actor: ownerActor,
          deviceId: browser.signer.deviceId,
          commandId: v.parse(CommandIdSchema, id()),
        }).kind,
      ).toBe("accepted");
      const again = keyPair();
      expect(
        f.host.store.renewKey(actor, v.parse(CommandIdSchema, id()), {
          keyId: v.parse(DeviceKeyIdSchema, "browser-key-3"),
          publicKey: again.publicKey,
          proof: renewal.payload.proof,
        }),
      ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
    }),
  limit,
);
