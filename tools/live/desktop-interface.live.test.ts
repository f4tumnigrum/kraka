// Live cases 26; required groups ["1.", "2.", "3.", "4.", "5.", "6.", "7.", "8.", "9.", "10.", "11.", "12.", "13.", "14.", "15.", "16.", "17.", "18.", "19.", "20.", "21.", "22.", "23.", "24.", "25.", "26."]
import { afterAll, afterEach, beforeAll, describe, expect } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { inspectInstancePublication } from "@kraka/environment";
import type { Notification as Note } from "electron";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright";
import { socketRecord } from "../fixtures/desktop/interface-launcher";
import {
  buildFixtureLauncher,
  buildInterfaceDesktop,
  electronBinary,
  type FixtureDaemon,
  fixtureDaemon,
  type InterfacePlace,
  type InterfaceWindow,
  interfaceArgs,
  interfaceEnv,
  launchInterfaceWindow,
} from "../fixtures/desktop/interface-window";
import { launchBrowser } from "../fixtures/shared/browser-selection";
import { liveCase, type Watched } from "../fixtures/shared/live-report";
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
let sayEn: Say = say;
let browser: Browser | undefined;
let launchedAt = 0;
let firstConnectMs = 0;
const applicants: BrowserContext[] = [];
let finished = 0;
let shownInvite = "";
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
      machine: "local",
      work: {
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

function headlessShell() {
  const root =
    process.env.PLAYWRIGHT_BROWSERS_PATH ??
    join(
      homedir(),
      process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright",
    );
  const glob = new Bun.Glob("chromium_headless_shell-*/*/chrome-headless-shell");
  const found = Array.from(glob.scanSync({ cwd: root, onlyFiles: true }))
    .sort()
    .at(-1);
  return found ? join(root, found) : undefined;
}

function digits(text: string) {
  return text.replace(/\D/g, "");
}

async function shotOf(target: Page, name: string) {
  if (shots === undefined || target.isClosed()) return;
  await target.screenshot({ path: join(shots, `${name}.png`) });
}

function devicesPanel() {
  return page().locator('[data-slot="devices"]');
}

function connectDialog() {
  return page().locator('[data-slot="connect-device"]');
}

async function closeConnect() {
  if (!(await connectDialog().isVisible())) return;
  const dialog = page().getByRole("dialog");
  const done = dialog.getByRole("button", { name: say("act.dev.done") });
  if (await done.isVisible()) await done.click();
  else await dialog.getByRole("button", { name: say("act.common.cancel") }).click();
  await connectDialog().waitFor({ state: "detached" });
}

async function openDevices() {
  await closeConnect();
  if (!(await devicesPanel().isVisible()))
    await page().locator('[data-slot="devices-button"]').first().click();
  await devicesPanel().waitFor();
  return devicesPanel();
}

async function closeDevices() {
  await closeConnect();
  if (!(await devicesPanel().isVisible())) return;
  await page().keyboard.press("Escape");
  await devicesPanel().waitFor({ state: "detached" });
}

async function newInvite() {
  const qr = connectDialog().locator('[data-slot="invite-qr"]');
  if (!(await qr.isVisible())) {
    const panel = await openDevices();
    await panel.getByRole("button", { name: say("act.dev.connect") }).click();
  }
  await qr.waitFor();
  expect(await qr.locator("svg, path, rect").count()).toBeGreaterThan(0);
  const shown = await qr.getAttribute("aria-label");
  if (shown === null) throw Error("The invite shows no address");
  shownInvite = shown;
  const invite = new URLSearchParams(new URL(shown).hash.slice(1));
  expect(invite.get("environmentId")).toBe(environmentId);
  expect(invite.get("inviteId")).toMatch(/^[0-9a-f-]{36}$/);
  const address = new URL("/", served().origin);
  address.hash = new URL(shown).hash.slice(1);
  return address.href;
}

type Applicant = { readonly page: Page; readonly context: BrowserContext; readonly code: string };

async function apply(address: string, label: string): Promise<Applicant> {
  if (!browser) throw Error("The browser is not running");
  const context = await browser.newContext({
    viewport: { width: 1240, height: 860 },
    locale: "en-US",
  });
  applicants.push(context);
  const applicant = await context.newPage();
  applicant.setDefaultTimeout(20_000);
  await applicant.goto(address, { waitUntil: "load" });
  await applicant.getByRole("button", { name: sayEn("act.pair.trust") }).click();
  const name = applicant.getByLabel(sayEn("say.pairx.name"));
  await name.waitFor();
  for (let tries = 0; tries < 20; tries++) {
    await name.fill(label);
    await Bun.sleep(250);
    if ((await name.inputValue()) === label) break;
  }
  expect(await name.inputValue()).toBe(label);
  await applicant.getByRole("button", { name: sayEn("act.pair.request") }).click();
  const code = digits(await applicant.locator('[data-slot="pairing-code"]').first().innerText());
  expect(code).toMatch(/^\d{6}$/);
  return { page: applicant, context, code };
}

function applicantCard(code: string) {
  return connectDialog()
    .locator('[data-slot="applicant"]')
    .filter({ hasText: new RegExp(`${code.slice(0, 3)}\\s*${code.slice(3)}`) });
}

async function ownerName(code: string) {
  const card = applicantCard(code);
  await card.waitFor({ timeout: 30_000 });
  expect(digits(await card.locator('[data-slot="pairing-code"]').innerText())).toBe(code);
  const [before = "", after = ""] = say("say.dev.wants", { name: "\u0000" }).split("\u0000");
  const line = (await card.locator("p").first().innerText()).trim();
  expect(line.startsWith(before) && line.endsWith(after)).toBe(true);
  return line.slice(before.length, line.length - after.length);
}

function deviceRow(label: string) {
  return devicesPanel().locator('[data-slot="device"]').filter({ hasText: label });
}

async function deviceAction(label: string, action: string) {
  const row = deviceRow(label);
  await row.hover();
  await row.locator('[data-slot="device-more"]').click();
  await page().getByRole("menuitem", { name: action }).click();
}

function trouble(applicant: Page) {
  return applicant.locator('[data-testid="pairing"][data-trouble]');
}

const systemWord =
  process.platform === "darwin" ? "Mac" : process.platform === "win32" ? "Windows" : "Linux";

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
  launchedAt = Date.now();
  await launch();
  const executablePath = headlessShell();
  browser = executablePath
    ? await chromium.launch({ executablePath, headless: true })
    : await launchBrowser();
  sayEn = texts.sayIn("en");
  const opening = (await page().evaluate(() => Reflect.get(globalThis, "kraka").open())) as {
    readonly info: { readonly language: { readonly language: string } };
  };
  say = texts.sayIn(opening.info.language.language === "zh" ? "zh" : "en");
}, 300_000);

