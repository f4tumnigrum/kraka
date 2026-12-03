// Live cases 9; required groups ["1.", "2.", "3.", "4.", "5.", "6.", "7.", "8.", "9."]
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import {
  buildFixtureLauncher,
  buildInterfaceDesktop,
  launchInterfaceWindow,
  pairClient,
  publishSocket,
  type InterfaceWindow,
} from "../fixtures/desktop/interface-window";
import { repositoryRoot } from "../fixtures/shared/repository";
import { startWebDaemon } from "../fixtures/web/web-daemon-client";

type Daemon = Awaited<ReturnType<typeof startWebDaemon>>;
type Language = "en" | "zh";
type Say = (key: string, args?: Readonly<Record<string, string | number>>) => string;

let scratch = "";
let build = "";
let launcher = "";
let daemon: Daemon | undefined;
let window: InterfaceWindow | undefined;
let say: Say = () => {
  throw Error("The interface text is not loaded");
};
let finished = 0;
const shots = process.env.KRAKA_DESKTOP_SHOTS;
const place = () => ({
  home: join(scratch, "home"),
  desk: join(scratch, "desk"),
  clientDir: join(scratch, "client"),
  stateDir: join(scratch, "state"),
});

const sealedProbe = `async (port) => {
  const violations = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    violations.push(event.violatedDirective);
  });
  const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  const fetched = await fetch("http://127.0.0.1:" + port + "/").then(
    () => "answered",
    (error) => (error instanceof Error ? error.name : "failed"),
  );
  const socket = await new Promise((resolve) => {
    try {
      const ws = new WebSocket("ws://127.0.0.1:" + port + "/ws");
      ws.onopen = () => {
        ws.close();
        resolve("open");
      };
      ws.onerror = () => resolve("error");
      setTimeout(() => resolve(ws.readyState === WebSocket.OPEN ? "open" : "pending"), 3000);
    } catch (error) {
      resolve(error instanceof Error ? error.name : "thrown");
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const bridge = globalThis.kraka;
  const shapes = [];
  for (const [name, value] of Object.entries(bridge)) {
    if (typeof value === "function") continue;
    if (typeof value === "object" && value !== null && Object.isFrozen(value)) {
      for (const [inner, leaf] of Object.entries(value))
        if (typeof leaf !== "function") shapes.push(name + "." + inner + ":" + typeof leaf);
      continue;
    }
    shapes.push(name + ":" + typeof value);
  }
  return {
    meta: meta ? meta.getAttribute("content") : null,
    fetched,
    socket,
    violations,
    shapes,
    frozen: Object.isFrozen(bridge),
    names: Object.keys(bridge).length,
    globals: ["require", "process", "ipcRenderer", "Buffer", "desktop"].filter((name) =>
      Reflect.has(globalThis, name),
    ),
  };
}`;

function escaped(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function before(key: string, args: Readonly<Record<string, string>>) {
  const marker = "\u0000";
  const filled = Object.fromEntries(Object.keys(args).map((name) => [name, marker]));
  return say(key, filled).split(marker)[0] ?? "";
}

function served() {
  if (!daemon) throw Error("The replay daemon is not running");
  return daemon;
}

function opened() {
  if (!window) throw Error("The desktop window is not open");
  return window;
}

function page(): Page {
  return opened().page;
}

function connected() {
  return page()
    .getByText(
      new RegExp(`${escaped(say("say.conn.local"))}.*${escaped(say("say.conn.connected"))}`),
    )
    .first();
}

async function shot(name: string) {
  if (shots === undefined || !window) return;
  await page().screenshot({ path: join(shots, `${name}.png`) });
}

async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean, ms = 20_000) {
  const end = Date.now() + ms;
  let value = await read();
  while (!done(value)) {
    if (Date.now() > end) throw Error(`Timed out waiting, last saw ${JSON.stringify(value)}`);
    await Bun.sleep(100);
    value = await read();
  }
  return value;
}

function threadOf(scenario: string) {
  const id = served().threads[scenario];
  if (id === undefined) throw Error(`No seeded ${scenario} thread`);
  return id;
}

async function openThread(id: string) {
  const row = page().locator(`nav#sidebar [data-thread="${id}"] a`).first();
  await row.waitFor();
  await row.dispatchEvent("click");
  await page().waitForURL(`**/c/${id}`);
}

async function navigate(path: string) {
  await page().evaluate(
    `history.pushState(null, "", ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent("popstate"))`,
  );
}

function composer() {
  return page().getByRole("textbox", { name: say("say.composer.label") });
}

