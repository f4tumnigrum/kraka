import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import * as v from "valibot";
import { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import { listenBrowserDaemon, openAccessHost } from "@kraka/daemon/testing";
import { createPairingInvite } from "@kraka/environment";
import {
  CommandIdSchema,
  DeviceIdSchema,
  DeviceKeyIdSchema,
  P256PublicKeySchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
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
  v.object({ op: v.literal("invite") }),
  v.object({ op: v.literal("pending") }),
  v.object({ op: v.literal("approve"), requestId: v.optional(PairingRequestIdSchema) }),
  v.object({ op: v.literal("stop") }),
]);

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    "state-dir": { type: "string" },
    interface: { type: "string" },
    port: { type: "string" },
  },
});
if (values.port !== undefined && !/^\d+$/.test(values.port)) throw Error("Expected --port N");
const channel = process.send ? "ipc" : "stdio";
const emit = (message: unknown) => {
  if (process.send) process.send(message);
  else process.stdout.write(`${JSON.stringify(message)}\n`);
};

const scratch = await mkdtemp(join(tmpdir(), "kraka-web-daemon-"));
const stateDir = values["state-dir"] ?? join(scratch, "state");
const site = values.interface ?? join(scratch, "web");
if (!values.interface) await buildInterface(site);
await configureLocalOwner(stateDir);
const host = await openAccessHost(stateDir, {
  present: async () => true,
  approve: async () => true,
});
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
  (await host.trusted.confirm({ kind: "bootstrap", environment: host.identity, ...owner })) ===
  "denied"
)
  throw Error("The fixture owner was refused");
const recording = parseReplayRecording(await Bun.file(join(repositoryRoot, fixture)).text());
const daemon = await listenBrowserDaemon(
  stateDir,
  {
    host: "127.0.0.1",
    port: Number(values.port ?? "0"),
    interfaceDirectory: site,
  },
  {
    access: host,
    replay: {
      adapter: createReplayAdapter(recording),
      expectedText: recording.expectedText,
      modelId: recording.modelId,
    },
  },
);
if (!daemon.instance) throw Error("The browser daemon has no writer");
const client = await connectLocalOwner(stateDir, daemon.instance);
const projectDirectory = join(stateDir, "project");
await mkdir(projectDirectory, { recursive: true });
const project = accepted(
  (await client.send("project.register", { realPath: await realpath(projectDirectory) })).receipt,
  "projectRegistered",
).project;
const projectId: ProjectId = project.id;
host.store.provisionProject(projectId);
const started = accepted(
  (
    await client.send("thread.start", {
      projectId,
      worktreeId: null,
      content: sampleRequest.input,
    })
  ).receipt,
  "threadStarted",
);
host.store.ensureThread(started.threadId, projectId);
await finishedCapture(client, started);

const applications = new Map<string, PairingPending>();
host.port.pairingPending = (pending) => {
  applications.set(pending.requestId, pending);
  emit({ event: "pairingPending", pending });
};
async function invite() {
  const created = createPairingInvite(
    host.identity.id,
    v.parse(PairingInviteIdSchema, crypto.randomUUID()),
    { kind: "project", projectId },
    Date.now(),
  );
  if ((await host.store.create(created)) !== "created") throw Error("Cannot create an invite");
  const url = new URL("/", daemon.ready.origin);
  url.hash = new URLSearchParams({
    environmentId: host.identity.id,
    publicKey: host.identity.publicKey,
    keyVersion: String(host.identity.keyVersion),
    projectId,
    inviteId: created.inviteId,
  }).toString();
  return { inviteId: created.inviteId, url: url.href };
}
function approve(requestId: string | undefined) {
  const pending = requestId ? applications.get(requestId) : [...applications.values()].at(-1);
  if (!pending) throw Error("No pairing application is waiting");
  const device = host.store.device(owner.deviceId);
  if (!device) throw Error("The fixture owner is unavailable");
  const receipt = host.store.command(device, {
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
      return invite();
    case "pending":
      return [...applications.values()];
    case "approve":
      return approve(message.requestId);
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
  threadId: started.threadId,
  stateDir,
});
