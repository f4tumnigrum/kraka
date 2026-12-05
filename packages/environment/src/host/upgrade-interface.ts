import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as v from "valibot";

const interfaceDirectory = "web";
const segment = /^[A-Za-z0-9_@-][A-Za-z0-9_.@-]*$/;

function safePath(path: string) {
  return path.split("/").every((part) => segment.test(part));
}

export const InterfaceFilesSchema = v.pipe(
  v.array(
    v.strictObject({
      path: v.pipe(v.string(), v.check(safePath, "Interface file paths must stay inside web/")),
      bytes: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
      sha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
    }),
  ),
  v.check(
    (files) => files.every((file, i) => i === 0 || (files[i - 1]?.path ?? "") < file.path),
    "Interface files must be sorted and unique",
  ),
  v.check(
    (files) =>
      files.every((file) => !files.some((other) => other.path.startsWith(file.path + "/"))),
    "An interface file cannot also be a directory",
  ),
  v.check(
    (files) => files.some((file) => file.path === "index.html" && file.bytes > 0),
    "The interface must contain index.html",
  ),
);
export type InterfaceFile = v.InferOutput<typeof InterfaceFilesSchema>[number];

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function missing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function regularFiles(root: string, prefix: string, found: Map<string, string>) {
  for (const item of await readdir(join(root, ...prefix.split("/").filter(Boolean)), {
    withFileTypes: true,
  })) {
    const path = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) {
      if (!(await regularFiles(root, path, found))) return false;
    } else if (item.isFile()) found.set(path, join(root, ...path.split("/")));
    else return false;
  }
  return true;
}

async function matches(directory: string, files: readonly InterfaceFile[]) {
  const stat = await lstat(directory).catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
  if (!stat?.isDirectory()) return false;
  const found = new Map<string, string>();
  if (!(await regularFiles(directory, "", found)) || found.size !== files.length) return false;
  for (const file of files) {
    const path = found.get(file.path);
    if (!path) return false;
    const facts = await lstat(path);
    if (!facts.isFile() || facts.size !== file.bytes) return false;
    if (sha256(await readFile(path)) !== file.sha256) return false;
  }
  return true;
}

export function interfaceMatches(releaseDirectory: string, files: readonly InterfaceFile[]) {
  return matches(join(releaseDirectory, interfaceDirectory), v.parse(InterfaceFilesSchema, files));
}

export async function installInterface(
  releaseDirectory: string,
  files: readonly InterfaceFile[],
  read: (file: InterfaceFile) => Promise<Uint8Array>,
) {
  const listed = v.parse(InterfaceFilesSchema, files);
  const root = await lstat(releaseDirectory);
  if (!root.isDirectory()) throw Error("Release directory is not a directory");
  const current = join(releaseDirectory, interfaceDirectory);
  if (await matches(current, listed)) return false;
  const staging = join(releaseDirectory, `.${interfaceDirectory}-${randomUUID()}`);
  const retired = join(releaseDirectory, `.${interfaceDirectory}-old-${randomUUID()}`);
  await mkdir(staging, { mode: 0o755 });
  try {
    for (const file of listed) {
      const data = await read(file);
      if (data.byteLength !== file.bytes || sha256(data) !== file.sha256)
        throw Error(`Interface file ${file.path} does not match its manifest`);
      const path = join(staging, ...file.path.split("/"));
      await mkdir(dirname(path), { recursive: true, mode: 0o755 });
      await writeFile(path, data, { flag: "wx", mode: 0o644 });
    }
    if (!(await matches(staging, listed)))
      throw Error("Staged interface changed before publication");
    let moved = false;
    try {
      await rename(current, retired);
      moved = true;
    } catch (error) {
      if (!missing(error)) throw error;
    }
    try {
      await rename(staging, current);
    } catch (error) {
      if (moved) await rename(retired, current);
      throw error;
    }
    return true;
  } finally {
    await rm(staging, { recursive: true, force: true });
    await rm(retired, { recursive: true, force: true });
  }
}