async function send(text: string) {
  await composer().click();
  await page().keyboard.type(text);
  await page().keyboard.press("Enter");
  await until(
    () => composer().inputValue(),
    (value) => !value.includes(text),
  );
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}

async function startDaemon(port?: number) {
  const stateDir = place().stateDir;
  const started = await startWebDaemon({
    interfaceDirectory: join(build, "renderer"),
    stateDir,
    paceMs: 40,
    ...(port === undefined ? {} : { port }),
  });
  await publishSocket(started);
  return started;
}

beforeAll(async () => {
  const texts = (await import(
    join(repositoryRoot, "packages/interface-core/src/text/texts.ts")
  )) as {
    readonly sayIn: (language: Language) => Say;
  };
  scratch = await realpath(await mkdtemp(join(tmpdir(), "kraka-desktop-interface-")));
  if (shots !== undefined) await mkdir(shots, { recursive: true });
  const [built, compiled] = await Promise.all([
    buildInterfaceDesktop(join(scratch, "build")),
    buildFixtureLauncher(join(scratch, "bin")),
  ]);
  build = built;
  launcher = compiled;
  daemon = await startDaemon();
  await pairClient(daemon, place().clientDir);
  window = await launchInterfaceWindow({ build, launcher, ...place() });
  const opening = (await page().evaluate(() => Reflect.get(globalThis, "kraka").open())) as {
    readonly info: { readonly language: { readonly language: string } };
  };
  say = texts.sayIn(opening.info.language.language === "zh" ? "zh" : "en");
}, 300_000);

afterEach(async () => {
  finished += 1;
  await shot(`${String(finished).padStart(2, "0")}-after`).catch(() => undefined);
}, 30_000);

