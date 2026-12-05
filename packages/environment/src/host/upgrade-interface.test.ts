import { afterEach, expect, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settled } from "../../../../tools/fixtures/shared/settled";
import { installInterface, interfaceMatches, type InterfaceFile } from "./upgrade-interface";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function releaseDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "kraka-interface-"));
  directories.push(directory);
  await mkdir(join(directory, "web", "assets"), { recursive: true });
  await writeFile(join(directory, "web", "index.html"), "old");
  await writeFile(join(directory, "web", "assets", "old.js"), "old();");
  return directory;
}

const content: Record<string, string> = { "assets/new.js": "next();", "index.html": "new" };
const files: InterfaceFile[] = Object.entries(content).map(([path, data]) => ({
  path,
  bytes: Buffer.byteLength(data),
  sha256: Bun.SHA256.hash(data, "hex"),
}));
const serve = async (file: InterfaceFile) => Buffer.from(content[file.path] ?? "");

test("a new interface replaces the old one only after every file verifies", async () => {
  const directory = await releaseDirectory();
  expect(await interfaceMatches(directory, files)).toBe(false);
  expect(
    await settled(
      installInterface(directory, files, async (file) =>
        file.path === "index.html" ? Buffer.from("bad") : serve(file),
      ),
    ),
  ).toThrow("Interface file index.html does not match its manifest");
  expect(await readdir(directory)).toEqual(["web"]);
  expect(await readFile(join(directory, "web", "index.html"), "utf8")).toBe("old");
  expect(await readFile(join(directory, "web", "assets", "old.js"), "utf8")).toBe("old();");
  expect(await installInterface(directory, files, serve)).toBe(true);
  expect(await readdir(directory)).toEqual(["web"]);
  expect(await interfaceMatches(directory, files)).toBe(true);
  expect(await installInterface(directory, files, serve)).toBe(false);
  await writeFile(join(directory, "web", "extra.js"), "unlisted();");
  expect(await interfaceMatches(directory, files)).toBe(false);
}, 30000);

test("a linked interface directory is replaced, never followed", async () => {
  const directory = await releaseDirectory();
  const outside = await mkdtemp(join(tmpdir(), "kraka-interface-outside-"));
  directories.push(outside);
  await writeFile(join(outside, "index.html"), "new");
  await mkdir(join(outside, "assets"));
  await writeFile(join(outside, "assets", "new.js"), "next();");
  await rm(join(directory, "web"), { recursive: true });
  await symlink(outside, join(directory, "web"), "dir");
  expect(await interfaceMatches(directory, files)).toBe(false);
  expect(await installInterface(directory, files, serve)).toBe(true);
  expect((await lstat(join(directory, "web"))).isSymbolicLink()).toBe(false);
  expect((await readdir(outside)).sort()).toEqual(["assets", "index.html"]);
}, 30000);

test("manifest paths that leave web/ are refused before anything is written", async () => {
  const directory = await releaseDirectory();
  for (const path of ["../escape", "/abs", "a/../../b", ".", "", "a//b", "a\\b"])
    expect(
      await settled(
        installInterface(
          directory,
          [{ path, bytes: 1, sha256: "0".repeat(64) }, ...files].sort((a, b) =>
            a.path < b.path ? -1 : 1,
          ),
          serve,
        ),
      ),
    ).toThrow("inside web/");
  expect(await readdir(directory)).toEqual(["web"]);
  expect(await readFile(join(directory, "web", "index.html"), "utf8")).toBe("old");
}, 30000);
