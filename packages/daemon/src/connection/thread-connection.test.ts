import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  canonicalJson,
  CommandIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  FlowPeer,
  HostInstanceIdSchema,
  P256PublicKeySchema,
  PrincipalIdSchema,
  type CommandReceipt,
  type ControlMessage,
  type SignedRequest,
  type WireMessage,
} from "@kraka/protocol";
import {
  acceptFirstInput,
  GitStatusCache,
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
import { utf8 } from "@kraka/protocol/utf8";
import type { WriterServices } from "../signed-requests/context";
import { writerProbe, type GivenProbe } from "../work/writer-probe";
import { threadConnection } from "./thread-connection";

// These cases record what the connection does today for each property a request or a receipt
// has. They drive one connection in this process: frames move only when a case moves them, so a
// case can change authority while a receipt is still queued.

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

type Overrides = Partial<Pick<WriterServices, "executors" | "accepting" | "upgradeEnvironment">> & {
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

  // An executor signer is known through the live grant table. The cases that use one replace the
  // table's two reads; nothing else about the grant is under test here.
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
      received: ControlMessage[] = [];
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
      { control: (message) => void received.push(message), data() {}, discarded() {} },
    );
    /** Hands the client's frames to the connection. Held frames are processed but not answered. */
    function deliver(wake = true) {
      client.pump();
      for (const data of toServer.splice(0)) session.peer.input(data);
      if (wake) session.wake();
    }
    /** Lets the connection send what it has queued, and the client acknowledge it. */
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
      /** Queues one request on the connection. With `hold`, its answer stays queued. */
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
    /** Every permission question is answered no from here on. The access database is untouched. */
    denyAll() {
      host.store.ceiling = () => null;
    },
    /** A commit from another connection, which is what the periodic recheck looks for. */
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
  "the hello lists thirteen features in a fixed order at minor 3",
  () =>
    withFixture(async (f) => {
      const phone = await f.connect("device", 3, every);
      expect(phone.hello.features).toEqual([...every]);
      expect(phone.hello.protocolVersion).toEqual({ major: 1, minor: 3 });
    }),
  limit,
);

const reference = { kind: "file", id: "attachment", version: "1" };
const content = (attachments: unknown[]) => ({ text: "x", references: [], attachments });
// One row per method that can name an attachment: the payload that does, what the request gets
// once the session has the feature, and for the three that carry optional references, the
// payload that names none.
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
      // The three optional carriers reached their handlers six times: twice each on the capable
      // session and on the one without the feature when no attachment was named.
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
      // A method with no route, and one with a route, both go to the tool host.
      expect(
        failure(
          await tool.ask("thread.readChild", { threadId: f.threadId, taskId: "t", waitMs: 0 }),
        ),
      ).toBe("expired");
      expect(failure(await tool.ask("thread.rename", { threadId: f.threadId, title: "t" }))).toBe(
        "expired",
      );
      expect(f.calls).toEqual(["tool:thread.readChild", "tool:thread.rename"]);
      // The attachment rule comes first for an executor too.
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
      // Accepted by the tool host, but the store has no upload in progress for it.
      expect(failure(await tool.ask("attachment.upload", upload))).toBe("invalidState");
      begin = true;
      const opened = await tool.ask("attachment.upload", upload);
      expect(opened?.kind === "accepted" && opened.result).toMatchObject({
        kind: "contentTransferOpened",
        transferId,
        offsetBytes: 0,
      });
      // The stream number is this connection's own, not the one the tool host answered with.
      expect(
        opened?.kind === "accepted" && "streamId" in opened.result && opened.result.streamId,
      ).not.toBe(2_000_000);
      // A receipt of any other method passes through as the tool host gave it.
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
      // Without this grant the accepted receipt is answered as not found.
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

// An upgrade takes long enough for the requester's authority to change under it. Whatever it
// ends in, the device that asked is told: the receipt while it may still upgrade, not found once
// it may not, and a rejection as it is.
test(
  "an upgrade whose requester lost the permission meanwhile, or never had it, is still answered",
  () =>
    withFixture(async (f) => {
      const upgrade = { kind: "environment", environmentId: f.host.identity.id } as const;
      const phone = await f.connect("device", 3, every, {
        // What a writer answers a requester it finds without the permission.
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
      // An owner device has no upgrade permission until the host grants it.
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
      // The upgrade is under way and the device may still ask for it. Then it may not.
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

// What a queued receipt needs to stay deliverable. Each row sends one request and holds its
// answer, then changes authority in one of two ways before letting the connection send:
// `denied` turns every permission off without a commit in the access database; `changed` does
// the same and adds a commit from another connection. The row says whether the connection
// closes (1011) or still delivers the receipt.
const heldRows = (f: { workspace: object; threadId: string }) =>
  [
    // Rechecked before every send.
    ["terminal.list", { threadId: f.threadId }, { denied: "closes", changed: "closes" }],
    [
      "executor.readLogin",
      { instanceId: "primary", flowId: "flow" },
      { denied: "closes", changed: "closes" },
    ],
    // Rechecked when the access database changed.
    ["thread.readUsage", { threadId: f.threadId }, { denied: "delivers", changed: "closes" }],
    [
      "git.readStatus",
      { target: f.workspace, granularity: "branch" },
      { denied: "delivers", changed: "closes" },
    ],
    // Not held to anything once queued.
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
          // The login receipt is produced a few microtasks later. Nothing is sent before the
          // release below, because sending waits for the next turn of the event loop.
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

// The five points where a fixture can watch or hold a request on its way through a connection.
// Each is given the request before any receipt leaves, and decides what happens next.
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

      // The injected receipt is the answer, and the input never reaches the writer.
      const injected = await phone.ask("input.send", input);
      expect(injected?.kind === "accepted" && injected.result).toEqual({ kind: "actionAccepted" });
      expect(f.calls).toEqual([]);

      // Without an injected receipt the writer answers, and the answer waits for the hook.
      inject = false;
      const sent = phone.send("input.send", input);
      expect(await phone.receipt(sent)).toBeNull();
      expect(f.calls).toEqual(["sendInput"]);
      held.shift()?.();
      expect(failure(await phone.receipt(sent))).toBe("notFound");

      // An answer and a decision wait for the hook. A read of an answer does not pass it.
      const todo = { threadId: f.threadId, todoRequestId: "missing" };
      const answered = phone.send("todo.answer", {
        ...todo,
        answers: [{ questionKey: "q", answer: "a" }],
      });
      expect(await phone.receipt(answered)).toBeNull();
      held.shift()?.();
      expect(failure(await phone.receipt(answered))).toBe("notFound");
      expect(failure(await phone.ask("todo.readAnswer", todo))).toBe("notFound");

      // What the setting hook returns is the receipt.
      expect(failure(await phone.ask("settings.write", { anything: true }))).toBe("notFound");

      // Every page of a subscription passes the page hook on its way out.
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
