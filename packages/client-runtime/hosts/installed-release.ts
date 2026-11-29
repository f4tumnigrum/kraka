import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { ActiveReleasePointerSchema, releaseDirectory } from "@kraka/protocol";
import * as v from "valibot";

const windows = process.platform === "win32";
const entry = windows ? "kraka.exe" : "kraka";
const pointer = async (file: string) =>
  v.parse(ActiveReleasePointerSchema, JSON.parse(await readFile(file, "utf8")));

async function installed(prefix: string, version: string) {
  const selected = v.parse(ActiveReleasePointerSchema, { version });
  const directory = join(await realpath(prefix), releaseDirectory(selected));
  const executable = join(directory, entry);
  if (
    (await realpath(directory)) !== directory ||
    !(await lstat(executable)).isFile() ||
    (await pointer(join(directory, "active.json"))).version !== version
  )
    throw Error("Incomplete installed release");
  return { version, executable, directory };
}

export async function readActiveRelease(prefix: string) {
  const root = await realpath(prefix);
  const directory = windows ? null : await realpath(join(root, "bin"));
  const version = directory
    ? basename(directory)
    : (await pointer(join(root, "active.json"))).version;
  const release = await installed(root, version);
  if (directory && release.directory !== directory) throw Error("Invalid active release path");
  return { ...release, launcher: windows ? release.executable : join(root, "bin", entry) };
}

// Activation and rollback both require the caller's verified digest, under its install/upgrade lock.
export async function activateRelease(
  prefix: string,
  verified: { version: string; digest: string },
) {
  const root = await realpath(prefix);
  const release = await installed(root, verified.version);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(release.executable)) hash.update(chunk);
  if (hash.digest("hex") !== verified.digest) throw Error("Installed executable digest mismatch");
  const active = join(root, windows ? "active.json" : "bin");
  const temporary = active + "." + randomUUID();
  try {
    if (windows)
      await writeFile(temporary, JSON.stringify({ version: release.version }) + "\n", {
        flag: "wx",
      });
    else await symlink(relative(root, release.directory), temporary, "dir");
    await rename(temporary, active);
    const current = await readActiveRelease(root);
    if (current.version !== release.version) throw Error("Active release changed");
    return current;
  } finally {
    await rm(temporary, { force: true });
  }
}
