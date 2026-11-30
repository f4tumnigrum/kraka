import { once, type EventEmitter } from "node:events";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { _electron } from "playwright";
import * as v from "valibot";
import type { EnvironmentId, RouteId, ThreadId } from "@kraka/protocol";
import type { InstalledThread } from "../../packages/client-runtime/hosts/native-thread";
import type { ProjectOpened } from "../../packages/desktop/src/open-receiver";
import { desktopWorkHost } from "../../packages/desktop/src/work-host";
import { installedRecord } from "./handoff-host";
import { within } from "./replay-process";
import { Journal } from "./route-network";

/** A private host observation: IDs, counts and sanitized diagnostics. */
export type HostObservation = { kind: string; [key: string]: unknown };
type Match = Record<string, string | number | boolean>;
const fits = (record: HostObservation, match: Match) =>
  Object.entries(match).every(([key, value]) => record[key] === value);
const observationMs = 40000;

export type LinkDesktopInput = {
  installPrefix: string;
  /** The installed `kraka` program of that prefix. */
  bin: string;
  profileDir: string;
  stateDir: string;
  /** The desktop profile's runtime directory, where its `kraka open` endpoint lives. */
  runtimeDir: string;
  /** The first target: two IDs as launch switches, or an application link as a launch argument. */
  first: { environmentId: EnvironmentId; threadId: ThreadId } | { link: string };
};

/** Build the observation preload next to the installed desktop. Electron runs only in CI. */
export async function installLinkObserver(prefix: string) {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "link-observations.ts")],
    target: "node",
    format: "cjs",
    external: ["electron"],
    outdir: prefix,
    naming: "link-observations.cjs",
  });
  if (!built.success) throw new AggregateError(built.logs, "Could not build the link observer");
}

