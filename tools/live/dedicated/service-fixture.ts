import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, join, dirname } from "node:path";
import { release, userInfo } from "node:os";
import { parseArgs } from "node:util";
import * as v from "valibot";
import { nativeService } from "@kraka/daemon/testing";
import { type ServiceSpec, nativeCommand } from "@kraka/daemon/testing";
import { daemonVersion } from "@kraka/daemon/build";
import { standInEntries } from "@kraka/daemon/testing";
import { buildArtifact, hostTarget, installArtifact } from "../../release/package-release";
import { installDesktop } from "../../fixtures/desktop/installed-desktop";
import { removeFixtureState } from "../../fixtures/shared/replay-process";
export const caseNames = [
  "Desktop's last window",
  "Desktop quit with two owners",
  "Broken registration",
  "Competing launch",
] as const;
const schema = v.strictObject({
  id: v.pipe(v.string(), v.regex(/^kraka[0-9a-f]{12}$/)),
  os: v.string(),
  user: v.string(),
  build: v.string(),
  manager: v.string(),
  bun: v.literal("1.4.5"),
  electron: v.literal("45.5.0"),
  executable: v.string(),
  upgradeArtifact: v.strictObject({
    version: v.string(),
    archive: v.string(),
    executableName: v.picklist(["kraka", "kraka.exe"]),
    executableBytes: v.number(),
    digest: v.string(),
  }),
});
export async function fixtureRoot(dir: string) {
  if (
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
    !process.env.RUNNER_TEMP
  )
    throw Error("A disposable hosted service runner is required");
  const parent = await realpath(process.env.RUNNER_TEMP);
  const root = join(parent, basename(dir));
  if (
    basename(dir) !== basename(process.env.CASE_DIR ?? "") ||
    (await realpath(dirname(dir))) !== parent ||
    basename(dir) !==
      "kraka-service-" + process.env.GITHUB_RUN_ID + "-" + process.env.GITHUB_RUN_ATTEMPT
  )
    throw Error("Unexpected fixture directory");
  return root;
}
export function specFor(root: string, caseNumber = 0): ServiceSpec {
  const prefix = join(root, "prefix");
  return {
    root: prefix,
    stateDirectory: join(root, caseNumber ? "service-" + caseNumber : "service", "state"),
    launcher: join(prefix, process.platform === "win32" ? "kraka-service.exe" : "bin/kraka"),
  };
}
export function windowsFixture(action: string, root: string, id: string, executable?: string) {
  const result = Bun.spawnSync(
    [
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(import.meta.dir, "../../fixtures/service/service-windows.ps1"),
      action,
      root,
      id,
    ],
    { env: { ...process.env, KRAKA_CASE_EXE: executable }, stdout: "pipe", stderr: "pipe" },
  );
  if (result.exitCode)
    throw Error("Windows service fixture " + action + " failed: " + result.stderr.toString());
  return result.stdout.toString().trim();
}
function managerVersion() {
  if (process.platform === "darwin") {
    nativeCommand(["launchctl", "print", "gui/" + process.getuid?.()]);
    return nativeCommand(["launchctl", "version"]).text;
  }
  if (process.platform === "win32")
    return nativeCommand([
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$ProgressPreference='SilentlyContinue'; (Get-Item ($env:SystemRoot+'\\System32\\services.exe')).VersionInfo.FileVersion",
    ]).text;
  nativeCommand(["systemctl", "--user", "show-environment"]);
  const version = nativeCommand(["systemctl", "--version"]).text.split("\n")[0];
  if (!version?.startsWith("systemd 255")) throw Error("systemd 255 user bus required");
  return version;
}
export async function manifest(dir: string) {
  const root = await fixtureRoot(dir);
  const info = v.parse(schema, JSON.parse(await readFile(join(root, "manifest.json"), "utf8")));
  if (
    info.os !== process.platform ||
    info.user !== userInfo().username ||
    !info.manager ||
    info.bun !== Bun.version
  )
    throw Error("Invalid native service fixture");
  return { root, spec: specFor(root), ...info };
}
export async function down(dir: string) {
  const root = await fixtureRoot(dir);
  let id: string;
  try {
    id = v.parse(schema.entries.id, await readFile(join(root, "reservation"), "utf8"));
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return;
    throw e;
  }
  const saved = await readFile(join(root, "case"), "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return "0";
    throw e;
  });
  const caseNumber = v.parse(v.picklist(["0", "1", "2", "3", "4"]), saved);
  const manager = nativeService(specFor(root, Number(caseNumber)));
  if (process.platform !== "win32" || (await Bun.file(join(root, "manifest.json")).exists()))
    await manager.remove();
  if (process.platform === "win32") windowsFixture("remove", root, id);
  await removeFixtureState(root);
}
async function up(dir: string) {
  const root = await fixtureRoot(dir),
    manager = managerVersion();
  if (Bun.version !== "1.4.5") throw Error("Bun 1.4.5 required");
  const spec = specFor(root);
  if (process.platform === "win32") {
    if (
      nativeCommand([
        "powershell.exe",
        "-NoProfile",
        "-Command",
        "if(Get-Service -Name Kraka -ErrorAction SilentlyContinue){'occupied'}",
      ]).text
    )
      throw Error("serviceConflict");
  } else if ((await nativeService(spec).inspect()).kind !== "absent")
    throw Error("serviceConflict");
  await mkdir(root, { mode: 0o700 });
  const id = "kraka" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  await writeFile(join(root, "reservation"), id, { flag: "wx", mode: 0o600 });
  try {
    if (process.platform === "win32") windowsFixture("prepare", root, id);
    const entrypoint = standInEntries.service;
    const previousArtifact = await buildArtifact(
      { ...hostTarget(), version: daemonVersion, outputDirectory: root },
      entrypoint,
      "A",
    );
    const executable = await installArtifact(previousArtifact, spec.root);
    const targetArtifact = await buildArtifact(
      { ...hostTarget(), version: "0.1.1", outputDirectory: root },
      entrypoint,
      "B",
    );
    await installDesktop(spec.root);
    const info = v.parse(schema, {
      id,
      os: process.platform,
      user: userInfo().username,
      build: release(),
      manager,
      bun: Bun.version,
      electron: (await readFile(join(spec.root, "electron", "version"), "utf8"))
        .trim()
        .replace(/^v/, ""),
      executable,
      upgradeArtifact: {
        version: targetArtifact.version,
        archive: targetArtifact.archive,
        executableName: targetArtifact.executableName,
        executableBytes: targetArtifact.executableBytes,
        digest: targetArtifact.executableSha256,
      },
    });
    await writeFile(join(root, "manifest.json"), JSON.stringify(info), { flag: "wx" });
    console.log(JSON.stringify(info));
  } catch (e) {
    await down(dir);
    throw e;
  }
}
if (import.meta.main) {
  const [action, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: { dir: { type: "string" } } });
  if (!values.dir) throw Error("Expected --dir DIR");
  if (action === "up") await up(values.dir);
  else if (action === "down") await down(values.dir);
  else if (action === "check") console.log(JSON.stringify(await manifest(values.dir)));
  else throw Error("Expected up, check or down");
}