afterEach(async () => {
  finished += 1;
  await shot(`${String(finished).padStart(2, "0")}-after`).catch(() => undefined);
}, 30_000);

let cleaning: Promise<void> | null = null;
function cleanUp() {
  cleaning ??= (async () => {
    try {
      for (const context of applicants.splice(0)) await context.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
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
  })();
  return cleaning;
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.once(signal, () => {
    void cleanUp().finally(() => process.exit(130));
  });

afterAll(cleanUp, 90_000);

function daemonTail() {
  try {
    return readFileSync(`${place().stateDir}-daemon.log`, "utf8")
      .split("\n")
      .filter((line) => !line.startsWith("Checkpoint boundary timing "))
      .slice(-40)
      .join("\n");
  } catch {
    return "";
  }
}

const caseOf = liveCase("desktop-interface", () => ({
  pages: [
    ...(current && !current.isClosed() ? [{ label: "window", page: current }] : []),
    ...applicants.flatMap((context, index) =>
      context.pages().map((applicant): Watched => ({ label: `browser-${index}`, page: applicant })),
    ),
  ],
  daemon: daemonTail(),
  trail: [],
}));

describe("the desktop interface window in Electron against a replay daemon", () => {
  caseOf(
    "1. the sealed page keeps its policy, refuses renderer network access and exposes only functions",
    async () => {
      const policy = await opened().app.evaluate(async ({ session }) => {
        const response = await session
          .fromPartition("kraka-app")
          .fetch("kraka-app://ui/index.html");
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
    },
    60_000,
  );

  caseOf(
    "2. opening the app with no daemon running starts one, registers itself as the owner without a prompt or a retry, and connects",
    async () => {
      expect(stoppedBeforeLaunch).toBe(true);
      await connected().waitFor({ timeout: 90_000 });
      firstConnectMs = Date.now() - launchedAt;
      const connectedAt = Date.now();
      const since = (file: string) =>
        Math.round(connectedAt - statSync(join(place().stateDir, file)).mtimeMs);
      const afterPublished = since("instance.json");
      const afterReady = since(socketRecord);
      process.stderr.write(
        `first connection: ${String(firstConnectMs)} ms after launch, ${String(afterPublished)} ms after the daemon published, ${String(afterReady)} ms after the fixture daemon was ready\n`,
      );
      expect(firstConnectMs).toBeLessThan(45_000);
      expect(afterReady).toBeLessThan(5_000);
      expect(existsSync(join(place().clientDir, "device.sqlite"))).toBe(true);
      const publication = await inspectInstancePublication(place().stateDir);
      if (typeof publication === "string") throw Error(`The daemon is ${publication}`);
      environmentId = publication.environmentId;
      expect(served().restarted).toBe(false);
      expect(alive(served().daemonPid)).toBe(true);
      const observed = await inspectInstancePublication(place().stateDir);
      expect(typeof observed === "string" ? observed : observed.pid).toBe(served().daemonPid);
      expect(served().launcherPid).not.toBe(opened().pid);
      await shot("02-started-and-connected");
    },
    120_000,
  );

  caseOf(
    "3. the thread list appears through the main-process link",
    async () => {
      const rows = page().locator("nav#sidebar [data-thread]");
      await until(
        () => rows.count(),
        (count) => count >= Object.keys(served().threads).length,
        30_000,
      );
      await page().locator(`nav#sidebar [data-thread="${served().threadId}"]`).waitFor();
      await shot("03-thread-list");
    },
    90_000,
  );

  caseOf(
    "4. opening a thread shows its history",
    async () => {
      await openThread(threadOf("conversation"));
      await page().getByText("Saved the flag color cobalt.").first().waitFor();
      await page().getByText("Save the flag color cobalt.").first().waitFor();
    },
    60_000,
  );

  caseOf(
    "5. a follow-up streams replayed text until the round ends",
    async () => {
      await send("Which flag color did we save?");
      await page()
        .locator('article[data-slot="turn"][data-state="finished"]')
        .filter({ hasText: "The flag was cobalt." })
        .first()
        .waitFor({ timeout: 30_000 });
      expect(await page().getByText(say("say.ask.review")).count()).toBe(0);
    },
    90_000,
  );

  caseOf(
    "6. an approval is granted from the window",
    async () => {
      await openThread(threadOf("approval-turn"));
      const approve = page().getByRole("button", {
        name: new RegExp(`^${escaped(say("act.tl.approve"))}`),
      });
      await approve.first().waitFor({ timeout: 30_000 });
      await approve.first().click();
      await page().getByText("The marker was coral.").first().waitFor({ timeout: 30_000 });
    },
    90_000,
  );

  caseOf(
    "7. the usage page and settings open",
    async () => {
      await navigate("/settings/usage");
      await page().getByText(say("say.usage.period.day")).first().waitFor({ timeout: 30_000 });
      await page().waitForTimeout(1_000);
      expect(await page().getByText(say("say.usage.failed")).count()).toBe(0);
      await navigate("/settings/appearance");
      await until(
        () => new URL(page().url()).pathname,
        (path) => path === "/settings/appearance",
      );
    },
    60_000,
  );

  caseOf(
    "8. adding a local folder goes through the native dialog and adds the project",
    async () => {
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
    },
    90_000,
  );

  caseOf(
    "9. a second launch focuses the first window and opens a thread link in it",
    async () => {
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
    },
    90_000,
  );

  caseOf(
    "10. closing the window with held rounds keeps the app in the background with the right counts and reopens",
    async () => {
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
    },
    120_000,
  );

  caseOf(
    "11. a conversation that asks for approval while the window is hidden or closed raises a native notification that opens it",
    async () => {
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
    },
    120_000,
  );

  caseOf(
    "12. quitting with running work asks once, leaves the work running in the detached daemon and remembers the choice",
    async () => {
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
    },
    300_000,
  );

  caseOf(
    "13. a stopped daemon shows reconnecting over cached content and the app starts it again",
    async () => {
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
      await page().getByText("Saved the flag color cobalt.").first().waitFor({ timeout: 30_000 });
      await page().getByText("Which flag color did we save?").first().waitFor({ timeout: 30_000 });
      await page().getByText("The flag was cobalt.").first().waitFor({ timeout: 30_000 });
      const after = "Which flag color did we save after the restart?";
      await send(after);
      await page().getByText(after).first().waitFor({ timeout: 30_000 });
      await page()
        .getByText(after)
        .first()
        .locator("xpath=following::*[contains(normalize-space(.), 'flag') and not(*)]")
        .first()
        .waitFor({ timeout: 30_000 });
      expect(await page().getByText("Saved the flag color cobalt.").count()).toBeGreaterThan(0);
      expect(await page().getByText("The flag was cobalt.").count()).toBeGreaterThan(0);
      await shot("13-recovered");
    },
    180_000,
  );

  caseOf(
    "14. an invite from the connect dialog is applied from a browser on the daemon's origin, both screens show the same code, and Allow connects the browser and says so",
    async () => {
      await navigate("/new");
      const address = await newInvite();
      await shot("14-invite-qr");
      const label = "Review laptop";
      const first = await apply(address, label);
      await shotOf(first.page, "14-applicant-code");
      const named = await ownerName(first.code);
      expect(named.length).toBeGreaterThan(0);
      await shot("14-owner-sees-code");
      await applicantCard(first.code)
        .getByRole("button", { name: say("act.dev.allow") })
        .click();
      await first.page
        .locator('nav#sidebar [data-standing="connected"]')
        .first()
        .waitFor({ timeout: 30_000 });
      await until(
        () => first.page.locator("nav#sidebar [data-thread]").count(),
        (count) => count > 0,
        30_000,
      );
      expect(await first.page.getByTestId("pairing").count()).toBe(0);
      await shotOf(first.page, "14-applicant-connected");
      await connectDialog()
        .getByText(say("say.dev.joined", { name: named }))
        .waitFor();
      await shot("14-owner-joined");
      await closeConnect();
      Reflect.set(globalThis, "allowedApplicant", { ...first, named });
    },
    120_000,
  );

  caseOf(
    "15. the allowed browser appears in the device list with its label and platform, is renamed, and once revoked is disconnected and asked to pair again",
    async () => {
      const first = Reflect.get(globalThis, "allowedApplicant") as Applicant & {
        readonly named: string;
      };
      const panel = await openDevices();
      const row = deviceRow(first.named);
      await row.waitFor({ timeout: 30_000 });
      expect(await row.count()).toBe(1);
      expect(await row.innerText()).toContain(systemWord);
      await shot("15-device-listed");
      await deviceAction(first.named, say("act.dev.rename"));
      const field = panel.getByRole("textbox", { name: say("act.dev.rename") });
      await field.fill("Renamed laptop");
      await field.press("Enter");
      await deviceRow("Renamed laptop").waitFor({ timeout: 30_000 });
      expect(await deviceRow(first.named).count()).toBe(0);
      await shot("15-device-renamed");
      await deviceAction("Renamed laptop", say("act.dev.revoke"));
      await page()
        .getByRole("alertdialog")
        .getByRole("button", { name: say("act.dev.revoke") })
        .click();
      await trouble(first.page).waitFor({ timeout: 30_000 });
      expect(await trouble(first.page).getAttribute("data-trouble")).toBe("revoked");
      await first.page.getByText(sayEn("say.pairx.trouble.revoked")).first().waitFor();
      await shotOf(first.page, "15-applicant-revoked");
      await closeDevices();
    },
    120_000,
  );

  caseOf(
    "16. a declined applicant is told so",
    async () => {
      const rows = await (await openDevices()).locator('[data-slot="device"]').count();
      const address = await newInvite();
      const declined = await apply(address, "Declined tablet");
      await ownerName(declined.code);
      await applicantCard(declined.code)
        .getByRole("button", { name: say("act.dev.decline") })
        .click();
      await applicantCard(declined.code).waitFor({ state: "detached", timeout: 30_000 });
      await trouble(declined.page).waitFor({ timeout: 30_000 });
      expect(await trouble(declined.page).getAttribute("data-trouble")).toBe("declined");
      await declined.page.getByText(sayEn("say.pairx.trouble.declined")).first().waitFor();
      await shotOf(declined.page, "16-applicant-declined");
      expect(await (await openDevices()).locator('[data-slot="device"]').count()).toBe(rows);
      await closeDevices();
    },
    120_000,
  );

  caseOf(
    "17. a cancelled invite's address stops working",
    async () => {
      const address = await newInvite();
      await closeConnect();
      const panel = await openDevices();
      await panel.getByRole("button", { name: say("act.dev.connect") }).waitFor();
      if (!browser) throw Error("The browser is not running");
      const context = await browser.newContext({ locale: "en-US" });
      applicants.push(context);
      const late = await context.newPage();
      late.setDefaultTimeout(20_000);
      await late.goto(address, { waitUntil: "load" });
      await late.getByRole("button", { name: sayEn("act.pair.trust") }).click();
      await late.getByLabel(sayEn("say.pairx.name")).fill("Too late phone");
      await late.getByRole("button", { name: sayEn("act.pair.request") }).click();
      await late
        .locator('[data-testid="pairing"][data-trouble], [data-testid="pairing"] [role="alert"]')
        .first()
        .waitFor({ timeout: 30_000 });
      expect(await late.locator('[data-slot="pairing-code"]').count()).toBe(0);
      await shotOf(late, "17-cancelled-invite");
      await Bun.sleep(1_000);
      expect(await (await openDevices()).locator('[data-slot="applicant"]').count()).toBe(0);
      await closeDevices();
    },
    120_000,
  );

  caseOf(
    "18. two applicants on one invite see different codes, and approving one leaves the other refused",
    async () => {
      const before = await (await openDevices())
        .locator('[data-slot="device"]')
        .filter({ hasText: "First phone" })
        .count();
      const address = await newInvite();
      const one = await apply(address, "First phone");
      const two = await apply(address, "Second phone");
      expect(one.code).not.toBe(two.code);
      const named = await ownerName(one.code);
      await ownerName(two.code);
      await shot("18-two-applicants");
      await applicantCard(one.code)
        .getByRole("button", { name: say("act.dev.allow") })
        .click();
      await one.page
        .locator('nav#sidebar [data-standing="connected"]')
        .first()
        .waitFor({ timeout: 30_000 });
      await applicantCard(two.code).waitFor({ state: "detached", timeout: 30_000 });
      await trouble(two.page).waitFor({ timeout: 30_000 });
      expect(await two.page.locator('nav#sidebar [data-standing="connected"]').count()).toBe(0);
      await shotOf(two.page, "18-second-refused");
      await openDevices();
      await until(
        () => deviceRow(named).count(),
        (count) => count === before + 1,
        30_000,
      );
      await closeDevices();
    },
    120_000,
  );

  caseOf(
    "19. the quit choice in General settings shows the saved choice and saves a new one",
    async () => {
      await navigate("/settings/general");
      const group = page().getByRole("group", { name: say("say.set.quit") });
      await group.waitFor({ timeout: 30_000 });
      const choice = (key: string) => group.getByRole("radio", { name: say(key) });
      expect(await choice("say.set.quit.stop").isChecked()).toBe(true);
      await group
        .locator("label")
        .filter({ hasText: say("say.set.quit.keep") })
        .click();
      await until(
        async () => (await settingsFile())["quit"],
        (saved) => saved === "keep",
      );
      expect(await choice("say.set.quit.keep").isChecked()).toBe(true);
      await shot("19-quit-choice");
      await group
        .locator("label")
        .filter({ hasText: say("say.set.quit.stop") })
        .click();
      await until(
        async () => (await settingsFile())["quit"],
        (saved) => saved === "stop",
      );
      await navigate("/new");
    },
    60_000,
  );

  caseOf(
    "20. an executor that is not ready stays out of the model menu, shows its next step in settings and joins the menu after the fixture flips it",
    async () => {
      const menu = () => page().locator("[data-slot=executor-menu]");
      const openMenu = async () => {
        await navigate(`/new/${served().projectId}`);
        await page().getByTestId("start").waitFor();
        await page()
          .getByRole("button", { name: say("say.composer.binding") })
          .first()
          .click();
        await menu().waitFor();
      };
      await served().request("stub", { action: "add" });
      await navigate("/settings/executors");
      const card = page().locator("[data-executor]").filter({ hasText: "Stub" }).first();
      await card.waitFor({ timeout: 30_000 });
      await card.locator("a").click();
      const detail = page().locator("[data-slot=executor-detail]");
      const next = detail.locator("[data-section=next]");
      const stepView = next.locator("[data-slot=executor-step]");
      await stepView.waitFor({ timeout: 30_000 });
      await shot("20-executor-signed-out");
      await openMenu();
      expect(await menu().getByText("Stub").count()).toBe(0);
      await page().keyboard.press("Escape");
      await navigate("/settings/executors");
      await card.waitFor({ timeout: 30_000 });
      await card.locator("a").click();
      await stepView.waitFor({ timeout: 30_000 });
      await served().request("stub", { action: "signIn" });
      await stepView.getByRole("button", { name: say("act.exec.check_again") }).click();
      await next.waitFor({ state: "detached", timeout: 30_000 });
      await openMenu();
      await menu().getByText("Stub").first().waitFor({ timeout: 30_000 });
      await page().keyboard.press("Escape");
      await navigate("/new");
    },
    120_000,
  );

  caseOf(
    "21. the Tailscale row shows the unavailable state with its install step on a machine without Tailscale",
    async () => {
      const panel = await openDevices();
      const row = panel.locator('[data-slot="reach"]');
      await row.waitFor({ timeout: 30_000 });
      if (served().tailscale === null) {
        await until(
          () => row.getAttribute("data-state"),
          (state) => state === "unavailable",
          30_000,
        );
        await row.getByText(say("say.dev.reach.unavailable")).waitFor();
        await row.getByRole("button", { name: say("act.dev.reach.install") }).waitFor();
        expect(await row.getByRole("switch").isDisabled()).toBe(true);
      } else {
        await until(
          () => row.getAttribute("data-state"),
          (state) => state !== null && state !== "unavailable",
          30_000,
        );
        expect(await row.getByRole("button", { name: say("act.dev.reach.install") }).count()).toBe(
          0,
        );
      }
      await shot("21-tailscale-row");
      await closeDevices();
    },
    60_000,
  );

  caseOf(
    "23. the invite address the desktop popover shows uses the daemon's own origin",
    async () => {
      await newInvite();
      expect(new URL(shownInvite).origin).toBe(served().origin);
      await closeConnect();
      expect(await page().locator('[data-slot="invite-qr"]').count()).toBe(0);
    },
    60_000,
  );

  caseOf(
    "24. the label the applicant types reaches the owner's screen",
    async () => {
      const label = "Label check tablet";
      const applicant = await apply(await newInvite(), label);
      expect(await ownerName(applicant.code)).toBe(label);
      await applicantCard(applicant.code)
        .getByRole("button", { name: say("act.dev.decline") })
        .click();
      await applicantCard(applicant.code).waitFor({ state: "detached", timeout: 30_000 });
      await closeDevices();
    },
    120_000,
  );

  caseOf(
    "25. a revoked device leaves the owner's device list and stays gone after the list is read again",
    async () => {
      await openDevices();
      await until(
        () => deviceRow("Renamed laptop").count(),
        (count) => count === 0,
        30_000,
      );
      await closeDevices();
      await navigate("/settings/general");
      await navigate("/new");
      await openDevices();
      await devicesPanel().locator('[data-slot="device"]').first().waitFor({ timeout: 30_000 });
      expect(await deviceRow("Renamed laptop").count()).toBe(0);
      await closeDevices();
    },
    60_000,
  );

  caseOf(
    "26. the owner renames an executor and keeps a secret variable that is stored apart and never shown again",
    async () => {
      const secret = "kraka-live-secret-4711";
      const secrets = join(place().stateDir, "executor-secrets.json");
      const stored = () => {
        try {
          return readFileSync(secrets, "utf8");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
          throw error;
        }
      };
      const openExecutor = async (title: string) => {
        await navigate("/settings/executors");
        const card = page().locator("[data-executor]").filter({ hasText: title }).first();
        await card.waitFor({ timeout: 30_000 });
        await card.locator("a").click();
        await page().locator("[data-slot=executor-detail]").waitFor();
      };
      const detail = () => page().locator("[data-slot=executor-detail]");
      const nameField = () =>
        detail()
          .locator("[data-section=basics]")
          .getByRole("textbox", { name: say("say.exec.name") });
      await openExecutor("Stub");
      const before = await nameField().inputValue();
      await nameField().fill("Stub renamed");
      await nameField().press("Enter");
      await detail().locator("h1", { hasText: "Stub renamed" }).waitFor({ timeout: 15_000 });
      const variables = () => detail().locator("[data-section=variables]");
      await variables()
        .getByRole("button", { name: say("act.exec.add_variable") })
        .click();
      const row = variables().locator("[data-slot=variable-row]").last();
      await row.getByRole("textbox", { name: say("say.exec.variable_name") }).fill("LIVE_TOKEN");
      await row.getByRole("button", { name: say("say.exec.secret") }).click();
      const value = row.getByRole("textbox", { name: say("say.exec.variable_value") });
      await value.fill(secret);
      await value.blur();
      await until(stored, (text) => text.includes(secret), 15_000);
      expect(statSync(secrets).mode & 0o777).toBe(0o600);
      await openExecutor("Stub renamed");
      const kept = variables().locator("[data-slot=variable-row]").last();
      expect(
        await kept.getByRole("textbox", { name: say("say.exec.variable_name") }).inputValue(),
      ).toBe("LIVE_TOKEN");
      const shown = kept.getByRole("textbox", { name: say("say.exec.variable_value") });
      expect(await shown.inputValue()).toBe("");
      expect(await shown.getAttribute("placeholder")).toBe(say("say.exec.secret_saved"));
      expect(readFileSync(`${place().stateDir}-daemon.log`, "utf8")).not.toContain(secret);
      await shot("26-executor-settings");
      await kept
        .getByRole("button", { name: say("act.exec.remove_variable", { name: "LIVE_TOKEN" }) })
        .click();
      await until(stored, (text) => !text.includes(secret), 15_000);
      await nameField().fill(before);
      await nameField().press("Enter");
      await detail().locator("h1", { hasText: before }).waitFor({ timeout: 15_000 });
      await navigate("/new");
    },
    90_000,
  );

  caseOf(
    "22. quitting with the remembered stop choice stops the rounds without asking, and nothing is left behind",
    async () => {
      await navigate("/new");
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
      await shot("22-rounds-stopped");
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
    },
    240_000,
  );
});
