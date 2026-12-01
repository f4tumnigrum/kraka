import { afterAll, beforeAll, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import {
  DESKTOP_OPEN_LIMITS,
  DesktopOpenRequestSchema,
  EnvironmentIdSchema,
  ProjectIdSchema,
} from "@kraka/protocol";
import { desktopOpenEndpoint, submitDesktopOpen } from "@kraka/client-runtime/desktop-open";
import { openDirectory, physicalOpenTarget } from "@kraka/cli-client";
import { desktopOpenReceiver, listenDesktopOpen, type ProjectOpened } from "@kraka/desktop/testing";
import { openRelay, submitOpenBytes } from "../fixtures/desktop/open-relay";
import { removeFixtureState } from "../fixtures/shared/replay-process";
import { settled } from "../fixtures/shared/settled";

const environmentId = v.parse(EnvironmentIdSchema, "E"),
  projectB = v.parse(ProjectIdSchema, "project-b");
let root: string, A: string, B: string;
const endpoint = (name: string) =>
  desktopOpenEndpoint({ KRAKA_DESKTOP_RUNTIME_DIR: join(root, name) });
async function host(name: string) {
  const opened: ProjectOpened[] = [];
  const receiver = desktopOpenReceiver({
    projects: async () => [
      { id: v.parse(ProjectIdSchema, "project-a"), environmentId, root: { realPath: A } },
      { id: projectB, environmentId, root: { realPath: B } },
    ],
    accept: async (event) => void opened.push(event),
  });
  const at = endpoint(name);
  return { at, opened, listener: await listenDesktopOpen(at, receiver.handle) };
}
beforeAll(async () => {
  // A short root keeps the socket path inside the platform's address limit.
  root = realpathSync.native(await mkdtemp(join(tmpdir(), "kraka-open-")));
  A = join(root, "A");
  B = join(root, "B");
  await mkdir(A);
  await mkdir(join(B, "src"), { recursive: true });
  await writeFile(join(root, "file"), "");
}, 30000);
afterAll(async () => {
  await removeFixtureState(root);
}, 60000);

test("kraka open names one physical directory and never reads a network address as a path", async () => {
  expect(physicalOpenTarget(".", B)).toEqual({ kind: "directory", path: B });
  expect(physicalOpenTarget("B", root)).toEqual({ kind: "directory", path: B });
  expect(physicalOpenTarget(join("B", "..", "B", "src"), root)).toEqual({
    kind: "directory",
    path: join(B, "src"),
  });
  if (process.platform !== "win32") {
    await symlink(B, join(root, "link"));
    expect(physicalOpenTarget("link", root)).toEqual({ kind: "directory", path: B });
  }
  expect(physicalOpenTarget("file", root)).toEqual({ kind: "notDirectory" });
  expect(physicalOpenTarget("absent", root)).toEqual({ kind: "notDirectory" });
  for (const address of ["https://git.example.test/team/seed", "kraka://thread/E/T", "file:///B"])
    expect(physicalOpenTarget(address, root)).toEqual({ kind: "networkAddress" });
  // An invalid target is settled by the command itself, with its own request ID and no host.
  const refused = await openDirectory("https://git.example.test/team/seed", {
    cwd: root,
    endpoint: endpoint("nobody"),
  });
  expect(refused).toMatchObject({ kind: "invalidTarget", reason: "networkAddress" });
  expect(refused.requestId).toMatch(/^[0-9a-f-]{36}$/);
}, 30000);

test("a lost acknowledgement is unconfirmed, and the same bytes open the project once", async () => {
  const desktop = await host("host");
  const relay = await openRelay(endpoint("relay"), desktop.at);
  try {
    relay.dropNextAcknowledgement();
    const lost = await openDirectory("B", { cwd: root, endpoint: relay.endpoint });
    // The window accepted B, the reply never arrived, and the command did not try again.
    expect(lost.kind).toBe("unconfirmed");
    const exchange = await relay.exchanges.until((item) => item.kind === "dropped");
    expect(relay.exchanges.items).toHaveLength(1);
    const request = v.parse(DesktopOpenRequestSchema, JSON.parse(exchange.request.toString()));
    expect(request).toEqual({ kind: "desktop.open", requestId: lost.requestId, directory: B });
    expect(desktop.opened).toHaveLength(1);
    const replayed = await submitOpenBytes(desktop.at, exchange.request);
    expect(replayed).toEqual({
      kind: "opened",
      requestId: lost.requestId,
      environmentId,
      projectId: projectB,
    });
    expect(JSON.parse(exchange.reply.toString())).toEqual(replayed);
    expect(desktop.opened).toEqual([
      { requestId: lost.requestId, environmentId, projectId: projectB, root: B },
    ]);
    // The same ID with A's directory is refused. A's shared origin is never consulted.
    expect(await submitDesktopOpen({ ...request, directory: A }, { endpoint: desktop.at })).toEqual(
      {
        kind: "result",
        result: { kind: "refused", requestId: lost.requestId, reason: "requestIdConflict" },
      },
    );
    // A later invocation is a new request and passes through the relay unchanged.
    const again = await openDirectory(".", { cwd: join(B, "src"), endpoint: relay.endpoint });
    expect(again).toMatchObject({ kind: "opened", environmentId, projectId: projectB });
    expect(again.requestId).not.toBe(lost.requestId);
    expect(desktop.opened.map((event) => event.requestId)).toEqual([
      lost.requestId,
      again.requestId,
    ]);
  } finally {
    await relay.close();
    await desktop.listener.close();
  }
}, 30000);

test("the endpoint belongs to one host, bounds a request and reports a missing host", async () => {
  expect(await openDirectory("B", { cwd: root, endpoint: endpoint("absent") })).toMatchObject({
    kind: "hostUnavailable",
  });
  const desktop = await host("bounded");
  try {
    // A second host of the same profile may not join or replace a live endpoint.
    expect(await settled(listenDesktopOpen(desktop.at, async () => ({}) as never))).toThrow();
    // 64 KiB without a terminator is refused before any JSON is read.
    const socket = connect(desktop.at.path);
    await once(socket, "connect");
    const reply = new Promise<string>((resolve) => {
      let text = "";
      socket.on("data", (chunk) => {
        text += chunk.toString();
      });
      socket.once("close", () => resolve(text));
    });
    socket.write(Buffer.alloc(DESKTOP_OPEN_LIMITS.maxMessageBytes + 1, 0x20));
    expect(JSON.parse(await reply)).toEqual({
      kind: "refused",
      requestId: null,
      reason: "invalidRequest",
    });
    expect(desktop.opened).toEqual([]);
    expect(await openDirectory("B", { cwd: root, endpoint: desktop.at })).toMatchObject({
      kind: "opened",
      projectId: projectB,
    });
  } finally {
    await desktop.listener.close();
  }
  // After the host is gone the command reports that, and never starts one.
  expect(await openDirectory("B", { cwd: root, endpoint: desktop.at })).toMatchObject({
    kind: "hostUnavailable",
  });
}, 30000);

test("the kraka open command exits 0 only for a confirmed open and names its request", async () => {
  const desktop = await host("cli");
  const relay = await openRelay(endpoint("cli-relay"), desktop.at);
  const run = async (runtime: string, args: string[], cwd: string) => {
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "../../packages/daemon/src/index.ts"),
        "open",
        ...args,
      ],
      {
        cwd,
        env: { ...process.env, KRAKA_DESKTOP_RUNTIME_DIR: join(root, runtime) },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { record: JSON.parse(stdout.trim() || "null"), stderr, exitCode };
  };
  try {
    relay.dropNextAcknowledgement();
    const lost = await run("cli-relay", ["B"], root);
    expect(lost.record).toMatchObject({ kind: "unconfirmed" });
    expect(lost.exitCode).toBe(1);
    expect(lost.stderr).toContain(`unconfirmed (request ${lost.record.requestId})`);
    const ok = await run("cli", ["."], B);
    expect(ok).toMatchObject({
      exitCode: 0,
      record: { kind: "opened", environmentId, projectId: projectB },
    });
    const missing = await run("cli-absent", ["B"], root);
    expect(missing.record).toMatchObject({ kind: "hostUnavailable" });
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain(`hostUnavailable (request ${missing.record.requestId})`);
    const invalid = await run("cli", ["file"], root);
    expect(invalid.record).toMatchObject({ kind: "invalidTarget", reason: "notDirectory" });
    expect(invalid.exitCode).toBe(1);
    const unregistered = await run("cli", ["."], root);
    expect(unregistered.record).toMatchObject({ kind: "refused", reason: "unregistered" });
    expect(unregistered.exitCode).toBe(1);
    expect((await run("cli", [], root)).exitCode).toBe(1);
    expect((await run("cli", ["A", "B"], root)).exitCode).toBe(1);
    // Two confirmed deliveries reached a window: the lost one and the confirmed one.
    expect(desktop.opened.map((event) => event.projectId)).toEqual([projectB, projectB]);
  } finally {
    await relay.close();
    await desktop.listener.close();
  }
}, 60000);
