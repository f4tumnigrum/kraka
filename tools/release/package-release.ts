import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { activateRelease } from "@kraka/client-runtime/installed-release";
import { compileDaemon, daemonVersion } from "@kraka/daemon/build";
import {
  ActiveReleasePointerSchema,
  ReleaseVersionSchema,
  releaseDirectory,
} from "@kraka/protocol";
import * as v from "valibot";
import { repositoryRoot } from "../fixtures/shared/repository";
import { type DependencyObservation, productionClosure } from "../perf/perf-dependencies";
import { interfacePath, interfaceRoot, packRelease, releaseContents } from "./release-archive";
import { buildReleaseInterface, collectInterface } from "./release-interface";

const platform = {
  os: v.picklist(["darwin", "linux", "win32"]),
  arch: v.picklist(["x64", "arm64"]),
  libc: v.nullable(v.picklist(["glibc", "musl"])),
};
const targetSchema = v.pipe(
  v.strictObject(platform),
  v.check((t) => (t.os === "linux") === (t.libc !== null)),
);
export type ReleaseTarget = v.InferOutput<typeof targetSchema>;
const bytes = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const digest = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const interfaceFilesSchema = v.pipe(
  v.array(
    v.strictObject({
      path: v.pipe(v.string(), v.check(interfacePath)),
      bytes: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
      sha256: digest,
    }),
  ),
  v.check(
    (files) => files.every((file, i) => i === 0 || (files[i - 1]?.path ?? "") < file.path),
    "Interface files must be sorted and unique",
  ),
  v.check(
    (files) => files.some((file) => file.path === "index.html" && file.bytes > 0),
    "The interface must contain index.html",
  ),
);
const reportSchema = v.strictObject({
  target: targetSchema,
  version: ReleaseVersionSchema,
  archive: v.string(),
  archiveBytes: bytes,
  sha256: digest,
  executableName: v.picklist(["kraka", "kraka.exe"]),
  executableBytes: bytes,
  executableSha256: digest,
  interfaceFiles: interfaceFilesSchema,
});
export type Artifact = v.InferOutput<typeof reportSchema>;
export function hostTarget(): ReleaseTarget {
  const header =
    process.platform === "linux"
      ? v.parse(
          v.object({ header: v.object({ glibcVersionRuntime: v.optional(v.string()) }) }),
          process.report.getReport(),
        ).header
      : null;
  return v.parse(targetSchema, {
    os: process.platform,
    arch: process.arch,
    libc: header ? (header.glibcVersionRuntime ? "glibc" : "musl") : null,
  });
}
export function targetLabel(t: ReleaseTarget) {
  return [t.os, t.arch, t.libc].filter(Boolean).join("-");
}
async function sha256(path: string) {
  const hash = createHash("sha256");
  for await (const buf of createReadStream(path)) hash.update(buf);
  return hash.digest("hex");
}
export async function buildArtifact(
  {
    version,
    outputDirectory,
    interfaceDirectory,
    ...input
  }: ReleaseTarget & { version: string; outputDirectory: string; interfaceDirectory?: string },
  entrypoint?: string,
  upgradeFixture: "A" | "B" | false = false,
): Promise<Artifact> {
  const target = v.parse(targetSchema, input);
  v.parse(ReleaseVersionSchema, version);
  if (Bun.version !== "1.4.5") throw Error("Release builds require Bun 1.4.5");
  const out = resolve(outputDirectory);
  await mkdir(out, { recursive: true });
  const stage = await mkdtemp(join(out, ".build-"));
  try {
    const site = await collectInterface(
      interfaceDirectory
        ? resolve(interfaceDirectory)
        : await buildReleaseInterface(join(stage, interfaceRoot)),
    );
    const executableName = target.os === "win32" ? "kraka.exe" : "kraka";
    const file = join(stage, executableName);
    const compileTarget: Bun.Build.CompileTarget =
      target.os === "linux"
        ? target.libc === "musl"
          ? `bun-linux-${target.arch}-musl`
          : `bun-linux-${target.arch}`
        : target.os === "win32"
          ? `bun-windows-${target.arch}`
          : `bun-darwin-${target.arch}`;
    await compileDaemon(file, version, compileTarget, entrypoint, upgradeFixture);
    const name = `kraka-${version}-${targetLabel(target)}.tar.gz`;
    const archive = join(out, name),
      temp = join(stage, name);
    const executable = await readFile(file);
    const compressed = packRelease([
      { path: executableName, data: executable, mode: 0o755 },
      ...site.map((entry) => ({
        path: `${interfaceRoot}/${entry.path}`,
        data: entry.data,
        mode: 0o644 as const,
      })),
    ]);
    await writeFile(temp, compressed);
    const result = v.parse(reportSchema, {
      target,
      version,
      archive,
      archiveBytes: compressed.length,
      sha256: Bun.SHA256.hash(compressed, "hex"),
      executableName,
      executableBytes: executable.length,
      executableSha256: Bun.SHA256.hash(executable, "hex"),
      interfaceFiles: site.map((entry) => ({
        path: entry.path,
        bytes: entry.data.length,
        sha256: Bun.SHA256.hash(entry.data, "hex"),
      })),
    });
    await writeFile(temp + ".json", JSON.stringify({ ...result, archive: name }) + "\n");
    await rename(temp, archive);
    await rename(temp + ".json", archive + ".json");
    return result;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
export async function readArtifact(archive: string) {
  const report = v.parse(reportSchema, JSON.parse(await readFile(archive + ".json", "utf8")));
  if (
    basename(report.archive) !== basename(archive) ||
    report.executableName !== (report.target.os === "win32" ? "kraka.exe" : "kraka")
  )
    throw Error("Release target or name mismatch");
  return { ...report, archive: resolve(archive) };
}
async function verifiedRelease(artifact: Artifact) {
  if (artifact.executableName !== (artifact.target.os === "win32" ? "kraka.exe" : "kraka"))
    throw Error("Release target or name mismatch");
  const compressed = await readFile(artifact.archive);
  if (
    compressed.length !== artifact.archiveBytes ||
    Bun.SHA256.hash(compressed, "hex") !== artifact.sha256
  )
    throw Error("Archive digest mismatch");
  const contents = releaseContents(compressed, {
    executableName: artifact.executableName,
    executableBytes: artifact.executableBytes,
    interfaceFiles: artifact.interfaceFiles,
  });
  if (Bun.SHA256.hash(contents.executable, "hex") !== artifact.executableSha256)
    throw Error("Extracted executable digest mismatch");
  for (const file of artifact.interfaceFiles)
    if (Bun.SHA256.hash(contents.interfaceFiles.get(file.path) ?? "", "hex") !== file.sha256)
      throw Error(`Extracted interface file ${file.path} digest mismatch`);
  return contents;
}
export async function inspectArchive(report: Artifact) {
  const artifact = v.parse(reportSchema, report);
  const { executable, interfaceFiles } = await verifiedRelease(artifact);
  return {
    archiveBytes: artifact.archiveBytes,
    executableBytes: executable.length,
    interfaceFiles: interfaceFiles.size,
    interfaceBytes: [...interfaceFiles.values()].reduce((total, data) => total + data.length, 0),
  };
}
export async function installArtifact(
  report: Artifact,
  prefix: string,
  beforeActivate?: () => Promise<void>,
) {
  const artifact = v.parse(reportSchema, report);
  if (!Bun.deepEquals(artifact.target, hostTarget()))
    throw Error("Release target does not match host");
  const { executable, interfaceFiles } = await verifiedRelease(artifact);
  const entry = artifact.executableName;
  const versionDir = join(
    prefix,
    releaseDirectory(v.parse(ActiveReleasePointerSchema, { version: artifact.version })),
  );
  await mkdir(dirname(versionDir), { recursive: true });
  const stage = await mkdtemp(join(dirname(versionDir), ".install-"));
  const selected = JSON.stringify({ version: artifact.version }) + "\n";
  try {
    await writeFile(join(stage, entry), executable, { flag: "wx", mode: 0o755 });
    const verify = async (file: string) => {
      const s = await lstat(file);
      if (
        !s.isFile() ||
        s.size !== artifact.executableBytes ||
        (await sha256(file)) !== artifact.executableSha256
      )
        throw Error("Installed executable digest mismatch");
    };
    const verifyInterface = async (directory: string) => {
      for (const file of artifact.interfaceFiles) {
        const path = join(directory, interfaceRoot, ...file.path.split("/"));
        const s = await lstat(path).catch(() => null);
        if (!s?.isFile() || s.size !== file.bytes || (await sha256(path)) !== file.sha256)
          throw Error(`Installed interface file ${file.path} digest mismatch`);
      }
    };
    for (const file of artifact.interfaceFiles) {
      const path = join(stage, interfaceRoot, ...file.path.split("/"));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, interfaceFiles.get(file.path) ?? "", { flag: "wx", mode: 0o644 });
    }
    await verify(join(stage, entry));
    await verifyInterface(stage);
    await chmod(join(stage, entry), 0o755);
    await writeFile(join(stage, "active.json"), selected, { flag: "wx" });
    const db = new Database(join(prefix, "install.lock.sqlite"), { create: true });
    try {
      db.run("PRAGMA busy_timeout=0");
      const deadline = performance.now() + 10_000;
      for (;;) {
        try {
          db.run("BEGIN EXCLUSIVE");
          break;
        } catch (error) {
          if (
            !(error instanceof Error && "code" in error && error.code === "SQLITE_BUSY") ||
            performance.now() >= deadline
          )
            throw error;
          await Bun.sleep(25);
        }
      }
      if (await Bun.file(join(versionDir, entry)).exists()) {
        await verify(join(versionDir, entry));
        await verifyInterface(versionDir);
        const installed = v.parse(
          ActiveReleasePointerSchema,
          await Bun.file(join(versionDir, "active.json")).json(),
        );
        if (installed.version !== artifact.version) throw Error("Installed version mismatch");
      } else await rename(stage, versionDir);
      await beforeActivate?.();
      return (
        await activateRelease(prefix, {
          version: artifact.version,
          digest: artifact.executableSha256,
        })
      ).launcher;
    } finally {
      db.close(true);
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      host: { type: "boolean" },
      budgets: { type: "boolean" },
      out: { type: "string" },
      os: { type: "string" },
      arch: { type: "string" },
      libc: { type: "string" },
      install: { type: "string" },
      prefix: { type: "string" },
      interface: { type: "string" },
    },
    allowPositionals: false,
  });
  if (values.install && values.prefix)
    console.log(await installArtifact(await readArtifact(values.install), resolve(values.prefix)));
  else {
    if (!values.out || (values.host && (values.os || values.arch || values.libc)))
      throw Error(
        "Expected --host or --os OS --arch CPU [--libc ABI], and --out DIR [--interface DIR]",
      );
    const target = values.host
      ? hostTarget()
      : v.parse(targetSchema, { os: values.os, arch: values.arch, libc: values.libc ?? null });
    const artifact = await buildArtifact({
      ...target,
      version: daemonVersion,
      outputDirectory: values.out,
      ...(values.interface ? { interfaceDirectory: values.interface } : {}),
    });
    if (values.budgets) {
      const sizes = await inspectArchive(artifact);
      const closure: DependencyObservation = { packages: [], workspaces: [] };
      await productionClosure(repositoryRoot, closure, target);
      const native = closure.packages.filter((p) => p.native).length;
      await writeFile(
        artifact.archive + ".budgets.json",
        JSON.stringify({
          target,
          sha256: artifact.sha256,
          P8: { ...sizes, limitBytes: 120_000_000 },
          A1: { ...closure, native, external: closure.packages.length },
        }) + "\n",
      );
      if (sizes.archiveBytes > 120_000_000 || closure.packages.length > 15 || native)
        throw Error("Release exceeds P8/A1 budgets");
    }
    console.log(JSON.stringify(artifact));
  }
}
