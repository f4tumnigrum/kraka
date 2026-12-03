import { afterEach, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { activateRelease, readActiveRelease } from "@kraka/client-runtime/installed-release";
import { ENVIRONMENT_MIGRATION_CATALOG, ReleaseSchema } from "@kraka/environment";
import { canonicalJson } from "@kraka/protocol";
import { settled } from "../../../../tools/fixtures/shared/settled";
import { downloadRelease, publishRelease, verifiedInstalledRelease } from "./upgrade";

const entry = process.platform === "win32" ? "kraka.exe" : "kraka";
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const sha256 = (data: string | Uint8Array) => Bun.SHA256.hash(data, "hex");

function listing(files: Record<string, string>) {
  return Object.entries(files)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, data]) => ({ path, bytes: Buffer.byteLength(data), sha256: sha256(data) }));
}

function releaseFor(version: string, program: string) {
  return v.parse(ReleaseSchema, {
    version,
    digest: sha256(program),
    catalog: ENVIRONMENT_MIGRATION_CATALOG,
  });
}

async function site(withInterface = true) {
  const root = await mkdtemp(join(tmpdir(), "kraka-upgrade-delivery-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const state = join(root, "state"),
    install = join(root, "install");
  await mkdir(join(state, "upgrade"), { recursive: true });
  await mkdir(install, { recursive: true });
  const pair = generateKeyPairSync("ed25519");
  const previous = {
    program: "program-1",
    web: withInterface
      ? { "index.html": "<title>old</title>", "assets/old.js": "old();" }
      : ({} as Record<string, string>),
  };
  const previousRelease = releaseFor("1.0.0", previous.program);
  const previousDirectory = join(install, "releases", "1.0.0");
  await mkdir(withInterface ? join(previousDirectory, "web", "assets") : previousDirectory, {
    recursive: true,
  });
  await writeFile(join(previousDirectory, entry), previous.program, { mode: 0o755 });
  await writeFile(join(previousDirectory, "active.json"), JSON.stringify({ version: "1.0.0" }));
  for (const [path, data] of Object.entries(previous.web))
    await writeFile(join(previousDirectory, "web", path), data);
  await activateRelease(install, { version: "1.0.0", digest: previousRelease.digest });
  return { root, state, install, pair, previous, previousRelease, previousDirectory };
}

type Site = Awaited<ReturnType<typeof site>>;

async function repository(
  at: Site,
  input: {
    program: string;
    web: Record<string, string>;
    listed: boolean;
    served?: Record<string, string>;
    signRelease?: boolean;
  },
) {
  const release = releaseFor("2.0.0", input.program);
  const interfaceFiles = listing(input.web);
  const signed = input.listed && !input.signRelease ? { release, interfaceFiles } : release;
  const signature = sign(null, Buffer.from(canonicalJson(signed)), at.pair.privateKey).toString(
    "base64url",
  );
  const manifest = input.listed ? { release, interfaceFiles, signature } : { release, signature };
  const served = input.served ?? input.web;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);
      if (path === "/manifest/2.0.0") return Response.json(manifest);
      if (path === "/artifact/2.0.0") return new Response(input.program);
      const file = path.startsWith("/interface/2.0.0/")
        ? served[path.slice("/interface/2.0.0/".length)]
        : undefined;
      return file === undefined ? new Response(null, { status: 404 }) : new Response(file);
    },
  });
  cleanups.push(() => server.stop(true));
  await writeFile(
    join(at.state, "upgrade", "repository.json"),
    JSON.stringify({
      baseUrl: `http://127.0.0.1:${server.port}/`,
      publicKey: at.pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    }),
  );
  return release;
}

async function tree(directory: string, prefix = ""): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const item of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) Object.assign(found, await tree(directory, path));
    else found[path] = await readFile(join(directory, path), "utf8");
  }
  return found;
}

async function expectPreviousIntact(at: Site) {
  const active = await readActiveRelease(at.install);
  expect(active.version).toBe("1.0.0");
  expect(await readFile(active.executable, "utf8")).toBe(at.previous.program);
  if (Object.keys(at.previous.web).length)
    expect(await tree(join(active.directory, "web"))).toEqual(at.previous.web);
}

const next = {
  program: "program-2",
  web: { "index.html": "<title>new</title>", "assets/new.js": "next();", "empty.txt": "" },
};

