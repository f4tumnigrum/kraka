import { once, type EventEmitter } from "node:events";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { _electron } from "playwright";
import * as v from "valibot";
import type { EnvironmentId, RouteId, ThreadId } from "@kraka/protocol";
import type { InstalledThread } from "@kraka/client-runtime/native-thread";
import type { ProjectOpened } from "@kraka/desktop/testing";
import { desktopWorkHost } from "@kraka/desktop/testing";
import { installedRecord } from "./handoff-host";
import { within } from "../shared/replay-process";
import { Journal } from "../shared/journal";

export type HostObservation = { kind: string; [key: string]: unknown };
type Match = Record<string, string | number | boolean>;
const fits = (record: HostObservation, match: Match) =>
  Object.entries(match).every(([key, value]) => record[key] === value);
const observationMs = 40000;

export type LinkDesktopInput = {
  installPrefix: string;
  bin: string;
  profileDir: string;
  stateDir: string;
  runtimeDir: string;
  first: { environmentId: EnvironmentId; threadId: ThreadId } | { link: string };
};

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
      runtime.electron !== "45.5.0" ||
      runtime.chromium !== "156.0.8078.109"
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
      async installed(threadId: ThreadId, messageId?: string) {
        const deadline = performance.now() + observationMs;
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
      async projectOpens(): Promise<ProjectOpened[]> {
        return page.evaluate(
          `JSON.parse(document.querySelector("output")?.dataset.projectOpens ?? "[]")`,
        );
      },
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

export function launchLinkDesktop(input: LinkDesktopInput, electron: boolean) {
  return electron ? installedDesktop(input) : embeddedDesktop(input);
}
export type LinkDesktop = Awaited<ReturnType<typeof launchLinkDesktop>>;
