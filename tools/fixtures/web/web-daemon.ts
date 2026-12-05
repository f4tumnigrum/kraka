import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import * as v from "valibot";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import {
  listenBrowserDaemon,
  locateTailscale,
  openAccessHost,
  replayScriptExecutor,
} from "@kraka/daemon/testing";
import { createPairingInvite, runWorktreeWorker, worktreeWorkerCommand } from "@kraka/environment";
import {
  CommandIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  P256PublicKeySchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
  ExecutorInstanceIdSchema,
  PAIRING_LIMITS,
  ProjectIdSchema,
  ThreadIdSchema,
  type ThreadId,
  type PairingPending,
  type ProjectId,
} from "@kraka/protocol";
import { configureLocalOwner } from "../common/local-owner";
import { connectLocalOwner, finishedCapture } from "../common/local-owner-client";
import { accepted } from "../common/writer-fixture";
import { fixture, sampleRequest } from "../replay/replay-launch";
import { repositoryRoot } from "../shared/repository";
import { buildInterface } from "./web-build";

const control = v.variant("op", [
  v.object({
    op: v.literal("invite"),
    scope: v.optional(v.picklist(["project", "environment"])),
    expired: v.optional(v.boolean()),
  }),
  v.object({ op: v.literal("reject"), requestId: v.optional(PairingRequestIdSchema) }),
  v.object({ op: v.literal("clock"), offsetMs: v.number() }),
  v.object({ op: v.literal("deviceKey"), deviceId: DeviceIdSchema }),
  v.object({ op: v.literal("pending") }),
  v.object({ op: v.literal("approve"), requestId: v.optional(PairingRequestIdSchema) }),
  v.object({ op: v.literal("release") }),
  v.object({ op: v.literal("folders") }),
  v.object({ op: v.literal("fullAccess"), on: v.boolean() }),
  v.object({ op: v.literal("stub"), action: v.picklist(["add", "signIn", "reset"]) }),
  v.object({ op: v.literal("rounds"), threadId: ThreadIdSchema }),
  v.object({ op: v.literal("stop") }),
]);
const seeded = v.object({
  projectId: ProjectIdSchema,
  threadId: ThreadIdSchema,
  threads: v.record(v.string(), ThreadIdSchema),
});
const scenarios = [
  {
    name: "tool-turn",
    script: "tool-turn",
    text: "Run the marker command and note it.",
    settle: true,
  },
  {
    name: "conversation",
    script: "conversation",
    text: "Save the flag color cobalt.",
    settle: true,
  },
  { name: "long-turn", script: "long-turn", text: "Describe three shades of blue.", settle: false },
  {
    name: "queued-input",
    script: "queued-input",
    text: "Choose a label for the jar.",
    settle: false,
  },
  {
    name: "approval-turn",
    script: "approval-turn",
    text: "Run the marker command after approval.",
    settle: false,
  },
  {
    name: "question-task",
    script: "question-task",
    text: "Ask me which label color to use.",
    settle: false,
  },
  { name: "conversation@zh", script: "conversation", text: "保存旗帜颜色 cobalt。", settle: true },
  { name: "long-turn@zh", script: "long-turn", text: "描述三种蓝色。", settle: false },
  { name: "queued-input@zh", script: "queued-input", text: "给罐子选个标签。", settle: false },
  {
    name: "approval-turn@zh",
    script: "approval-turn",
    text: "批准后运行标记命令。",
    settle: false,
  },
  {
    name: "question-task@zh",
    script: "question-task",
    text: "问我用哪种标签颜色。",
    settle: false,
  },
  { name: "revert", script: "conversation", text: "Remember the color teal.", settle: true },
  { name: "compact", script: "conversation", text: "Note the color plum.", settle: true },
  { name: "clear", script: "conversation", text: "Note the color sand.", settle: true },
  { name: "returned", script: "conversation", text: "Note the color mint.", settle: true },
  { name: "mode", script: "conversation", text: "Save the flag color cobalt.", settle: true },
  { name: "mode@zh", script: "conversation", text: "保存旗帜颜色 cobalt。", settle: true },
] as const;

