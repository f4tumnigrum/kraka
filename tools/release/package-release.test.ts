import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { DeviceRouteDirectory, openDeviceCredentials, verifiedIdentity } from "@kraka/cli-client";
import { openAccessHost, parseInstalledCommand } from "@kraka/daemon/testing";
import { DEFAULT_DEVICE_PERMISSIONS, ProjectIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import { hostRelease } from "../fixtures/common/installed";
import { removeFixtureState } from "../fixtures/shared/replay-process";
import { settled } from "../fixtures/shared/settled";
import { buildArtifact, hostTarget, inspectArchive, installArtifact } from "./package-release";
import { packRelease, releaseContents, releaseExecutable } from "./release-archive";
import { collectInterface } from "./release-interface";

let dir: string, site: string, artifact: Awaited<ReturnType<typeof hostRelease>>;
const longName = `${"a".repeat(60)}/${"b".repeat(60)}.woff2`;
async function fakeInterface(root: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}
function tarHeaders(compressed: Buffer) {
  const tar = gunzipSync(compressed);
  const headers: { path: string; mode: number; mtime: number; owner: string }[] = [];
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const text = (start: number, end: number) =>
      header.toString("latin1", start, end).replace(/\0+$/, "");
    const prefix = text(345, 500);
    headers.push({
      path: prefix ? `${prefix}/${text(0, 100)}` : text(0, 100),
      mode: Number.parseInt(text(100, 108), 8),
      mtime: Number.parseInt(text(136, 148), 8),
      owner: [text(108, 116), text(116, 124), text(265, 297), text(297, 329)].join(":"),
    });
    offset += 512 + Math.ceil(Number.parseInt(text(124, 136), 8) / 512) * 512;
  }
  return headers;
}
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-package-"));
  site = await fakeInterface(join(dir, "fake-web"), {
    "index.html": '<!doctype html><title>Kraka</title><div id="root"></div>',
    "chunk-a1b2c3d4.js": "export {};",
    [`fonts/${longName}`]: "font",
  });
  artifact = await hostRelease(dir, site);
}, 120000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60000);
test("a platform archive contains the executable and the interface beside it", async () => {
  expect(artifact.target).toEqual(hostTarget());
  expect(artifact.interfaceFiles.map((file) => file.path)).toContain("index.html");
  expect(await inspectArchive(artifact)).toEqual({
    archiveBytes: artifact.archiveBytes,
    executableBytes: artifact.executableBytes,
    interfaceFiles: artifact.interfaceFiles.length,
    interfaceBytes: artifact.interfaceFiles.reduce((total, file) => total + file.bytes, 0),
  });
  const headers = tarHeaders(await readFile(artifact.archive));
  expect(headers.map((entry) => entry.path)).toEqual([
    artifact.executableName,
    ...artifact.interfaceFiles.map((file) => `web/${file.path}`),
  ]);
  for (const entry of headers) {
    expect(entry.mode).toBe(entry.path === artifact.executableName ? 0o755 : 0o644);
    expect(entry.mtime).toBe(0);
  }
  const prefix = join(dir, "install without tar");
  const child = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, "package-release.ts"),
      "--install",
      artifact.archive,
      "--prefix",
      prefix,
    ],
    {
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"),
        ),
        PATH: dir,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [exit, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (exit !== 0) throw Error("In-process installation failed: " + err);
  const bin = out.trim();
  const st = await stat(bin);
  expect(st.size).toBe(artifact.executableBytes);
  if (process.platform !== "win32") expect(st.mode & 0o111).toBe(0o111);
  for (const file of artifact.interfaceFiles) {
    const installed = await readFile(join(dirname(bin), "web", ...file.path.split("/")));
    expect(Bun.SHA256.hash(installed, "hex")).toBe(file.sha256);
  }
}, 30000);
test("a release with another regular file is rejected", async () => {
  const archive = packRelease([
    { path: "kraka", data: Buffer.from("program"), mode: 0o755 },
    { path: "README", data: Buffer.from("notes"), mode: 0o644 },
  ]);
  expect(() => releaseExecutable(archive, "kraka", 7)).toThrow("Unexpected release entry README");
  const foreign = await new Bun.Archive({ kraka: "program" }, { compress: "gzip" }).bytes();
  expect(() => releaseExecutable(Buffer.from(foreign), "kraka", 7)).toThrow("Unexpected mode");
}, 30000);
test("the release archive is sorted, timestamp free and independent of input order", async () => {
  const files = (await collectInterface(site)).map((file) => ({
    path: `web/${file.path}`,
    data: file.data,
    mode: 0o644 as const,
  }));
  const program = { path: "kraka", data: Buffer.from("program"), mode: 0o755 as const };
  const archive = packRelease([program, ...files]);
  expect(packRelease([...[...files].reverse(), program]).equals(archive)).toBe(true);
  expect(tarHeaders(archive)).toEqual(
    ["kraka", "web/chunk-a1b2c3d4.js", `web/fonts/${longName}`, "web/index.html"].map((path) => ({
      path,
      mode: path === "kraka" ? 0o755 : 0o644,
      mtime: 0,
      owner: "0000000:0000000::",
    })),
  );
  const layout = {
    executableName: "kraka",
    executableBytes: 7,
    interfaceFiles: files.map((file) => ({ path: file.path.slice(4), bytes: file.data.length })),
  };
  const contents = releaseContents(archive, layout);
  expect(contents.executable.toString()).toBe("program");
  expect(contents.interfaceFiles.get(`fonts/${longName}`)?.toString()).toBe("font");
  expect(() =>
    releaseContents(archive, { ...layout, interfaceFiles: layout.interfaceFiles.slice(1) }),
  ).toThrow("unlisted entries");
  const padded = packRelease([
    program,
    ...files,
    { path: "web/large.js", data: Buffer.alloc(32768), mode: 0o644 },
  ]);
  expect(() => releaseContents(padded, layout)).toThrow("larger than its manifest");
  expect(() =>
    releaseContents(archive, {
      ...layout,
      interfaceFiles: layout.interfaceFiles.map((file) => ({ ...file, bytes: file.bytes + 1 })),
    }),
  ).toThrow("does not match the manifest");
  expect(() => packRelease([program, program])).toThrow("Duplicate release entry kraka");
}, 30000);
test("a missing, empty or incomplete interface build is rejected before compiling", async () => {
  const empty = join(dir, "empty-web");
  await mkdir(empty, { recursive: true });
  const partial = await fakeInterface(join(dir, "partial-web"), { "app.js": "export {};" });
  expect(await settled(collectInterface(join(dir, "absent-web")))).toThrow("No built interface at");
  expect(await settled(collectInterface(empty))).toThrow("is empty");
  expect(await settled(collectInterface(partial))).toThrow("has no index.html");
  expect(
    await settled(
      buildArtifact({
        ...hostTarget(),
        version: "0.1.2",
        outputDirectory: join(dir, "rejected"),
        interfaceDirectory: empty,
      }),
    ),
  ).toThrow("is empty");
}, 30000);
test("an interrupted install leaves the previous complete version selected", async () => {
  const prefix = join(dir, "interrupt"),
    previous = await installArtifact(artifact, prefix);
  const nextSite = await fakeInterface(join(dir, "next-web"), {
    "index.html": "<!doctype html><title>Kraka next</title>",
  });
  const next = await buildArtifact({
    ...hostTarget(),
    version: "0.1.1",
    outputDirectory: dir,
    interfaceDirectory: nextSite,
  });
  const staged = Promise.withResolvers<void>();
  const child = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, "../fixtures/service/interrupted-install.ts"),
      next.archive,
      prefix,
    ],
    {
      ipc(message) {
        if (message === "verified") staged.resolve();
      },
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  const errors = new Response(child.stderr).text();
  try {
    await Promise.race([
      staged.promise,
      child.exited.then(async (code) => {
        throw Error("Stage failed " + code + " " + (await errors));
      }),
    ]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await child.exited;
    await errors;
  }
  const pointer = join(prefix, process.platform === "win32" ? "active.json" : "bin/active.json");
  expect(await Bun.file(pointer).json()).toEqual({ version: artifact.version });
  expect(Bun.SHA256.hash(await readFile(previous), "hex")).toBe(artifact.executableSha256);
  const active = await installArtifact(next, prefix);
  expect(Bun.SHA256.hash(await readFile(active), "hex")).toBe(next.executableSha256);
  expect(await readFile(join(dirname(active), "web", "index.html"), "utf8")).toBe(
    "<!doctype html><title>Kraka next</title>",
  );
}, 30000);
test("two startup modes cannot both claim the browser action", () => {
  expect(() =>
    parseInstalledCommand("start", ["--state-dir", dir, "--print-pairing", "--open-browser"]),
  ).toThrow("one startup mode");
  expect(parseInstalledCommand("start", ["--state-dir", dir])).toEqual({
    kind: "foreground",
    action: "print",
    stateDir: dir,
  });
}, 30000);
test("a development service on the same host receives zero device signatures", async () => {
  const local = await openDeviceCredentials(join(dir, "client", "device.sqlite"));
  const host = await openAccessHost(join(dir, "host"), {
    present: async () => true,
    approve: async () => true,
  });
  const catalog = new DeviceRouteDirectory(join(dir, "client", "routes.sqlite"));
  let signatures = 0,
    frames = 0;
  const service = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, s) {
      if (s.upgrade(req)) return;
      return new Response("development service");
    },
    websocket: {
      open(ws) {
        ws.send(JSON.stringify({ kind: "development", port: 1234 }));
      },
      message() {
        frames++;
      },
    },
  });
  try {
    await host.trusted.confirm({
      kind: "bootstrap",
      environment: host.identity,
      deviceId: local.deviceId,
      keyId: local.keyId,
      publicKey: local.publicKey,
    });
    const owner = host.store.device(local.deviceId);
    if (!owner) throw Error("Missing local fixture owner");
    local.saveHostRegistration({
      kind: "registered",
      identity: host.identity,
      deviceId: local.deviceId,
      keyId: local.keyId,
      publicKey: local.publicKey,
      ...owner,
      target: { kind: "project", projectId: v.parse(ProjectIdSchema, "local") },
      permissions: [...DEFAULT_DEVICE_PERMISSIONS],
    });
    expect(
      await settled(
        verifiedIdentity(
          {
            ...local,
            sign(message) {
              signatures++;
              return local.sign(message);
            },
          },
          catalog,
          host.identity.id,
          `ws://127.0.0.1:${service.port}/ws`,
          AbortSignal.timeout(4000),
        ),
      ),
    ).toThrow("unavailable");
    expect([signatures, frames]).toEqual([0, 0]);
  } finally {
    catalog.close();
    local.close();
    host.close();
    await service.stop(true);
  }
}, 30000);
