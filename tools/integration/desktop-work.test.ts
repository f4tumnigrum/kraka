import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  CommandIdSchema,
  DEFAULT_DEVICE_PERMISSIONS,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  ExecutorInstanceIdSchema,
  P256PublicKeySchema,
  PairingInviteIdSchema,
  type DesktopIpcPush,
  type DesktopWorkPush,
  type DesktopWorkReply,
  type ProjectId,
  type ThreadId,
} from "@kraka/protocol";
import { installedList, type SessionSnapshot, type ThreadCache } from "@kraka/client-runtime";
import { openLocalInputs } from "@kraka/client-runtime/sqlite";
import { openDeviceCredentials } from "@kraka/cli-client";
import { listenBrowserDaemon, openAccessHost, replayScriptExecutor } from "@kraka/daemon/testing";
import { createPairingInvite } from "@kraka/environment";
import {
  openMachines,
  openWorkService,
  readDeviceKey,
  registeredEnvironments,
  workGate,
} from "@kraka/desktop/testing";
import { beginApplication } from "../fixtures/common/paired-project";
import { configureLocalOwner } from "../fixtures/common/local-owner";
import { connectLocalOwner, finishedCapture } from "../fixtures/common/local-owner-client";
import { accepted } from "../fixtures/common/writer-fixture";

type Daemon = Awaited<ReturnType<typeof listenBrowserDaemon>>;
type Contents = {
  readonly mainFrame: { readonly url: string };
  readonly isDestroyed: () => boolean;
  readonly send: (channel: string, message: DesktopIpcPush) => void;
};

const page = "kraka://app/";
let scratch = "";
let stateDir = "";
let daemon: Daemon | null = null;
let endpoint: string | null = null;
let host: Awaited<ReturnType<typeof openAccessHost>> | undefined;
let storage: ReturnType<typeof openLocalInputs> | undefined;
let service: ReturnType<typeof openWorkService> | undefined;
let machines: ReturnType<typeof openMachines> | undefined;
let projectId: ProjectId;
let threads: { readonly conversation: ThreadId; readonly tool: ThreadId };
const replay = replayScriptExecutor({ paceMs: 40 });
const pushes: DesktopWorkPush[] = [];
const contents: Contents = {
  mainFrame: { url: page },
  isDestroyed: () => false,
  send: (_channel, message) => {
    if ("work" in message && message.machine === "local") pushes.push(message.work);
  },
};

async function git(cwd: string, ...args: string[]) {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Kraka Fixture",
      GIT_AUTHOR_EMAIL: "fixture@kraka.invalid",
      GIT_COMMITTER_NAME: "Kraka Fixture",
      GIT_COMMITTER_EMAIL: "fixture@kraka.invalid",
    },
  });
  if ((await child.exited) !== 0)
    throw Error(`git ${args.join(" ")} failed: ${await new Response(child.stderr).text()}`);
}

async function listen() {
  if (!host) throw Error("No access host");
  const started = await listenBrowserDaemon(
    stateDir,
    { host: "127.0.0.1", port: 0 },
    { access: host, families: [replay.family] },
  );
  if (!started.instance) throw Error("The replay daemon has no writer");
  daemon = started;
  endpoint = `${started.ready.origin.replace(/^http:/, "ws:")}/ws`;
  return started;
}

async function shutdown() {
  endpoint = null;
  const was = daemon;
  daemon = null;
  await was?.shutdown();
}

async function until<T>(read: () => T | undefined | null | false, what: string, ms = 30_000) {
  const end = performance.now() + ms;
  for (;;) {
    const found = read();
    if (found) return found;
    if (performance.now() > end)
      throw Error(
        `Timed out waiting for ${what}. States: ${JSON.stringify(
          pushes.filter((push) => push.kind === "state").slice(-6),
        )}`,
      );
    await Bun.sleep(20);
  }
}

function patch(
  base: ThreadCache,
  changes: Extract<DesktopWorkPush, { kind: "cache.delta" }>["changes"],
) {
  const root: Record<string, unknown> = structuredClone(base) as unknown as Record<string, unknown>;
  for (const change of changes) {
    let node = root;
    for (const key of change.path.slice(0, -1)) {
      const child = node[key];
      if (typeof child !== "object" || child === null) node[key] = {};
      node = node[key] as Record<string, unknown>;
    }
    const last = change.path.at(-1) as string;
    if (change.op === "set") node[last] = change.value;
    else delete node[last];
  }
  return root as unknown as ThreadCache;
}

function mirror(): ThreadCache {
  let cache: ThreadCache | null = null;
  let revision = -1;
  for (const push of pushes) {
    if (push.kind === "cache.reset") {
      cache = push.cache as ThreadCache;
      revision = push.revision;
    } else if (push.kind === "cache.delta" && cache) {
      if (push.revision !== revision + 1) throw Error("Cache deltas arrived out of order");
      cache = patch(cache, push.changes);
      revision = push.revision;
    }
  }
  if (!cache) throw Error("No cache snapshot");
  return cache;
}

