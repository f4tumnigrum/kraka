import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { once } from "node:events";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { repositoryRoot } from "../shared/repository";
import { desktopRequire } from "./electron-package";
import { fixtureEnv } from "./interface-launcher";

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

export interface InterfaceWindow {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly pid: number;
  readonly problems: string[];
  readonly quit: () => Promise<void>;
}

export interface InterfacePlace {
  readonly build: string;
  readonly home: string;
  readonly desk: string;
  readonly clientDir: string;
  readonly stateDir: string;
  readonly launcher: string;
  readonly ssh?: { readonly config: string; readonly knownHosts: string };
  readonly daemon?: {
    readonly interfaceDirectory: string;
    readonly control: string;
    readonly paceMs: number;
  };
}

export function interfaceEnv(input: InterfacePlace): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined && !name.startsWith("KRAKA_") && !name.startsWith("ELECTRON_"))
      env[name] = value;
  Object.assign(env, {
    HOME: input.home,
    KRAKA_DESKTOP_DIR: input.desk,
    KRAKA_CLIENT_DIR: input.clientDir,
    KRAKA_DESKTOP_DEVICE_DIR: input.clientDir,
    KRAKA_STATE_DIR: input.stateDir,
    KRAKA_LAUNCHER: input.launcher,
    KRAKA_DESKTOP_RUNTIME_DIR: join(input.home, "runtime"),
  });
  if (input.ssh)
    Object.assign(env, {
      KRAKA_SSH_CONFIG: input.ssh.config,
      KRAKA_SSH_KNOWN_HOSTS: input.ssh.knownHosts,
    });
  if (input.daemon)
    Object.assign(env, {
      [fixtureEnv.bun]: process.execPath,
      [fixtureEnv.daemon]: join(repositoryRoot, "tools/fixtures/web/web-daemon.ts"),
      [fixtureEnv.interface]: input.daemon.interfaceDirectory,
      [fixtureEnv.pace]: String(input.daemon.paceMs),
      [fixtureEnv.control]: input.daemon.control,
    });
  return env;
}

export function interfaceArgs(build: string, ...more: string[]): string[] {
  const headless = process.platform === "linux" && !process.env.DISPLAY;
  return [
    ...(process.platform === "linux" ? ["--no-sandbox", "--disable-setuid-sandbox"] : []),
    ...(headless ? ["--ozone-platform=headless"] : []),
    build,
    ...more,
  ];
}

export interface FixtureDaemon {
  readonly origin: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly threads: Readonly<Record<string, string>>;
  readonly models: Readonly<Record<string, string>>;
  readonly instanceId: string;
  readonly stubInstanceId: string;
  readonly tailscale: string | null;
  readonly restarted: boolean;
  readonly daemonPid: number;
  readonly launcherPid: number;
  readonly request: (op: string, extra?: object) => Promise<unknown>;
  readonly kill: () => Promise<void>;
  readonly shutdown: () => Promise<void>;
  readonly close: () => void;
}

export async function fixtureDaemon(control: string, ms = 90_000): Promise<FixtureDaemon> {
  const end = Date.now() + ms;
  for (;;) {
    const socket = connect(control);
    const opened = await new Promise<boolean>((settle) => {
      socket.once("connect", () => settle(true));
      socket.once("error", () => settle(false));
    });
    if (opened) {
      const waiting = new Map<string, ReturnType<typeof Promise.withResolvers<unknown>>>();
      const lines = createInterface({ input: socket, crlfDelay: Infinity });
      lines.on("line", (line) => {
        const message = JSON.parse(line) as { response: string; value?: unknown; error?: string };
        const pending = waiting.get(message.response);
        waiting.delete(message.response);
        if (message.error !== undefined) pending?.reject(Error(message.error));
        else pending?.resolve(message.value);
      });
      socket.once("close", () => {
        for (const pending of waiting.values()) pending.reject(Error("The fixture daemon left"));
        waiting.clear();
      });
      const request = (op: string, extra: object = {}) => {
        const id = crypto.randomUUID();
        const answer = Promise.withResolvers<unknown>();
        waiting.set(id, answer);
        socket.write(`${JSON.stringify({ ...extra, id, op })}\n`);
        return answer.promise;
      };
      const ready = (await request("ready")) as Omit<
        FixtureDaemon,
        "request" | "kill" | "shutdown" | "close"
      > | null;
      if (ready !== null)
        return {
          ...ready,
          request,
          async kill() {
            await request("kill").catch(() => undefined);
          },
          async shutdown() {
            await request("shutdown").catch(() => undefined);
          },
          close: () => socket.destroy(),
        };
      socket.destroy();
    }
    if (Date.now() > end) throw Error("The fixture daemon did not answer");
    await Bun.sleep(200);
  }
}

export async function launchInterfaceWindow(input: InterfacePlace): Promise<InterfaceWindow> {
  await mkdir(input.home, { recursive: true, mode: 0o700 });
  const env = interfaceEnv(input);
  const app = await _electron.launch({
    executablePath: electronBinary(),
    args: interfaceArgs(input.build),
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