if (process.argv[2] === worktreeWorkerCommand) {
  await runWorktreeWorker(process.argv[3]);
  process.exit(0);
}
const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    "state-dir": { type: "string" },
    interface: { type: "string" },
    port: { type: "string" },
    pace: { type: "string" },
    scratch: { type: "string" },
    "tailscale-path": { type: "string" },
    "tls-cert": { type: "string" },
    "tls-key": { type: "string" },
    "public-origin": { type: "string" },
    "linked-origin": { type: "string", multiple: true },
    "machine-label": { type: "string" },
  },
});
if (values.pace !== undefined && !/^\d+$/.test(values.pace)) throw Error("Expected --pace MS");
if (values.port !== undefined && !/^\d+$/.test(values.port)) throw Error("Expected --port N");
const channel = process.send ? "ipc" : "stdio";
const emit = (message: unknown) => {
  if (process.send) process.send(message);
  else process.stdout.write(`${JSON.stringify(message)}\n`);
};

const scratch = values.scratch ?? (await mkdtemp(join(tmpdir(), "kraka-web-daemon-")));
await mkdir(scratch, { recursive: true, mode: 0o700 });
const slowSource = "slow.git";
const slowHook = join(scratch, "slow-upload.sh");
await writeFile(
  slowHook,
  [
    "#!/bin/sh",
    `case "$PWD" in *${slowSource}*) i=0; while [ $i -lt 300 ]; do sleep 0.2; i=$((i+1)); done ;; esac`,
    'exec "$@"',
    "",
  ].join("\n"),
);
await chmod(slowHook, 0o755);
const gitGlobal = join(scratch, "gitconfig");
await writeFile(
  gitGlobal,
  [
    "[include]",
    `\tpath = ${process.env.GIT_CONFIG_GLOBAL ?? join(homedir(), ".gitconfig")}`,
    `\tpath = ${join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "git", "config")}`,
    "[uploadpack]",
    `\tpackObjectsHook = ${slowHook}`,
    "",
  ].join("\n"),
);
process.env.GIT_CONFIG_GLOBAL = gitGlobal;
const stateDir = values["state-dir"] ?? join(scratch, "state");
const site = values.interface ?? join(scratch, "web");
const seedFile = join(stateDir, "web-fixture.json");
const restarted = existsSync(seedFile);
if (!values.interface) await buildInterface(site);
await configureLocalOwner(stateDir, [
  "workspace.change",
  "thread.send",
  "thread.view",
  "settings.change",
]);
let clockOffset = 0;
const host = await openAccessHost(
  stateDir,
  {
    present: async () => true,
    approve: async () => true,
  },
  () => Date.now() + clockOffset,
);
const ownerKeys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
  "sign",
  "verify",
]);
const owner = {
  deviceId: v.parse(DeviceIdSchema, "web-fixture-owner"),
  keyId: v.parse(DeviceKeyIdSchema, "web-fixture-owner-key"),
  publicKey: v.parse(
    P256PublicKeySchema,
    Buffer.from(await crypto.subtle.exportKey("raw", ownerKeys.publicKey)).toString("base64url"),
  ),
};
if (
  !restarted &&
  (await host.trusted.confirm({ kind: "bootstrap", environment: host.identity, ...owner })) ===
    "denied"
)
  throw Error("The fixture owner was refused");
