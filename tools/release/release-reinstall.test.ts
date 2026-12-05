import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { hostTarget, installArtifact, readArtifact } from "./package-release";
import { packRelease } from "./release-archive";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
}, 30000);

async function fakeArchive() {
  const directory = await mkdtemp(join(tmpdir(), "kraka-reinstall-"));
  directories.push(directory);
  const target = hostTarget();
  const executableName = target.os === "win32" ? "kraka.exe" : "kraka";
  const executable = Buffer.from("program");
  const web = {
    "assets/app.js": "app();",
    "index.html": "<title>Kraka</title>",
  };
  const compressed = packRelease([
    { path: executableName, data: executable, mode: 0o755 },
    ...Object.entries(web).map(([path, data]) => ({
      path: `web/${path}`,
      data: Buffer.from(data),
      mode: 0o644 as const,
    })),
  ]);
  const archive = join(directory, "kraka-0.1.0.tar.gz");
  await writeFile(archive, compressed);
  await writeFile(
    archive + ".json",
    JSON.stringify({
      target,
      version: "0.1.0",
      archive: "kraka-0.1.0.tar.gz",
      archiveBytes: compressed.length,
      sha256: Bun.SHA256.hash(compressed, "hex"),
      executableName,
      executableBytes: executable.length,
      executableSha256: Bun.SHA256.hash(executable, "hex"),
      interfaceFiles: Object.entries(web).map(([path, data]) => ({
        path,
        bytes: Buffer.byteLength(data),
        sha256: Bun.SHA256.hash(data, "hex"),
      })),
    }),
  );
  return { directory, archive, web };
}

test("installing the same version over an install without web/ installs the interface", async () => {
  const { directory, archive, web } = await fakeArchive();
  const artifact = await readArtifact(archive);
  const prefix = join(directory, "prefix");
  const launcher = await installArtifact(artifact, prefix);
  const release = join(prefix, "releases", "0.1.0");
  await rm(join(release, "web"), { recursive: true });
  expect(await installArtifact(artifact, prefix)).toBe(launcher);
  expect(await readFile(join(release, "web", "index.html"), "utf8")).toBe(web["index.html"]);
  expect(await readFile(join(release, "web", "assets", "app.js"), "utf8")).toBe(
    web["assets/app.js"],
  );
  await writeFile(join(release, "web", "index.html"), "<title>changed</title>");
  await installArtifact(artifact, prefix);
  expect(await readFile(join(release, "web", "index.html"), "utf8")).toBe(web["index.html"]);
  expect((await readdir(release)).sort()).toEqual(
    ["active.json", artifact.executableName, "web"].sort(),
  );
  expect((await readdir(dirname(release))).sort()).toEqual(["0.1.0"]);
}, 30000);