function lastState() {
  return [...pushes].reverse().find((push) => push.kind === "state");
}

function session(): SessionSnapshot["phase"] | undefined {
  const state = lastState();
  return state?.kind === "state" ? (state.session as SessionSnapshot).phase : undefined;
}

function lastScope(feed: string) {
  return [...pushes].reverse().find((push) => push.kind === "feed.scope" && push.feed === feed);
}

const gate = () => {
  const current = machines;
  if (!current) throw Error("No work service");
  return workGate<Contents["mainFrame"], Contents>({
    channel: "kraka:work-push",
    isPage: (url) => url === page,
    isWindow: (each) => each === contents,
    service: current,
    watch: () => undefined,
  });
};

let handle: ReturnType<typeof gate>;

async function ask(message: unknown, bytes?: Uint8Array): Promise<unknown> {
  const reply: DesktopWorkReply = await handle(
    { sender: contents, senderFrame: contents.mainFrame },
    { machine: "local", work: message },
    bytes,
  );
  if (reply.kind !== "done") throw Error(`Refused ${JSON.stringify(message)}: ${reply.failure}`);
  return reply.value;
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "kraka-desktop-work-"));
  stateDir = join(scratch, "state");
  await configureLocalOwner(stateDir, [
    "workspace.change",
    "thread.send",
    "thread.view",
    "settings.change",
  ]);
  host = await openAccessHost(stateDir, { present: async () => true, approve: async () => true });
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const owner = {
    deviceId: v.parse(DeviceIdSchema, "desktop-work-owner"),
    keyId: v.parse(DeviceKeyIdSchema, "desktop-work-owner-key"),
    publicKey: v.parse(
      P256PublicKeySchema,
      Buffer.from(await crypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url"),
    ),
  };
  if (
    (await host.trusted.confirm({ kind: "bootstrap", environment: host.identity, ...owner })) ===
    "denied"
  )
    throw Error("The fixture owner was refused");
  const started = await listen();
  if (!started.instance) throw Error("No writer");
  const client = await connectLocalOwner(stateDir, started.instance, () => undefined);
  try {
    const project = join(scratch, "project");
    await mkdir(project, { recursive: true });
    await writeFile(join(project, "README.md"), "# Desktop work fixture\n");
    await git(project, "init", "--quiet", "--initial-branch=main");
    await git(project, "add", ".");
    await git(project, "commit", "--quiet", "-m", "Seed");
    accepted(
      (await client.send("executor.configure", replay.configure())).receipt,
      "executorConfigured",
    );
    projectId = accepted(
      (await client.send("project.register", { realPath: await realpath(project) })).receipt,
      "projectRegistered",
    ).project.id;
    host.store.provisionProject(projectId);
    const start = async (scenario: string, text: string) => {
      const model = replay.models[scenario];
      if (!model) throw Error(`No replay script ${scenario}`);
      const begun = accepted(
        (
          await client.send("thread.start", {
            projectId,
            worktreeId: null,
            instanceId: v.parse(ExecutorInstanceIdSchema, replay.instanceId),
            model: { id: model, options: {} },
            content: { text, references: [], attachments: [] },
          })
        ).receipt,
        "threadStarted",
      );
      host?.store.ensureThread(begun.threadId, projectId);
      await finishedCapture(client, begun);
      return begun.threadId;
    };
    threads = {
      conversation: await start("conversation", "Save the flag color cobalt."),
      tool: await start("tool-turn", "Run the marker command and note it."),
    };
  } finally {
    client.close();
  }
  const invited = createPairingInvite(
    host.identity.id,
    v.parse(PairingInviteIdSchema, crypto.randomUUID()),
    { kind: "project", projectId },
    Date.now(),
  );
  if ((await host.store.create(invited)) !== "created") throw Error("Cannot invite");
  const devices = join(scratch, "device");
  const device = await openDeviceCredentials(join(devices, "device.sqlite"));
  try {
    const application = await beginApplication(
      device,
      started.ready.origin,
      host.identity,
      projectId,
      invited.inviteId,
      [...DEFAULT_DEVICE_PERMISSIONS],
    );
    try {
      const ownerDevice = host.store.device(owner.deviceId);
      if (!ownerDevice) throw Error("The fixture owner is unavailable");
      const receipt = host.store.command(ownerDevice, {
        method: "device.pairing.approve",
        commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
        payload: {
          requestId: application.pending.requestId,
          confirmationCode: application.pending.confirmationCode,
          permissions: application.pending.permissions,
        },
      });
      if (receipt.kind !== "accepted") throw Error(`Approval refused: ${receipt.kind}`);
      application.socket.send(await application.proof());
      application.finish(await application.socket.result());
    } finally {
      application.socket.close();
    }
  } finally {
    device.close();
  }
  await shutdown();
  storage = openLocalInputs(join(scratch, "work.sqlite"));
  service = openWorkService({
    site: {
      environments: () => registeredEnvironments(devices),
      key: (environmentId) => readDeviceKey(devices, environmentId),
      instance: async () =>
        endpoint === null || !host
          ? { kind: "absent" }
          : { kind: "running", instance: { environmentId: host.identity.id, endpoint } },
      state: storage.state,
      outbox: storage.outbox,
    },
  });
  const local = service;
  const state = storage.state;
  machines = openMachines({
    local: () => local,
    remote: () => {
      throw Error("No remote machines here");
    },
    state,
    pair: () => () => undefined,
  });
  handle = gate();
}, 120_000);