/** The installed Electron desktop. Its main process holds the single-instance lock of the profile. */
async function installedDesktop(input: LinkDesktopInput) {
  const { installPrefix, profileDir, stateDir } = input;
  const executable = join(
    installPrefix,
    "electron",
    (await readFile(join(installPrefix, "electron-path"), "utf8")).trim(),
  );
  await access(executable);
  const env = Object.fromEntries(
    Object.entries({ ...process.env, KRAKA_DESKTOP_RUNTIME_DIR: input.runtimeDir }).flatMap(
      ([key, value]) => (value === undefined ? [] : [[key, value]]),
    ),
  );
  const shared = [
    ...(process.platform === "linux" ? ["--disable-setuid-sandbox"] : []),
    "--user-data-dir=" + profileDir,
    "--state-dir=" + stateDir,
  ];
  const app = await _electron.launch({
    executablePath: executable,
    args: [
      "-r",
      join(installPrefix, "link-observations.cjs"),
      ...shared,
      ...("link" in input.first
        ? []
        : ["--environment-id=" + input.first.environmentId, "--thread-id=" + input.first.threadId]),
      join(installPrefix, "desktop"),
      // The initial URL argument, as the operating system passes a link to a new process.
      ...("link" in input.first ? [input.first.link] : []),
    ],
    env,
    timeout: 30000,
  });
  const processHandle = app.process();
  const exit =
    processHandle.exitCode !== null
      ? Promise.resolve()
      : once(processHandle, "exit").then(() => {});
  let starts = 1;
  let quitting: Promise<void> | undefined;
  function quit() {
    quitting ??= (async () => {
      if (processHandle.exitCode === null && processHandle.signalCode === null) {
        const page = app.windows()[0];
        if (page && !page.isClosed()) {
          const closed = page.waitForEvent("close");
          await app.evaluate(({ BrowserWindow }) => {
            setImmediate(() => BrowserWindow.getAllWindows()[0]?.close());
          });
          await closed;
        }
        // macOS keeps the application after its last window. The other platforms quit with it.
        if (process.platform === "darwin") await app.close().catch(() => {});
      }
      await within(exit, 20000, "Electron exit");
    })();
    return quitting;
  }
  try {
    const page = await app.firstWindow();
    const runtime = await app.evaluate(({ app: electron }) => ({
      kind: "electron" as const,
      pid: process.pid,
      browserPid: electron.getAppMetrics().find((metric) => metric.type === "Browser")?.pid,
      electron: process.versions.electron,
      chromium: process.versions.chrome,
    }));
    if (
      runtime.pid !== runtime.browserPid ||
      runtime.electron !== "38.0.0" ||
      runtime.chromium !== "140.0.7339.41"
    )
      throw Error("Installed desktop identity mismatch");
    const until = (match: Match, since = 0) =>
      within(
        app.evaluate(
          ({ app: electron }, { match, since }) =>
            new Promise<{ record: HostObservation; count: number }>((resolve) => {
              const records: HostObservation[] = Reflect.get(globalThis, "krakaLinkObservations");
              const fits = (record: HostObservation) =>
                Object.entries(match).every(([key, value]) => record[key] === value);
              const found = records.slice(since).find(fits);
              if (found) return resolve({ record: found, count: records.length });
              const bus = electron as unknown as EventEmitter;
              const listen = (record: HostObservation) => {
                if (!fits(record)) return;
                bus.off("kraka:link-observation", listen);
                // The buffering listener was added first, so the record is already counted.
                resolve({ record, count: records.length });
              };
              bus.on("kraka:link-observation", listen);
            }),
          { match, since },
        ),
        observationMs,
        "Host observation " + JSON.stringify(match),
      );
    return {
      runtime,
      until,
      observations: (): Promise<HostObservation[]> =>
        app.evaluate((): HostObservation[] => Reflect.get(globalThis, "krakaLinkObservations")),
      /** The installed head the window shows for a thread, optionally one that holds a message. */
      async installed(threadId: ThreadId, messageId?: string) {
        const deadline = performance.now() + observationMs;
        // The page forbids string evaluation, so the wait is an expression Playwright evaluates
        // through the debugger. A link replaces the page, which ends the wait in the old one.
        const wait = `new Promise((resolve, reject) => {
          const output = document.querySelector("output");
          if (!output) return reject(Error("The thread page has no output yet"));
          const message = ${JSON.stringify(messageId ?? null)};
          const check = () => {
            const raw = output.dataset.installed;
            const record = raw && JSON.parse(raw);
            if (!record || record.threadId !== ${JSON.stringify(threadId)}) return;
            if (message && !record.rows.some((row) => row.objectType === "message" && row.value.id === message)) return;
            output.removeEventListener("installed", check);
            resolve(raw);
          };
          output.addEventListener("installed", check);
          check();
        })`;
        let last: unknown;
        while (performance.now() < deadline) {
          try {
            await page.waitForLoadState("domcontentloaded");
            const raw = await within(
              page.evaluate(wait),
              Math.max(1, deadline - performance.now()),
              "Installed desktop thread " + threadId,
            );
            return v.parse(installedRecord, JSON.parse(String(raw)));
          } catch (error) {
            last = error;
            if (!/context was destroyed|navigat|no output yet/i.test(String(error))) throw error;
          }
        }
        throw Error("Installed desktop thread " + threadId + " deadline exceeded", { cause: last });
      },
      /** Every project the window accepted, in order, as the page recorded them. */
      async projectOpens(): Promise<ProjectOpened[]> {
        return page.evaluate(
          `JSON.parse(document.querySelector("output")?.dataset.projectOpens ?? "[]")`,
        );
      },
      /**
       * Start a second process of the same profile with a link, as the operating system does for a
       * registered scheme. It must hand the link to the running host and leave.
       */
      async deliver(link: string) {
        starts++;
        const second = Bun.spawn([executable, ...shared, join(installPrefix, "desktop"), link], {
          env,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
        const code = await within(second.exited, 30000, "Second desktop launch");
        return { exitCode: code, secondPid: second.pid };
      },
      /** Launches by this fixture, and the main processes and windows the running host has. */
      async processes() {
        const main = await app.evaluate(({ app: electron, BrowserWindow }) => ({
          pid: process.pid,
          browsers: electron.getAppMetrics().filter((metric) => metric.type === "Browser").length,
          windows: BrowserWindow.getAllWindows().length,
        }));
        return { starts, ...main };
      },
      quit,
    };
  } catch (error) {
    await quit().catch(() => {});
    throw error;
  }
}

/**
 * The local equivalent: the same main-process host without the Electron shell, which may not run
 * outside CI. Its window is a stand-in that connects the saved route and accepts every project,
 * so the page, the IPC and the operating system's second launch stay with CI.
 */
async function embeddedDesktop(input: LinkDesktopInput) {
  const records = new Journal<HostObservation>();
  const installs = new Journal<InstalledThread>();
  const opens: ProjectOpened[] = [];
  let connect: (routeId: RouteId) => void = () => {};
  const host = await desktopWorkHost({
    userData: input.profileDir,
    stateDir: input.stateDir,
    launcher: async () => input.bin,
    initialLink: "link" in input.first ? input.first.link : null,
    switches() {
      if ("link" in input.first) throw Error("Missing launch switches");
      return input.first;
    },
    observed() {},
    linked: (record) => records.push(record as HostObservation),
    env: { ...process.env, KRAKA_DESKTOP_RUNTIME_DIR: input.runtimeDir },
    window: {
      // The page's one action after loading is to connect the route it was given.
      async load(target) {
        connect(target.routeId);
      },
      installed: (record) => installs.push(record),
      async projectOpened(opened) {
        opens.push(opened);
      },
      focus() {},
    },
  });
  connect = (routeId) => void host.target().routes.connect(routeId);
  await host.load();
  await host.listen();
  let quitting: Promise<void> | undefined;
  return {
    runtime: { kind: "embedded" as const, pid: process.pid },
    async until(match: Match, since = 0) {
      const record = await records.until((item) => fits(item, match), since, observationMs);
      return { record, count: records.items.length };
    },
    observations: async () => [...records.items],
    installed: (threadId: ThreadId, messageId?: string) =>
      installs.until(
        (record) =>
          record.threadId === threadId &&
          (!messageId ||
            record.rows.some((row) => row.objectType === "message" && row.value.id === messageId)),
        0,
        observationMs,
      ),
    projectOpens: async () => [...opens],
    async deliver(link: string) {
      await host.links.route(link, "running");
      return { exitCode: 0, secondPid: null };
    },
    processes: async () => ({ starts: 1, pid: process.pid, browsers: 1, windows: 1 }),
    quit() {
      quitting ??= host.close();
      return quitting;
    },
  };
}

/** The installed Electron host where a CI job prepared it, the embedded host elsewhere. */
export function launchLinkDesktop(input: LinkDesktopInput, electron: boolean) {
  return electron ? installedDesktop(input) : embeddedDesktop(input);
}
export type LinkDesktop = Awaited<ReturnType<typeof launchLinkDesktop>>;