const contextScript = join(scratch, "context-turn.jsonl");
await writeFile(
  contextScript,
  [
    {
      kind: "header",
      family: "replay",
      protocol: "Kraka replay script v1",
      sourceRevision: "bb5b9c6",
      scenario: "context-turn",
      description:
        "Answer two inputs, the first filling most of the window and the second nearly all of it.",
      model: { id: "replay-context", displayName: "Replay: context", contextWindowTokens: 200000 },
      derivedFrom: ["fixtures/executors/codex/resume.jsonl"],
    },
    { kind: "turn", seq: 1, prompt: "Note the color umber." },
    { kind: "text", seq: 2, id: "context-noted", deltas: ["Noted the color ", "umber."] },
    { kind: "context", seq: 3, usedTokens: 150000, windowTokens: 200000 },
    { kind: "turn", seq: 4, prompt: "Note the color ochre." },
    { kind: "text", seq: 5, id: "context-full", deltas: ["Noted the color ", "ochre."] },
    { kind: "context", seq: 6, usedTokens: 186000, windowTokens: 200000 },
  ]
    .map((line) => JSON.stringify(line))
    .join("\n"),
);
const lostScript = join(scratch, "lost-turn.jsonl");
await writeFile(
  lostScript,
  [
    {
      kind: "header",
      family: "replay",
      protocol: "Kraka replay script v1",
      sourceRevision: "bb5b9c6",
      scenario: "lost-turn",
      description: "Lose the first delivery of each input, so the round's delivery is uncertain.",
      model: { id: "replay-lost", displayName: "Replay: lost delivery" },
      derivedFrom: ["fixtures/executors/codex/resume.jsonl"],
    },
    { kind: "turn", seq: 1, prompt: "Note the color slate.", lost: true },
    { kind: "text", seq: 2, id: "lost-slate", deltas: ["Noted the color ", "slate."] },
    { kind: "turn", seq: 3, prompt: "Note the color moss.", lost: true },
    { kind: "text", seq: 4, id: "lost-moss", deltas: ["Noted the color ", "moss."] },
  ]
    .map((line) => JSON.stringify(line))
    .join("\n"),
);
const realScratch = await realpath(scratch);
const recentFolders = ["harbor", "lantern"].map((name) => join(realScratch, "recent", name));
for (const folder of recentFolders) await mkdir(folder, { recursive: true });
await mkdir(join(recentFolders[1] ?? scratch, ".git"), { recursive: true });
const scriptDirectory = join(repositoryRoot, "fixtures", "replay-scripts");
const scripts = replayScriptExecutor({
  paceMs: Number(values.pace ?? "0"),
  scripts: [
    ...readdirSync(scriptDirectory)
      .filter((file) => file.endsWith(".jsonl"))
      .map((file) => file.slice(0, -".jsonl".length))
      .sort(),
    contextScript,
    lostScript,
  ],
  stub: {
    directory: join(scratch, "stub"),
    history: recentFolders.map((cwd, index) => ({
      cwd,
      lastUsedAt: Date.now() - (index + 1) * 60_000,
    })),
  },
});
const stub = scripts.stub;
if (!stub) throw Error("The fixture has no stub executor");
const tailscalePath = values["tailscale-path"];
const recording = parseReplayRecording(await Bun.file(join(repositoryRoot, fixture)).text());
const machineLabel = values["machine-label"];
if (machineLabel !== undefined) host.port.machineLabel = () => machineLabel;
const tls =
  values["tls-cert"] === undefined || values["tls-key"] === undefined
    ? {}
    : {
        certificate: values["tls-cert"],
        privateKey: values["tls-key"],
        ...(values["public-origin"] === undefined ? {} : { publicOrigin: values["public-origin"] }),
      };
const daemon = await listenBrowserDaemon(
  stateDir,
  {
    host: "127.0.0.1",
    port: Number(values.port ?? "0"),
    interfaceDirectory: site,
    ...tls,
    ...(values["linked-origin"] === undefined ? {} : { linkedOrigins: values["linked-origin"] }),
  },
  {
    access: host,
    families: [scripts.family],
    recentFoldersTemporary: [],
    ...(tailscalePath === undefined
      ? {}
      : { locateTailscale: () => locateTailscale(process.platform, tailscalePath) }),
    replay: {
      adapter: createReplayAdapter(recording),
      expectedText: recording.expectedText,
      modelId: recording.modelId,
    },
  },
);
if (!daemon.instance) throw Error("The browser daemon has no writer");
const instance = daemon.instance;
const ignore = () => undefined;
const client = await connectLocalOwner(stateDir, instance, ignore);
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

async function seed() {
  const projectDirectory = join(stateDir, "project");
  await mkdir(join(projectDirectory, "src"), { recursive: true });
  await writeFile(join(projectDirectory, "README.md"), "# Fixture project\n");
  await writeFile(join(projectDirectory, "src", "amber.ts"), 'export const marker = "amber";\n');
  await git(projectDirectory, "init", "--quiet", "--initial-branch=main");
  await git(projectDirectory, "add", ".");
  await git(projectDirectory, "commit", "--quiet", "-m", "Seed the fixture project");
  await writeFile(join(projectDirectory, "notes.txt"), "uncommitted\n");
  accepted(
    (await client.send("executor.configure", scripts.configure())).receipt,
    "executorConfigured",
  );
  const project = accepted(
    (await client.send("project.register", { realPath: await realpath(projectDirectory) })).receipt,
    "projectRegistered",
  ).project;
  host.store.provisionProject(project.id);
  const started = accepted(
    (
      await client.send("thread.start", {
        projectId: project.id,
        worktreeId: null,
        content: sampleRequest.input,
      })
    ).receipt,
    "threadStarted",
  );
  host.store.ensureThread(started.threadId, project.id);
  await finishedCapture(client, started);
  const threads: Record<string, ThreadId> = {};
  for (const scenario of scenarios) {
    const model = scripts.models[scenario.script];
    if (model === undefined) throw Error(`No replay script ${scenario.name}`);
    const sender = scenario.settle ? client : await connectLocalOwner(stateDir, instance, ignore);
    const begun = accepted(
      (
        await sender.send("thread.start", {
          projectId: project.id,
          worktreeId: null,
          instanceId: v.parse(ExecutorInstanceIdSchema, scripts.instanceId),
          model: { id: model, options: {} },
          content: { text: scenario.text, references: [], attachments: [] },
        })
      ).receipt,
      "threadStarted",
    );
    host.store.ensureThread(begun.threadId, project.id);
    if (scenario.settle) await finishedCapture(client, begun);
    else sender.close();
    threads[scenario.name] = begun.threadId;
  }
  const held = { projectId: project.id, threadId: started.threadId, threads };
  await writeFile(seedFile, JSON.stringify(held));
  return held;
}