afterAll(async () => {
  await machines?.close();
  await service?.close();
  storage?.close();
  await shutdown();
  host?.close();
  if (scratch) await rm(scratch, { recursive: true, force: true });
}, 60_000);

test("the main-process link waits for a daemon that starts after it, then serves the list and two threads", async () => {
  await ask({ kind: "attach" });
  await until(() => {
    const state = lastState();
    return (
      state?.kind === "state" &&
      state.reconnecting &&
      (state.session as SessionSnapshot).phase === "failed"
    );
  }, "the link to report that it is waiting for the environment");
  await listen();
  await until(() => session() === "sendable", "a sendable session", 60_000);
  const state = lastState();
  expect(state).toMatchObject({ environment: { id: host?.identity.id }, local: true });
  const { feed: list } = v.parse(
    v.object({ feed: v.string() }),
    await ask({ kind: "list.open", projectId }),
  );
  const scope = await until(() => {
    const found = lastScope(list);
    return found?.kind === "feed.scope" && found.scope.phase === "current" ? found : null;
  }, "a current list");
  const reading = await until(() => {
    const read =
      scope.installed &&
      installedList(mirror(), { installed: scope.installed, status: scope.status });
    return read && read.threadIds.length >= 2 ? read : null;
  }, "the thread list in the mirrored cache");
  expect(reading.threadIds).toEqual(expect.arrayContaining([threads.conversation, threads.tool]));
  const opened = await Promise.all(
    [threads.conversation, threads.tool].map(async (threadId) =>
      v.parse(v.object({ feed: v.string() }), await ask({ kind: "thread.open", threadId })),
    ),
  );
  for (const { feed } of opened)
    await until(() => {
      const found = lastScope(feed);
      return found?.kind === "feed.scope" && found.scope.phase === "current";
    }, `thread feed ${feed}`);
  const receipt = await ask({ kind: "rpc", method: "project.list", payload: {} });
  expect(receipt).toMatchObject({ kind: "accepted", result: { kind: "projectList" } });
  expect(await ask({ kind: "thread.markRead", feed: opened[0]?.feed })).toMatchObject({
    kind: "accepted",
  });
}, 90_000);

test("an input sent through the main-process outbox streams live text and lands in the mirrored cache", async () => {
  const before = pushes.length;
  await ask({
    kind: "input.send",
    threadId: threads.conversation,
    content: { text: "Which flag color did we save?", references: [], attachments: [] },
  });
  const frames = await until(() => {
    const live = pushes
      .slice(before)
      .filter((push) => push.kind === "live" && push.frame.threadId === threads.conversation);
    return live.length >= 2 ? live : null;
  }, "live frames for the conversation thread");
  expect(frames.length).toBeGreaterThanOrEqual(2);
  await until(() => {
    const inputs = pushes.slice(before).filter((push) => push.kind === "feed.inputs");
    const last = inputs.at(-1);
    return (
      inputs.some((push) => push.kind === "feed.inputs" && push.pending.length > 0) &&
      last?.kind === "feed.inputs" &&
      last.pending.length === 0
    );
  }, "the outbox to drain");
  await until(
    () =>
      Object.values(mirror().rows).some(
        (saved) =>
          saved.row?.objectType === "message" &&
          saved.row.value.threadId === threads.conversation &&
          JSON.stringify(saved.row.value).includes("Which flag color did we save?"),
      ),
    "the sent message in the mirrored cache",
  );
}, 90_000);

test("the link reconnects to a restarted daemon on a new port and resubscribes its feeds", async () => {
  const feeds = [
    ...new Set(pushes.flatMap((push) => (push.kind === "feed.scope" ? [push.feed] : []))),
  ];
  await shutdown();
  await until(() => session() !== "sendable", "the link to notice the daemon stopped");
  const mark = pushes.length;
  await listen();
  await until(() => session() === "sendable", "a sendable session after restart", 60_000);
  for (const feed of feeds)
    await until(() => {
      const found = pushes
        .slice(mark)
        .reverse()
        .find((push) => push.kind === "feed.scope" && push.feed === feed);
      return found?.kind === "feed.scope" && found.scope.phase === "current";
    }, `feed ${feed} to be current again`);
  expect(await ask({ kind: "rpc", method: "project.list", payload: {} })).toMatchObject({
    kind: "accepted",
  });
}, 120_000);
