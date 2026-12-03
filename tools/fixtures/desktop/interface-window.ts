import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { once } from "node:events";
import { _electron, type ElectronApplication, type Page } from "playwright";
import * as v from "valibot";
import {
  DEFAULT_DEVICE_PERMISSIONS,
  EnvironmentIdentitySchema,
  PairingInviteIdSchema,
  ProjectIdSchema,
} from "@kraka/protocol";
import { inspectInstancePublication } from "@kraka/environment";
import { openDeviceCredentials } from "@kraka/cli-client";
import { beginApplication } from "../common/paired-project";
import { repositoryRoot } from "../shared/repository";
import type { startWebDaemon } from "../web/web-daemon-client";
import { desktopRequire } from "./electron-package";
import { socketRecord } from "./interface-launcher";

type Daemon = Awaited<ReturnType<typeof startWebDaemon>>;

async function quiet(argv: string[], what: string) {
  const child = Bun.spawn(argv, {
    cwd: repositoryRoot,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw Error(`${what} failed: ${stdout}${stderr}`);
}

export function electronBinary(): string {
  const directory = dirname(desktopRequire.resolve("electron/package.json"));
  const pathFile = join(directory, "path.txt");
  if (!existsSync(pathFile)) {
    const env = { ...process.env };
    delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
    const install = Bun.spawnSync([process.execPath, join(directory, "install.js")], {
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
    if (install.exitCode !== 0) throw Error("The Electron runtime could not be downloaded");
  }
  return join(directory, "dist", readFileSync(pathFile, "utf8").trim());
}

export async function buildInterfaceDesktop(out: string) {
  const builder = join(repositoryRoot, "apps/desktop/build.ts");
  await quiet(
    [
      process.execPath,
      "--no-env-file",
      "-e",
      `const { buildDesktop } = await import(${JSON.stringify(builder)}); await buildDesktop(${JSON.stringify(out)}, "test", "http://127.0.0.1");`,
    ],
    "The desktop build",
  );
  return out;
}

export async function buildFixtureLauncher(directory: string) {
  await mkdir(directory, { recursive: true });
  const out = join(directory, process.platform === "win32" ? "kraka.exe" : "kraka");
  await quiet(
    [
      process.execPath,
      "build",
      "--compile",
      join(import.meta.dir, "interface-launcher.ts"),
      "--outfile",
      out,
    ],
    "The fixture launcher build",
  );
  return out;
}

export async function publishSocket(daemon: Daemon) {
  const observed = await inspectInstancePublication(daemon.stateDir);
  if (typeof observed === "string") throw Error(`The replay daemon is ${observed}`);
  await writeFile(
    join(daemon.stateDir, socketRecord),
    JSON.stringify({ origin: daemon.origin, pid: observed.pid }),
    { mode: 0o600 },
  );
  return observed;
}

export async function pairClient(daemon: Daemon, clientDir: string) {
  const invited = v.parse(
    v.object({ inviteId: PairingInviteIdSchema, url: v.string() }),
    await daemon.request("invite"),
  );
  const hash = new URLSearchParams(new URL(invited.url).hash.slice(1));
  const identity = v.parse(EnvironmentIdentitySchema, {
    id: hash.get("environmentId"),
    publicKey: hash.get("publicKey"),
    keyVersion: Number(hash.get("keyVersion")),
  });
  const projectId = v.parse(ProjectIdSchema, daemon.projectId);
  const device = await openDeviceCredentials(join(clientDir, "device.sqlite"));
  try {
    const application = await beginApplication(
      device,
      daemon.origin,
      identity,
      projectId,
      invited.inviteId,
      [...DEFAULT_DEVICE_PERMISSIONS],
    );
    try {
      await daemon.request("approve", { requestId: application.pending.requestId });
      application.socket.send(await application.proof());
      application.finish(await application.socket.result());
    } finally {
      application.socket.close();
    }
  } finally {
    device.close();
  }
  return identity;
}

export interface InterfaceWindow {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly pid: number;
  readonly problems: string[];
  readonly quit: () => Promise<void>;
}

export async function launchInterfaceWindow(input: {
  readonly build: string;
  readonly home: string;
  readonly desk: string;
  readonly clientDir: string;
  readonly stateDir: string;
  readonly launcher: string;
}): Promise<InterfaceWindow> {
  await mkdir(input.home, { recursive: true, mode: 0o700 });
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined && !name.startsWith("KRAKA_") && !name.startsWith("ELECTRON_"))
      env[name] = value;
  Object.assign(env, {
    HOME: input.home,
    KRAKA_DESKTOP_DIR: input.desk,
    KRAKA_CLIENT_DIR: input.clientDir,
    KRAKA_STATE_DIR: input.stateDir,
    KRAKA_LAUNCHER: input.launcher,
    KRAKA_DESKTOP_RUNTIME_DIR: join(input.home, "runtime"),
  });
  const headless = process.platform === "linux" && !process.env.DISPLAY;
  const app = await _electron.launch({
    executablePath: electronBinary(),
    args: [
      ...(process.platform === "linux" ? ["--no-sandbox", "--disable-setuid-sandbox"] : []),
      ...(headless ? ["--ozone-platform=headless"] : []),
      input.build,
    ],
    env,
    timeout: 60_000,
  });
  const child = app.process();
  const exited =
    child.exitCode !== null ? Promise.resolve() : once(child, "exit").then(() => undefined);
  const problems: string[] = [];
  let quitting: Promise<void> | undefined;
  const quit = () => {
    quitting ??= (async () => {
      if (child.exitCode === null && child.signalCode === null)
        await app.close().catch(() => undefined);
      await Promise.race([exited, Bun.sleep(15_000)]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await exited;
      }
    })();
    return quitting;
  };
  try {
    const page = await app.firstWindow({ timeout: 60_000 });
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`console: ${message.text()}`);
    });
    page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
    page.setDefaultTimeout(20_000);
    await page.locator("#root > *").first().waitFor({ timeout: 60_000 });
    const pid = child.pid;
    if (pid === undefined) throw Error("Electron has no process id");
    return { app, page, pid, problems, quit };
  } catch (error) {
    await quit();
    throw error;
  }
}
