// Live cases 14; required groups ["1.", "2.", "3.", "4.", "5.", "6.", "7.", "8.", "9.", "10.", "11.", "12.", "13.", "14."]
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Notification as Note } from "electron";
import { inspectInstancePublication } from "@kraka/environment";
import {
  buildFixtureLauncher,
  buildInterfaceDesktop,
  electronBinary,
  fixtureDaemon,
  interfaceArgs,
  interfaceEnv,
  launchInterfaceWindow,
  pairClient,
  type FixtureDaemon,
  type InterfacePlace,
  type InterfaceWindow,
} from "../fixtures/desktop/interface-window";
import { repositoryRoot } from "../fixtures/shared/repository";

type Language = "en" | "zh";
type Say = (key: string, args?: Readonly<Record<string, string | number>>) => string;
type TrayModel = {
  readonly model: {
    readonly running: readonly string[];
    readonly waiting: readonly { readonly threadId: string; readonly state: string }[];
    readonly rounds: number;
  };
  readonly tray: {
    readonly visible: boolean;
    readonly items: readonly { readonly kind: string; readonly label: string }[];
  } | null;
  readonly background: boolean;
  readonly suspended: boolean;
};
type Shown = { readonly title: string; readonly body: string; readonly silent: boolean };

let scratch = "";
let build = "";
let launcher = "";
let control = "";
let environmentId = "";
let daemon: FixtureDaemon | undefined;
let window: InterfaceWindow | undefined;
let current: Page | undefined;
let stoppedBeforeLaunch = false;
let say: Say = () => {
  throw Error("The interface text is not loaded");
};
let finished = 0;
const shots = process.env.KRAKA_DESKTOP_SHOTS;
const paceMs = 300;
const place = (): InterfacePlace => ({
  build,
  launcher,
  home: join(scratch, "home"),
  desk: join(scratch, "desk"),
  clientDir: join(scratch, "client"),
  stateDir: join(scratch, "state"),
  daemon: { interfaceDirectory: join(build, "renderer"), control, paceMs },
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
  if (!current || current.isClosed()) throw Error("No desktop window is open");
  return current;
}

function connected() {
  return page().locator('nav#sidebar [data-standing="connected"]').first();
}

async function shot(name: string) {
  if (shots === undefined || !current || current.isClosed()) return;
  await current.screenshot({ path: join(shots, `${name}.png`) });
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

async function background(): Promise<TrayModel | null> {
  return (await opened().app.evaluate(
    () => Reflect.get(globalThis, "krakaBackground") ?? null,
  )) as TrayModel | null;
}

async function windowCount(): Promise<number> {
  return opened().app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
}

async function closeWindows() {
  await opened().app.evaluate(({ BrowserWindow }) => {
    for (const each of BrowserWindow.getAllWindows()) each.close();
  });
  await until(windowCount, (count) => count === 0);
}

async function reopened(reopen: () => Promise<unknown>) {
  const app = opened().app;
  const next = app.waitForEvent("window", { timeout: 30_000 });
  await reopen();
  current = await next;
  current.setDefaultTimeout(20_000);
  await current.locator("#root > *").first().waitFor({ timeout: 60_000 });
  return current;
}

async function launch() {
  window = await launchInterfaceWindow(place());
  current = window.page;
  daemon?.close();
  daemon = await fixtureDaemon(control);
}

async function begin(scenario: string, text: string) {
  const model = served().models[scenario];
  if (model === undefined) throw Error(`No replay model for ${scenario}`);
  const reply = (await page().evaluate(
    (request) =>
      (
        Reflect.get(globalThis, "kraka") as {
          work: { request(message: unknown): Promise<unknown> };
        }
      ).work.request(request),
    {
      kind: "rpc",
      method: "thread.start",
      payload: {
        projectId: served().projectId,
        worktreeId: null,
        instanceId: served().instanceId,
        model: { id: model, options: {} },
        content: { text, references: [], attachments: [] },
      },
    },
  )) as {
    readonly kind: string;
    readonly value?: { readonly kind: string; readonly result?: { readonly threadId?: string } };
  };
  const threadId = reply.value?.result?.threadId;
  if (reply.kind !== "done" || reply.value?.kind !== "accepted" || threadId === undefined)
    throw Error(`The conversation did not start: ${JSON.stringify(reply)}`);
  return threadId;
}

async function shownNotes(): Promise<Shown[]> {
  return opened().app.evaluate(() =>
    (Reflect.get(globalThis, "shownNotes") as Note[]).map((note) => ({
      title: note.title,
      body: note.body,
      silent: note.silent,
    })),
  ) as Promise<Shown[]>;
}

async function settingsFile() {
  return JSON.parse(await readFile(join(place().desk, "meta", "settings.json"), "utf8")) as Record<
    string,
    unknown
  >;
}

beforeAll(async () => {
  const texts = (await import(
    join(repositoryRoot, "packages/interface-core/src/text/texts.ts")
  )) as {
    readonly sayIn: (language: Language) => Say;
  };
  scratch = await realpath(await mkdtemp(join(tmpdir(), "kraka-desktop-interface-")));
  control = join(
    process.platform === "win32" ? scratch : "/tmp",
    `kraka-fixture-${crypto.randomUUID().slice(0, 8)}.sock`,
  );
  if (shots !== undefined) await mkdir(shots, { recursive: true });
  const [built, compiled] = await Promise.all([
    buildInterfaceDesktop(join(scratch, "build")),
    buildFixtureLauncher(join(scratch, "bin")),
  ]);
  build = built;
  launcher = compiled;
  stoppedBeforeLaunch = (await inspectInstancePublication(place().stateDir)) === "stopped";
  await launch();
  const staging = join(scratch, "client-staging");
  environmentId = (await pairClient(served(), staging)).id;
  await rename(staging, place().clientDir);
  await page().evaluate(() =>
    (
      Reflect.get(globalThis, "kraka") as { work: { request(message: unknown): Promise<unknown> } }
    ).work.request({ kind: "retry" }),
  );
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
      const left = daemon;
      await left?.shutdown();
      left?.close();
      if (left) {
        await until(
          () => [left.daemonPid, left.launcherPid].filter(alive),
          (pending) => pending.length === 0,
          20_000,
        ).catch(() => undefined);
        for (const pid of [left.daemonPid, left.launcherPid])
          if (alive(pid)) process.kill(pid, "SIGKILL");
      }
    } finally {
      await rm(control, { force: true });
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

  test("2. opening the app with no daemon running starts one through the launcher and connects", async () => {
    expect(stoppedBeforeLaunch).toBe(true);
    await connected().waitFor({ timeout: 90_000 });
    expect(served().restarted).toBe(false);
    expect(alive(served().daemonPid)).toBe(true);
    const observed = await inspectInstancePublication(place().stateDir);
    expect(typeof observed === "string" ? observed : observed.pid).toBe(served().daemonPid);
    expect(served().launcherPid).not.toBe(opened().pid);
    await shot("02-started-and-connected");
  }, 120_000);

  test("3. the thread list appears through the main-process link", async () => {
    const rows = page().locator("nav#sidebar [data-thread]");
    await until(
      () => rows.count(),
      (count) => count >= Object.keys(served().threads).length,
      30_000,
    );
    await page().locator(`nav#sidebar [data-thread="${served().threadId}"]`).waitFor();
    await shot("03-thread-list");
  }, 90_000);

  test("4. opening a thread shows its history", async () => {
    await openThread(threadOf("conversation"));
    await page().getByText("Saved the flag color cobalt.").first().waitFor();
    await page().getByText("Save the flag color cobalt.").first().waitFor();
  }, 60_000);

  test("5. a follow-up streams replayed text until the round ends", async () => {
    await send("Which flag color did we save?");
    await page().getByText("The flag was cobalt.").first().waitFor({ timeout: 30_000 });
    await page().getByText(say("say.ask.review")).first().waitFor({ timeout: 30_000 });
  }, 90_000);

  test("6. an approval is granted from the window", async () => {
    await openThread(threadOf("approval-turn"));
    const approve = page().getByRole("button", {
      name: new RegExp(`^${escaped(say("act.tl.approve"))}`),
    });
    await approve.first().waitFor({ timeout: 30_000 });
    await approve.first().click();
    await page().getByText("The marker was coral.").first().waitFor({ timeout: 30_000 });
  }, 90_000);

  test("7. the usage page and settings open", async () => {
    await navigate("/settings/usage");
    await page().getByText(say("say.usage.period.day")).first().waitFor({ timeout: 30_000 });
    await page().waitForTimeout(1_000);
    expect(await page().getByText(say("say.usage.failed")).count()).toBe(0);
    await navigate("/settings/appearance");
    await until(
      () => new URL(page().url()).pathname,
      (path) => path === "/settings/appearance",
    );
  }, 60_000);

  test("8. adding a local folder goes through the native dialog and adds the project", async () => {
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
  }, 90_000);

  test("9. a second launch focuses the first window and opens a thread link in it", async () => {
    await opened().app.evaluate(({ BrowserWindow }) => {
      for (const each of BrowserWindow.getAllWindows()) each.hide();
    });
    const target = threadOf("conversation");
    const second = Bun.spawn(
      [electronBinary(), ...interfaceArgs(build, `kraka://thread/${environmentId}/${target}`)],
      { env: interfaceEnv(place()), stdin: "ignore", stdout: "ignore", stderr: "ignore" },
    );
    const code = await Promise.race([second.exited, Bun.sleep(30_000).then(() => "running")]);
    if (code === "running") second.kill("SIGKILL");
    expect(code).toBe(0);
    expect(
      await until(
        () =>
          opened().app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().some((each) => each.isVisible()),
          ),
        (visible) => visible,
      ),
    ).toBe(true);
    await page().waitForURL(`**/c/${target}`, { timeout: 30_000 });
    await page().getByText("Saved the flag color cobalt.").first().waitFor();
    await shot("09-second-launch-focused");
  }, 90_000);

  test("10. closing the window with held rounds keeps the app in the background with the right counts and reopens", async () => {
    await until(background, (seen) => (seen?.model.running.length ?? 0) > 0, 30_000);
    await closeWindows();
    const seen = await until(background, (now) => now?.tray?.visible === true, 30_000);
    expect(alive(opened().pid)).toBe(true);
    expect(seen?.background).toBe(true);
    expect(seen?.model.running).toContain(threadOf("long-turn"));
    expect(seen?.model.waiting.map((row) => row.threadId)).toContain(threadOf("question-task"));
    const labels = seen?.tray?.items.map((item) => item.label) ?? [];
    const running = seen?.model.running.length ?? 0;
    const waiting = seen?.model.waiting.length ?? 0;
    const counted = (count: number) => new RegExp(`(^|\\D)${String(count)}(\\D|$)`);
    expect(labels.filter((label) => counted(running).test(label)).length).toBeGreaterThan(0);
    expect(labels.filter((label) => counted(waiting).test(label)).length).toBeGreaterThan(0);
    expect(seen?.tray?.items.map((item) => item.kind)).toEqual(
      expect.arrayContaining(["status", "thread", "open", "quit"]),
    );
    await reopened(() => opened().app.evaluate(({ app }) => app.emit("activate")));
    const after = await until(background, (now) => now?.tray?.visible === false);
    expect(after?.background).toBe(false);
    await connected().waitFor({ timeout: 60_000 });
    await shot("10-reopened");
  }, 120_000);

  test("11. a conversation that asks for approval while the window is hidden or closed raises a native notification that opens it", async () => {
    await page().evaluate(async () => {
      const bridge = Reflect.get(globalThis, "kraka") as {
        open(): Promise<{ behavior: Record<string, unknown> }>;
        setBehavior(behavior: Record<string, unknown>): Promise<unknown>;
      };
      const { behavior } = await bridge.open();
      await bridge.setBehavior({ ...behavior, notify: "banner" });
    });
    await opened().app.evaluate(({ Notification }) => {
      const shown: Note[] = [];
      Reflect.set(globalThis, "shownNotes", shown);
      Notification.prototype.show = function show(this: Note) {
        shown.push(this);
      };
    });
    const hidden = await begin("approval-turn", "Run the marker command after approval.");
    await opened().app.evaluate(({ BrowserWindow }) => {
      for (const each of BrowserWindow.getAllWindows()) each.hide();
    });
    const whileHidden = await until(shownNotes, (seen) => seen.length > 0, 30_000);
    expect(whileHidden[0]?.body).toBe(say("say.threads.state.approval"));
    expect((await background())?.model.waiting.map((row) => row.threadId)).toContain(hidden);
    await opened().app.evaluate(({ BrowserWindow }) => {
      for (const each of BrowserWindow.getAllWindows()) each.show();
    });
    const asking = await begin("approval-turn", "Run the marker command after approval.");
    await closeWindows();
    expect((await background())?.background).toBe(true);
    const notes = await until(shownNotes, (seen) => seen.length > whileHidden.length, 30_000);
    const fromShell = notes.at(-1);
    expect(fromShell?.body).toBe(say("say.threads.state.approval"));
    expect(fromShell?.silent).toBe(true);
    expect((await background())?.model.waiting.map((row) => row.threadId)).toContain(asking);
    await reopened(() =>
      opened().app.evaluate(() => {
        (Reflect.get(globalThis, "shownNotes") as Note[]).at(-1)?.emit("click");
      }),
    );
    await page().waitForURL(`**/c/${asking}`, { timeout: 30_000 });
    await page()
      .getByRole("button", { name: new RegExp(`^${escaped(say("act.tl.approve"))}`) })
      .first()
      .waitFor({ timeout: 30_000 });
    await shot("11-notification-opened-approval");
  }, 120_000);

  test("12. quitting with running work asks once, leaves the work running in the detached daemon and remembers the choice", async () => {
    const mockDialog = (response: number) =>
      opened().app.evaluate(({ dialog }, answer) => {
        const asked: unknown[] = [];
        Reflect.set(globalThis, "quitAsked", asked);
        dialog.showMessageBox = (async (...args: unknown[]) => {
          asked.push(args.at(-1));
          return { response: answer, checkboxChecked: false };
        }) as typeof dialog.showMessageBox;
      }, response);
    const quitAndWait = async () => {
      const pid = opened().pid;
      await opened()
        .app.evaluate(({ app }) => {
          setTimeout(() => app.quit(), 50);
          return (Reflect.get(globalThis, "quitAsked") as unknown[]).length;
        })
        .catch(() => undefined);
      await until(
        () => alive(pid),
        (running) => !running,
        30_000,
      );
      await opened().quit();
      window = undefined;
    };
    const running = await until(background, (now) => (now?.model.rounds ?? 0) > 0, 30_000);
    expect(running?.model.rounds).toBeGreaterThan(0);
    await mockDialog(0);
    const before = served();
    await quitAndWait();
    expect((await settingsFile())["quit"]).toBe("keep");
    expect(alive(before.daemonPid)).toBe(true);
    expect(alive(before.launcherPid)).toBe(true);
    await launch();
    await connected().waitFor({ timeout: 90_000 });
    expect(served().daemonPid).toBe(before.daemonPid);
    const kept = await until(background, (now) => (now?.model.rounds ?? 0) > 0, 30_000);
    expect(kept?.model.running).toContain(threadOf("long-turn"));
    await shot("12-relaunched-work-kept");
    await mockDialog(1);
    await quitAndWait();
    expect((await settingsFile())["quit"]).toBe("keep");
    expect(alive(before.daemonPid)).toBe(true);
    const saved = await settingsFile();
    await writeFile(
      join(place().desk, "meta", "settings.json"),
      `${JSON.stringify({ ...saved, quit: "stop" }, null, 2)}\n`,
    );
    await launch();
    await connected().waitFor({ timeout: 90_000 });
    expect(served().daemonPid).toBe(before.daemonPid);
  }, 300_000);

  test("13. a stopped daemon shows reconnecting over cached content and the app starts it again", async () => {
    await navigate(`/c/${threadOf("conversation")}`);
    await page().getByText("Saved the flag color cobalt.").first().waitFor({ timeout: 30_000 });
    const old = served();
    await old.kill();
    await page()
      .getByText(
        new RegExp(
          `${escaped(say("say.conn.reconnecting_now"))}|${escaped(before("say.conn.reconnecting", { seconds: "" }))}|${escaped(say("err.daemon.not_running"))}|${escaped(say("err.daemon.unresponsive"))}`,
        ),
      )
      .first()
      .waitFor({ timeout: 30_000 });
    expect(await page().getByText("Saved the flag color cobalt.").count()).toBeGreaterThan(0);
    await shot("13-reconnecting-cached");
    old.close();
    daemon = await fixtureDaemon(control);
    expect(daemon.restarted).toBe(true);
    expect(daemon.daemonPid).not.toBe(old.daemonPid);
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
    await shot("13-recovered");
  }, 180_000);

  test("14. quitting with the remembered stop choice stops the rounds without asking, and nothing is left behind", async () => {
    await opened().app.evaluate(({ dialog }) => {
      const asked: unknown[] = [];
      Reflect.set(globalThis, "quitAsked", asked);
      dialog.showMessageBox = (async (...args: unknown[]) => {
        asked.push(args.at(-1));
        return { response: 2, checkboxChecked: false };
      }) as typeof dialog.showMessageBox;
    });
    const asking = await begin("approval-turn", "Run the marker command after approval.");
    await until(
      background,
      (now) =>
        (now?.model.waiting ?? []).some((row) => row.threadId === asking) &&
        (now?.model.rounds ?? 0) > 0,
      30_000,
    );
    const app = opened().app;
    const pids = await app.evaluate(({ app }) => [
      process.pid,
      ...app.getAppMetrics().map((metric) => metric.pid),
    ]);
    expect(pids.length).toBeGreaterThan(2);
    const asked = await app.evaluate(({ app }) => {
      setTimeout(() => app.quit(), 50);
      return (Reflect.get(globalThis, "quitAsked") as unknown[]).length;
    });
    expect(asked).toBe(0);
    expect(
      await until(
        () => pids.filter(alive),
        (pending) => pending.length === 0,
        40_000,
      ),
    ).toEqual([]);
    await opened().quit();
    window = undefined;
    const left = served();
    expect(alive(left.daemonPid)).toBe(true);
    await launch();
    await connected().waitFor({ timeout: 90_000 });
    const after = await until(
      background,
      (now) =>
        now !== null &&
        !now.model.running.includes(asking) &&
        !now.model.waiting.some((row) => row.threadId === asking && row.state === "approval"),
      30_000,
    );
    expect(after?.model.running).not.toContain(asking);
    await shot("14-rounds-stopped");
    await opened().app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 2, checkboxChecked: false })) as never;
    });
    const last = await opened().app.evaluate(({ app }) => [
      process.pid,
      ...app.getAppMetrics().map((metric) => metric.pid),
    ]);
    await opened()
      .app.evaluate(({ app }) => {
        setTimeout(() => app.quit(), 50);
      })
      .catch(() => undefined);
    await until(
      () => last.filter(alive),
      (pending) => pending.length === 0,
      40_000,
    );
    await opened().quit();
    window = undefined;
    const final = served();
    await final.shutdown();
    final.close();
    daemon = undefined;
    expect(
      await until(
        () => [final.daemonPid, final.launcherPid].filter(alive),
        (pending) => pending.length === 0,
        30_000,
      ),
    ).toEqual([]);
    expect(await inspectInstancePublication(place().stateDir)).toBe("stopped");
    expect(existsSync(join(place().home, "Library", "LaunchAgents"))).toBe(false);
  }, 240_000);
});