const held = restarted
  ? v.parse(seeded, JSON.parse(await readFile(seedFile, "utf8")))
  : await seed();
const projectId: ProjectId = held.projectId;

const applications = new Map<string, PairingPending>();
host.port.pairingPending = (pending) => {
  applications.set(pending.requestId, pending);
  emit({ event: "pairingPending", pending });
};
function ownerDevice() {
  const device = host.store.device(owner.deviceId);
  if (!device) throw Error("The fixture owner is unavailable");
  return device;
}
function inviteUrl(inviteId: string, project: ProjectId | null) {
  const url = new URL("/", daemon.ready.origin);
  url.hash = new URLSearchParams({
    environmentId: host.identity.id,
    publicKey: host.identity.publicKey,
    keyVersion: String(host.identity.keyVersion),
    ...(project === null ? {} : { projectId: project }),
    inviteId,
  }).toString();
  return url.href;
}
async function invite(scope: "project" | "environment" = "project", expired = false) {
  if (scope === "environment" && !expired) {
    const receipt = host.store.command(ownerDevice(), {
      method: "device.invite",
      commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
      payload: {},
    });
    if (receipt.kind !== "accepted" || receipt.result.kind !== "deviceInvited")
      throw Error(`The environment invite was refused: ${JSON.stringify(receipt)}`);
    const inviteId = receipt.result.invitation.inviteId;
    return { inviteId, url: inviteUrl(inviteId, null) };
  }
  const created = createPairingInvite(
    host.identity.id,
    v.parse(PairingInviteIdSchema, crypto.randomUUID()),
    scope === "environment"
      ? { kind: "environment", environmentId: host.identity.id }
      : { kind: "project", projectId },
    expired ? Date.now() - PAIRING_LIMITS.inviteMs - 1_000 : Date.now(),
  );
  if ((await host.store.create(created)) !== "created") throw Error("Cannot create an invite");
  return {
    inviteId: created.inviteId,
    url: inviteUrl(created.inviteId, scope === "environment" ? null : projectId),
  };
}
function reject(requestId: string | undefined) {
  const pending = requestId ? applications.get(requestId) : [...applications.values()].at(-1);
  if (!pending) throw Error("No pairing application is waiting");
  const receipt = host.store.command(ownerDevice(), {
    method: "device.pairing.reject",
    commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
    payload: { requestId: pending.requestId },
  });
  if (receipt.kind !== "accepted") throw Error(`Pairing rejection refused: ${receipt.kind}`);
  applications.delete(pending.requestId);
  return { requestId: pending.requestId, deviceId: pending.deviceId };
}
function deviceKey(deviceId: string) {
  const device = host.store.device(v.parse(DeviceIdSchema, deviceId));
  if (!device) throw Error(`No device ${deviceId}`);
  return { keyId: device.deviceKey.id, state: device.deviceKey.state };
}
function approve(requestId: string | undefined) {
  const pending = requestId ? applications.get(requestId) : [...applications.values()].at(-1);
  if (!pending) throw Error("No pairing application is waiting");
  const receipt = host.store.command(ownerDevice(), {
    method: "device.pairing.approve",
    commandId: v.parse(CommandIdSchema, crypto.randomUUID()),
    payload: {
      requestId: pending.requestId,
      confirmationCode: pending.confirmationCode,
      permissions: pending.permissions,
    },
  });
  if (receipt.kind !== "accepted") throw Error(`Pairing approval refused: ${receipt.kind}`);
  applications.delete(pending.requestId);
  return { requestId: pending.requestId, deviceId: pending.deviceId };
}
let folderTree: Promise<{
  readonly root: string;
  readonly bare: string;
  readonly slow: string;
  readonly registered: string;
}> | null = null;
function folders() {
  folderTree ??= (async () => {
    const root = await realpath(await mkdtemp(join(scratch, "host-")));
    await mkdir(join(root, "code", "existing-app", "src"), { recursive: true });
    await mkdir(join(root, "code", "existing-archive"), { recursive: true });
    const registered = join(root, "code", "registered");
    await mkdir(registered, { recursive: true });
    accepted(
      (await client.send("project.register", { realPath: registered })).receipt,
      "projectRegistered",
    );
    const seedWork = join(root, "seed-work");
    await mkdir(seedWork, { recursive: true });
    await writeFile(join(seedWork, "README.md"), "# Cloned fixture\n");
    await git(seedWork, "init", "--quiet", "--initial-branch=main");
    await git(seedWork, "add", ".");
    await git(seedWork, "commit", "--quiet", "-m", "Seed the clone source");
    const bare = join(root, "remote", "source.git");
    await mkdir(join(root, "remote"), { recursive: true });
    await git(root, "clone", "--quiet", "--bare", seedWork, bare);
    const slow = join(root, "remote", slowSource);
    await git(root, "clone", "--quiet", "--bare", seedWork, slow);
    return { root, bare, slow, registered };
  })();
  return folderTree;
}
async function fullAccess(on: boolean) {
  const target = { kind: "environment" as const, environmentId: host.identity.id };
  const read = accepted(
    (
      await client.send("settings.read", {
        field: "pairedDevicesFullAccess",
        target,
        checkout: null,
      })
    ).receipt,
    "settingRead",
  );
  accepted(
    (
      await client.send("settings.write", {
        field: "pairedDevicesFullAccess",
        target,
        checkout: null,
        baseVersion: read.readback.fieldVersion,
        change: { kind: "set", value: on },
      })
    ).receipt,
    "settingSaved",
  );
  return on;
}
let stubVersion: string | null = null;
async function stubExecutor(action: "add" | "signIn" | "reset") {
  if (action === "signIn") {
    stub?.signIn();
    return true;
  }
  stub?.signOut();
  if (action === "add" && stubVersion !== null) return stubVersion;
  const configured = accepted(
    (await client.send("executor.configure", stub?.configure(stubVersion) ?? {})).receipt,
    "executorConfigured",
  );
  stubVersion = configured.version;
  return stubVersion;
}
let stopping: Promise<boolean> | null = null;
function stop() {
  stopping ??= (async () => {
    client.close();
    try {
      await daemon.shutdown();
    } finally {
      host.close();
      await rm(scratch, { recursive: true, force: true });
    }
    return true;
  })();
  return stopping;
}
async function act(raw: unknown) {
  const message = v.parse(control, raw);
  switch (message.op) {
    case "invite":
      return invite(message.scope, message.expired);
    case "reject":
      return reject(message.requestId);
    case "clock":
      clockOffset = message.offsetMs;
      return clockOffset;
    case "deviceKey":
      return deviceKey(message.deviceId);
    case "pending":
      return [...applications.values()];
    case "approve":
      return approve(message.requestId);
    case "release":
      return scripts.release();
    case "folders":
      return folders();
    case "fullAccess":
      return fullAccess(message.on);
    case "stub":
      return stubExecutor(message.action);
    case "rounds":
      return (await client.subscribedRounds(message.threadId)).map((round) => ({
        id: round.id,
        phase: round.attempt.phase,
      }));
    case "stop":
      return stop();
  }
}
async function answer(raw: unknown, id: unknown) {
  try {
    emit({ response: id, value: await act(raw) });
  } catch (e) {
    emit({ response: id, error: String(e) });
  }
}
process.once("SIGTERM", () => void stop().then(() => process.exit(0)));
process.once("SIGINT", () => void stop().then(() => process.exit(0)));
if (channel === "ipc") {
  process.on("message", async (raw: unknown) => {
    const envelope = v.parse(v.object({ id: v.string(), op: v.string() }), raw);
    await answer(raw, envelope.id);
    if (envelope.op === "stop") process.disconnect?.();
  });
} else {
  const lines = createInterface({ input: process.stdin });
  lines.on("line", async (line) => {
    const text = line.trim();
    if (!text) return;
    const [op, requestId] = text.split(/\s+/);
    const raw = text.startsWith("{") ? JSON.parse(text) : requestId ? { op, requestId } : { op };
    await answer(raw, raw.id ?? op);
    if (raw.op === "stop") lines.close();
  });
}
const first = await invite();
emit({
  event: "ready",
  origin: daemon.ready.origin,
  pairingUrl: first.url,
  inviteId: first.inviteId,
  projectId,
  threadId: held.threadId,
  threads: held.threads,
  stateDir,
  restarted,
  instanceId: scripts.instanceId,
  models: scripts.models,
  stubInstanceId: stub.instanceId,
  recentFolders,
  tailscale: tailscalePath === undefined ? null : locateTailscale(process.platform, tailscalePath),
});