afterAll(async () => {
  try {
    await window?.quit();
  } finally {
    try {
      await daemon?.stop();
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
  }
}, 90_000);

describe("the desktop interface window in Electron against a replay daemon", () => {
  test("1. the sealed page keeps its policy, refuses renderer network access and exposes only functions", async () => {
    const policy = await opened().app.evaluate(async ({ session }) => {
      const response = await session.fromPartition("kraka-app").fetch("kraka-app://ui/index.html");
      return {
        status: response.status,
        header: response.headers.get("content-security-policy") ?? "",
      };
    });
    expect(policy.status).toBe(200);
    expect(policy.header).toContain("connect-src 'none'");
    expect(policy.header).toContain("default-src 'none'");
    const port = new URL(served().origin).port;
    const probe = (await page().evaluate(`(${sealedProbe})(${JSON.stringify(port)})`)) as {
      readonly meta: string | null;
      readonly fetched: string;
      readonly socket: string;
      readonly violations: string[];
      readonly shapes: string[];
      readonly frozen: boolean;
      readonly names: number;
      readonly globals: string[];
    };
    if (probe.meta !== null) expect(probe.meta).toContain("connect-src 'none'");
    expect(probe.fetched).not.toBe("answered");
    expect(probe.socket).not.toBe("open");
    expect(probe.violations).toContain("connect-src");
    expect(probe.shapes).toEqual([]);
    expect(probe.frozen).toBe(true);
    expect(probe.names).toBeGreaterThan(10);
    expect(probe.globals).toEqual([]);
  }, 60_000);

  test("2. the thread list appears through the main-process link", async () => {
    await connected().waitFor({ timeout: 60_000 });
    const rows = page().locator("nav#sidebar [data-thread]");
    await until(
      () => rows.count(),
      (count) => count >= Object.keys(served().threads).length,
      30_000,
    );
    await page().locator(`nav#sidebar [data-thread="${served().threadId}"]`).waitFor();
    await shot("02-thread-list");
  }, 90_000);

  test("3. opening a thread shows its history", async () => {
    await openThread(threadOf("conversation"));
    await page().getByText("Saved the flag color cobalt.").first().waitFor();
    await page().getByText("Save the flag color cobalt.").first().waitFor();
    await shot("03-thread-history");
  }, 60_000);

  test("4. a follow-up streams replayed text until the round ends", async () => {
    await send("Which flag color did we save?");
    await page().getByText("The flag was cobalt.").first().waitFor({ timeout: 30_000 });
    await page().getByText(say("say.ask.review")).first().waitFor({ timeout: 30_000 });
    await shot("04-follow-up-streamed");
  }, 90_000);

  test("5. an approval is granted from the window", async () => {
    await openThread(threadOf("approval-turn"));
    const approve = page().getByRole("button", {
      name: new RegExp(`^${escaped(say("act.tl.approve"))}`),
    });
    await approve.first().waitFor({ timeout: 30_000 });
    await shot("05-approval-asked");
    await approve.first().click();
    await page().getByText("The marker was coral.").first().waitFor({ timeout: 30_000 });
    await shot("05-approval-granted");
  }, 90_000);

  test("6. the usage page and settings open", async () => {
    await navigate("/settings/usage");
    await page().getByText(say("say.usage.period.day")).first().waitFor({ timeout: 30_000 });
    await page().waitForTimeout(1_000);
    expect(await page().getByText(say("say.usage.failed")).count()).toBe(0);
    await shot("06-usage");
    await navigate("/settings/appearance");
    await until(
      () => new URL(page().url()).pathname,
      (path) => path === "/settings/appearance",
    );
    await page().waitForTimeout(500);
    await shot("06-settings");
  }, 60_000);

  test("7. adding a local folder goes through the native dialog and adds the project", async () => {
    const folder = join(scratch, "picked", "desktop-picked");
    await mkdir(folder, { recursive: true });
    await opened().app.evaluate(({ dialog }, chosen) => {
      const calls: unknown[] = [];
      Reflect.set(globalThis, "folderDialogCalls", calls);
      dialog.showOpenDialog = (async (...args: unknown[]) => {
        calls.push(args.at(-1));
        return { canceled: false, filePaths: [chosen] };
      }) as typeof dialog.showOpenDialog;
    }, folder);
    await navigate("/new");
    await page().getByTestId("start").waitFor();
    const palette = page().locator('[data-slot="palette"]');
    const label = say("act.cmd.project.add");
    const clicked = await opened().app.evaluate(({ BrowserWindow, Menu }, label) => {
      const owner = BrowserWindow.getAllWindows()[0];
      const search = (items: Electron.MenuItem[]): Electron.MenuItem | null => {
        for (const item of items) {
          if (item.label === label) return item;
          const inner = item.submenu ? search(item.submenu.items) : null;
          if (inner) return inner;
        }
        return null;
      };
      const item = search(Menu.getApplicationMenu()?.items ?? []);
      if (!item || !owner) return false;
      item.click(undefined, owner, owner.webContents);
      return true;
    }, label);
    expect(clicked).toBe(true);
    await palette.first().waitFor();
    await shot("07-add-project-palette");
    await palette.getByRole("option", { name: say("say.addp.source.local") }).click();
    await page().waitForURL(/\/new\/[^/]+$/, { timeout: 30_000 });
    await page()
      .locator('[data-slot="start-heading"]')
      .getByText("desktop-picked")
      .waitFor({ timeout: 30_000 });
    const calls = await opened().app.evaluate(
      () => (Reflect.get(globalThis, "folderDialogCalls") as unknown[]).length,
    );
    expect(calls).toBe(1);
    await shot("07-local-folder-added");
  }, 90_000);

  test("8. a stopped daemon shows reconnecting over cached content and a restart recovers", async () => {
    await openThread(threadOf("conversation"));
    await page().getByText("Saved the flag color cobalt.").first().waitFor();
    const old = served();
    const port = Number(new URL(old.origin).port);
    await old.kill();
    daemon = undefined;
    await page()
      .getByText(
        new RegExp(
          `${escaped(say("say.conn.reconnecting_now"))}|${escaped(before("say.conn.reconnecting", { seconds: "" }))}|${escaped(say("err.daemon.not_running"))}|${escaped(say("err.daemon.unresponsive"))}`,
        ),
      )
      .first()
      .waitFor({ timeout: 30_000 });
    expect(await page().getByText("Saved the flag color cobalt.").count()).toBeGreaterThan(0);
    await shot("08-reconnecting-cached");
    daemon = await startDaemon(port);
    expect(daemon.restarted).toBe(true);
    await connected().waitFor({ timeout: 90_000 });
    const after = "Which flag color did we save after the restart?";
    await send(after);
    await page().getByText(after).first().waitFor({ timeout: 30_000 });
    await page()
      .getByText(after)
      .first()
      .locator("xpath=following::*[contains(normalize-space(.), 'flag') and not(*)]")
      .first()
      .waitFor({ timeout: 30_000 });
    await shot("08-recovered");
  }, 180_000);

  test("9. quitting leaves no stray processes", async () => {
    const app = opened().app;
    const pids = await app.evaluate(({ app }) => [
      process.pid,
      ...app.getAppMetrics().map((metric) => metric.pid),
    ]);
    expect(pids.length).toBeGreaterThan(2);
    await opened().quit();
    window = undefined;
    const left = await until(
      () => pids.filter(alive),
      (pending) => pending.length === 0,
      20_000,
    );
    expect(left).toEqual([]);
    expect(existsSync(join(place().home, "Library", "LaunchAgents"))).toBe(false);
  }, 60_000);
});
