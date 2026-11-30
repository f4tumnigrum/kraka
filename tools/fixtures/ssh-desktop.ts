import { once, type EventEmitter } from "node:events";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { _electron } from "playwright";
import * as v from "valibot";
import type { EnvironmentId, RouteId, ThreadId } from "@kraka/protocol";
import type { InstalledThread } from "../../packages/client-runtime/hosts/native-thread";
import { openDesktopProfile } from "../../packages/desktop/src/profile";
import { savedRoutes } from "../../packages/desktop/src/saved-routes";
import { installedRecord } from "./handoff-host";
import { within } from "./replay-process";
import { Journal } from "./route-network";

/** A private host observation: IDs, counts and sanitized diagnostics. */
export type HostObservation = { kind: string; [key: string]: unknown };
type Match = Record<string, string | number>;
const matches = (record: HostObservation, match: Match) =>
  Object.entries(match).every(([key, value]) => record[key] === value);
const observationMs = 40000;

export type SshDesktopInput = {
  installPrefix: string;
  profileDir: string;
  stateDir: string;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  sshConfig: string;
};

/**
 * The installed Electron desktop, with the test subscribed to main's private observations before
 * any bridge call. Electron runs only in CI.
 */
async function installedDesktop(input: SshDesktopInput) {
  const { installPrefix, environmentId, threadId } = input;
  const executable = join(
    installPrefix,
    "electron",
    (await readFile(join(installPrefix, "electron-path"), "utf8")).trim(),
  );
  await access(executable);
  const app = await _electron.launch({
    executablePath: executable,
    args: [
      ...(process.platform === "linux" ? ["--disable-setuid-sandbox"] : []),
      "--user-data-dir=" + input.profileDir,
      "--state-dir=" + input.stateDir,
      "--environment-id=" + environmentId,
      "--thread-id=" + threadId,
      "--ssh-config=" + input.sshConfig,
      join(installPrefix, "desktop"),
    ],
    timeout: 30000,
  });
  const processHandle = app.process();
  const exit =
    processHandle.exitCode !== null
      ? Promise.resolve()
      : once(processHandle, "exit").then(() => {});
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
    await app.evaluate(({ app }) => {
      const records: unknown[] = [];
      Reflect.set(globalThis, "krakaHostObservations", records);
      (app as unknown as EventEmitter).on("kraka:host-observation", (record: unknown) =>
        records.push(record),
      );
    });
    const page = await app.firstWindow();
    await page.waitForLoadState();
    const runtime = await app.evaluate(() => ({
      kind: "electron" as const,
      pid: process.pid,
      electron: process.versions.electron,
      chromium: process.versions.chrome,
    }));
    if (runtime.electron !== "38.0.0" || runtime.chromium !== "140.0.7339.41")
      throw Error("Installed desktop identity mismatch");
    return {
      runtime,
      connect: (routeId: RouteId): Promise<"ready" | "unavailable"> =>
        page.evaluate((request) => Reflect.get(globalThis, "desktop").connectRoute(request), {
          environmentId,
          routeId,
        }),
      /** The page's whole view of the bridge for one saved route. */
      bridged: (routeId: RouteId): Promise<unknown> =>
        page.evaluate(
          async (request) => ({
            methods: Object.keys(Reflect.get(globalThis, "desktop")).sort(),
            result: await Reflect.get(globalThis, "desktop").connectRoute(request),
          }),
          { environmentId, routeId },
        ),
      count: (): Promise<number> =>
        app.evaluate((): number => Reflect.get(globalThis, "krakaHostObservations").length),
      until: (match: Match, since = 0) =>
        within(
          app.evaluate(
            ({ app }, { match, since }) =>
              new Promise<{ record: HostObservation; count: number }>((resolve) => {
                const records: HostObservation[] = Reflect.get(globalThis, "krakaHostObservations");
                const fits = (record: HostObservation) =>
                  Object.entries(match).every(([key, value]) => record[key] === value);
                const found = records.slice(since).find(fits);
                if (found) return resolve({ record: found, count: records.length });
                // The typed overloads of `app.on` list Electron's own events only.
                const bus = app as unknown as EventEmitter;
                const listen = (record: HostObservation) => {
                  if (!fits(record)) return;
                  bus.off("kraka:host-observation", listen);
                  resolve({ record, count: records.length });
                };
                bus.on("kraka:host-observation", listen);
              }),
            { match, since },
          ),
          observationMs,
          "Host observation " + JSON.stringify(match),
        ),
      async installed(excluding: string[] = []) {
        return v.parse(
          installedRecord,
          await within(
            page.evaluate(
              `new Promise((resolve) => {
                const output = document.querySelector("output");
                const check = () => {
                  const record = output.dataset.installed && JSON.parse(output.dataset.installed);
                  if (!record || record.threadId !== ${JSON.stringify(threadId)}) return;
                  if (${JSON.stringify(excluding)}.includes(record.connectionId)) return;
                  output.removeEventListener("installed", check);
                  resolve(record);
                };
                output.addEventListener("installed", check);
                check();
              })`,
            ),
            observationMs,
            "Installed desktop thread",
          ),
        );
      },
      quit,
    };
  } catch (error) {
    await quit().catch(() => {});
    throw error;
  }
}

/**
 * The local equivalent: the same main-process composition without the Electron shell, which may
 * not run outside CI. It has no window and no IPC, so the page-facing checks stay with CI.
 */
async function embeddedDesktop(input: SshDesktopInput) {
  const { environmentId, threadId } = input;
  const profile = await openDesktopProfile(input.profileDir, environmentId, threadId);
  const records = new Journal<HostObservation>();
  const installs = new Journal<InstalledThread>();
  const routes = savedRoutes({
    environmentId,
    threadId,
    profile,
    sshConfig: input.sshConfig,
    observed: (record) => records.push(record as HostObservation),
    installed(record) {
      if (record) installs.push(record);
    },
  });
  let quitting: Promise<void> | undefined;
  return {
    runtime: { kind: "embedded" as const, pid: process.pid },
    connect: (routeId: RouteId) => routes.connect(routeId),
    bridged: async (routeId: RouteId): Promise<unknown> => ({
      result: await routes.connect(routeId),
    }),
    count: async () => records.items.length,
    async until(match: Match, since = 0) {
      const record = await records.until((item) => matches(item, match), since, observationMs);
      return { record, count: records.items.length };
    },
    installed: (excluding: string[] = []) =>
      installs.until(
        (record) => record.threadId === threadId && !excluding.includes(record.connectionId),
        0,
        observationMs,
      ),
    quit() {
      quitting ??= routes.close().finally(() => profile.close());
      return quitting;
    },
  };
}

export function launchSshDesktop(input: SshDesktopInput) {
  return process.env.CI === "true" ? installedDesktop(input) : embeddedDesktop(input);
}
export type SshDesktop = Awaited<ReturnType<typeof launchSshDesktop>>;