test("an upgrade delivers the verified interface with the program and a rollback selects both old ones", async () => {
  const at = await site();
  const release = await repository(at, { ...next, listed: true });
  const published = await publishRelease(at.install, await downloadRelease(at.state, "2.0.0"));
  expect(await tree(join(published.directory, "web"))).toEqual(next.web);
  expect((await readdir(published.directory)).sort()).toEqual(
    ["active.json", entry, "release.json", "web"].sort(),
  );
  await expectPreviousIntact(at);
  expect((await verifiedInstalledRelease(at.state, at.install, "2.0.0"))?.release.digest).toBe(
    release.digest,
  );
  const upgraded = await activateRelease(at.install, {
    version: "2.0.0",
    digest: release.digest,
  });
  expect(await readFile(upgraded.executable, "utf8")).toBe(next.program);
  expect(await tree(join(upgraded.directory, "web"))).toEqual(next.web);
  await activateRelease(at.install, {
    version: "1.0.0",
    digest: at.previousRelease.digest,
  });
  await expectPreviousIntact(at);
}, 30000);

test("a corrupted interface file aborts the upgrade and leaves the old program and interface selected", async () => {
  const at = await site();
  await repository(at, {
    ...next,
    listed: true,
    served: { ...next.web, "assets/new.js": "evil();" },
  });
  const downloaded = await downloadRelease(at.state, "2.0.0");
  expect(await settled(publishRelease(at.install, downloaded))).toThrow(
    "Interface file assets/new.js does not match its manifest",
  );
  expect(await readdir(join(at.install, "releases"))).toEqual(["1.0.0"]);
  expect(await verifiedInstalledRelease(at.state, at.install, "2.0.0")).toBeNull();
  await expectPreviousIntact(at);
}, 30000);

test("an installation that serves an interface refuses a signed manifest without interface files", async () => {
  const at = await site();
  await repository(at, { ...next, listed: false });
  expect(
    await settled(publishRelease(at.install, await downloadRelease(at.state, "2.0.0"))),
  ).toThrow("Release manifest lists no interface files, but this installation serves an interface");
  expect(await readdir(join(at.install, "releases"))).toEqual(["1.0.0"]);
  expect(await verifiedInstalledRelease(at.state, at.install, "2.0.0")).toBeNull();
  await expectPreviousIntact(at);
  await repository(at, { ...next, listed: true });
  const published = await publishRelease(at.install, await downloadRelease(at.state, "2.0.0"));
  expect(await tree(join(published.directory, "web"))).toEqual(next.web);
}, 30000);

test("an installation without an interface still accepts an older manifest without interface files", async () => {
  const at = await site(false);
  const release = await repository(at, { ...next, listed: false });
  const published = await publishRelease(at.install, await downloadRelease(at.state, "2.0.0"));
  expect((await readdir(published.directory)).sort()).toEqual(
    ["active.json", entry, "release.json"].sort(),
  );
  expect((await verifiedInstalledRelease(at.state, at.install, "2.0.0"))?.release.digest).toBe(
    release.digest,
  );
  await expectPreviousIntact(at);
}, 30000);

test("a release published without an interface receives it from a later signed manifest", async () => {
  const at = await site(false);
  await repository(at, { ...next, listed: false });
  const legacy = await publishRelease(at.install, await downloadRelease(at.state, "2.0.0"));
  await repository(at, { ...next, listed: true });
  const repaired = await publishRelease(at.install, await downloadRelease(at.state, "2.0.0"));
  expect(repaired.directory).toBe(legacy.directory);
  expect(await tree(join(repaired.directory, "web"))).toEqual(next.web);
  expect(await verifiedInstalledRelease(at.state, at.install, "2.0.0")).not.toBeNull();
  await writeFile(join(repaired.directory, "web", "index.html"), "<title>changed</title>");
  expect(await settled(verifiedInstalledRelease(at.state, at.install, "2.0.0"))).toThrow(
    "Installed release interface does not match its manifest",
  );
}, 30000);

test("interface files outside the signature or outside web/ are refused before download", async () => {
  const at = await site();
  await repository(at, { ...next, listed: true, signRelease: true });
  expect(await settled(downloadRelease(at.state, "2.0.0"))).toThrow(
    "Release manifest signature is invalid",
  );
  for (const path of ["../escape.js", "/etc/passwd", "assets/../../escape.js", "./index.html"]) {
    await repository(at, { ...next, web: { ...next.web, [path]: "x" }, listed: true });
    expect(await settled(downloadRelease(at.state, "2.0.0"))).toThrow("inside web/");
  }
  await expectPreviousIntact(at);
}, 30000);
