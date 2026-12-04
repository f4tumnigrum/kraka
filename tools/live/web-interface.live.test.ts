// Live cases 44; required groups ["1.", "2.", "3.", "4.", "5.", "6.", "7.", "8.", "9.", "10.", "11.", "12.", "13.", "14.", "15.", "16.", "17.", "18.", "19.", "20.", "21.", "22.", "23.", "24.", "25.", "26.", "27.", "28.", "29.", "30.", "31.", "32.", "33.", "34.", "35.", "36.", "37.", "38.", "39.", "40.", "41.", "42.", "43.", "44."]
import { afterAll, afterEach, beforeAll, describe, expect } from "bun:test";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { launchBrowser } from "../fixtures/shared/browser-selection";
import { liveCase, type Watched, watchSockets } from "../fixtures/shared/live-report";
import { buildInterface } from "../fixtures/web/web-build";
import { repositoryRoot } from "../fixtures/shared/repository";
import { startWebDaemon } from "../fixtures/web/web-daemon-client";

type Daemon = Awaited<ReturnType<typeof startWebDaemon>>;
type Language = "en" | "zh";
type Say = (key: string, args?: Readonly<Record<string, string | number>>) => string;
let sayIn: (language: Language) => Say = () => {
  throw Error("The interface text is not loaded");
};
const languages: readonly Language[] = ["en", "zh"];
const locales: Readonly<Record<Language, string>> = { en: "en-US", zh: "zh-CN" };
let scratch = "";
let site = "";
let daemon: Daemon | undefined;
let browser: Browser | undefined;
const live = new Map<Language, Promise<Paired>>();
const watched = new Map<string, Page>();
const trail: string[] = [];
const traced = process.env.KRAKA_WEB_TRACE;
const step = (what: string) => {
  trail.push(what);
  if (trail.length > 40) trail.splice(0, trail.length - 40);
};
const caseOf = liveCase("web-interface", () => ({
  pages: [...watched].map(([label, page]): Watched => ({ label, page })),
  daemon: daemon?.tail() ?? "",
  trail,
  thread: (threadId) =>
    Promise.race([
      served().request("rounds", { threadId }),
      Bun.sleep(5_000).then(() => "no answer in 5s"),
    ]),
}));

async function watch(label: string, context: BrowserContext) {
  await watchSockets(context);
  const page = await context.newPage();
  watched.set(label, page);
  page.on("close", () => {
    if (watched.get(label) === page) watched.delete(label);
  });
  if (traced !== undefined) {
    mkdirSync(traced, { recursive: true });
    const file = join(traced, `${label}.log`);
    const write = (line: string) =>
      appendFileSync(file, `${new Date().toISOString()} ${line.slice(0, 2500)}\n`);
    page.on("console", (message) => write(`console ${message.type()} ${message.text()}`));
    page.on("pageerror", (error) => write(`pageerror ${error.message}`));
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) write(`navigated ${frame.url()}`);
    });
    page.on("websocket", (socket) => {
      write(`socket open ${socket.url()}`);
      socket.on("framesent", (frame) => write(`> ${String(frame.payload)}`));
      socket.on("framereceived", (frame) => write(`< ${String(frame.payload)}`));
      socket.on("close", () => write("socket closed"));
      socket.on("socketerror", (error) => write(`socket error ${error}`));
    });
  }
  return page;
}

interface Paired {
  readonly page: Page;
  readonly say: Say;
  readonly language: Language;
  readonly connected: RegExp;
}

function escaped(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function before(say: Say, key: string, args: Readonly<Record<string, string>>) {
  const marker = "\u0000";
  const filled = Object.fromEntries(Object.keys(args).map((name) => [name, marker]));
  return say(key, filled).split(marker)[0] ?? "";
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

function served() {
  if (!daemon) throw Error("The web daemon is not running");
  return daemon;
}

async function openPage(path: string) {
  if (!browser) throw Error("The browser is not running");
  const context = await browser.newContext();
  await context.addInitScript(
    'window.__violations=[];document.addEventListener("securitypolicyviolation",e=>window.__violations.push(e.violatedDirective+" "+e.blockedURI))',
  );
  const page = await watch("page", context);
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
  page.on("requestfailed", (request) => problems.push(`request: ${request.url()}`));
  const response = await page.goto(new URL(path, served().origin).href, { waitUntil: "load" });
  await page.locator("#root > *").first().waitFor({ timeout: 15_000 });
  return {
    page,
    response,
    problems,
    violations: () => page.evaluate("window.__violations") as Promise<string[]>,
    close: () => context.close(),
  };
}

function rawRequest(origin: string, lines: string[]) {
  const url = new URL(origin);
  return new Promise<string>((resolve, reject) => {
    const socket = connect(Number(url.port), url.hostname, () => {
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    });
    let text = "";
    socket.setEncoding("latin1");
    socket.on("data", (chunk: string) => {
      text += chunk;
      if (/\r\n\r\n/.test(text)) {
        socket.destroy();
        resolve(text.split("\r\n")[0] ?? "");
      }
    });
    socket.on("error", reject);
    socket.on("end", () => resolve(text.split("\r\n")[0] ?? ""));
  });
}
const get = (origin: string, target: string) =>
  rawRequest(origin, [
    `GET ${target} HTTP/1.1`,
    `Host: ${new URL(origin).host}`,
    "Connection: close",
  ]);
const upgrade = (origin: string, from: string | null) =>
  rawRequest(origin, [
    `GET /ws?nonce=${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")} HTTP/1.1`,
    `Host: ${new URL(origin).host}`,
    "Connection: Upgrade",
    "Upgrade: websocket",
    "Sec-WebSocket-Version: 13",
    `Sec-WebSocket-Key: ${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64")}`,
    ...(from === null ? [] : [`Origin: ${from}`]),
  ]);

function paired(language: Language = "en") {
  let held = live.get(language);
  if (held === undefined) {
    const earlier = [...live.values()];
    held = (async () => {
      if (!browser) throw Error("The browser is not running");
      const context = await browser.newContext({
        viewport: { width: 1240, height: 860 },
        locale: locales[language],
      });
      const page = await watch(language, context);
      page.setDefaultTimeout(15_000);
      const say = sayIn(language);
      const connected = new RegExp(
        `${escaped(say("say.conn.local"))}.*${escaped(say("say.conn.connected"))}`,
      );
      for (const other of earlier) await other.catch(() => undefined);
      const invited = (await served().request("invite")) as { readonly url: string };
      await page.goto(invited.url, { waitUntil: "load" });
      await page.getByRole("button", { name: say("act.pair.trust") }).click();
      await page.getByRole("button", { name: say("act.pair.request") }).click();
      for (let attempt = 0; attempt < 50; attempt++) {
        const waiting = (await served().request("pending")) as unknown[];
        if (waiting.length > 0) break;
        await Bun.sleep(100);
      }
      await served().request("approve");
      await page.getByText(connected).first().waitFor({ timeout: 30_000 });
      return { page, say, language, connected };
    })();
    live.set(language, held);
  }
  step(`${language} page`);
  return held;
}

interface Application {
  readonly requestId: string;
  readonly inviteId: string;
  readonly deviceId: string;
  readonly confirmationCode: string;
}

async function applicant(
  language: Language,
  invite: { readonly scope: "project" | "environment"; readonly expired?: boolean },
) {
  if (!browser) throw Error("The browser is not running");
  const context = await browser.newContext({
    viewport: { width: 1240, height: 860 },
    locale: locales[language],
  });
  const page = await watch(`applicant-${language}`, context);
  page.setDefaultTimeout(15_000);
  const say = sayIn(language);
  const invited = (await served().request("invite", invite)) as {
    readonly url: string;
    readonly inviteId: string;
  };
  await page.goto(invited.url, { waitUntil: "load" });
  await page.getByRole("button", { name: say("act.pair.trust") }).click();
  await page.getByRole("button", { name: say("act.pair.request") }).click();
  return { context, page, say, invited };
}

async function application(inviteId: string) {
  const listed = await until(
    async () => (await served().request("pending")) as Application[],
    (pending) => pending.some((held) => held.inviteId === inviteId),
  );
  const found = listed.find((held) => held.inviteId === inviteId);
  if (found === undefined) throw Error("No application arrived");
  return found;
}

function shownCode(page: Page) {
  return page
    .locator('[data-slot="pairing-code"]')
    .innerText()
    .then((code) => code.replace(/\s/g, ""));
}

function threadOf(scenario: string, language: Language) {
  const threads = served().threads;
  const id = (language === "zh" ? threads[`${scenario}@zh`] : undefined) ?? threads[scenario];
  if (id === undefined) throw Error(`No seeded ${scenario} thread`);
  return id;
}

async function shot(page: Page, name: string) {
  const directory = process.env.KRAKA_WEB_SHOTS;
  if (directory !== undefined) await page.screenshot({ path: join(directory, `${name}.png`) });
}

async function visit(target: Pick<Paired, "page" | "connected">, path: string) {
  step(`visit ${path}`);
  await target.page.goto(new URL(path, served().origin).href, { waitUntil: "load" });
  await target.page.getByText(target.connected).first().waitFor({ timeout: 30_000 });
}

async function openThread(page: Page, id: string) {
  step(`open thread ${id}`);
  const row = page.locator(`nav#sidebar [data-thread="${id}"] a`).first();
  if (await row.isVisible()) await row.dispatchEvent("click");
  else await page.goto(new URL(`/c/${id}`, served().origin).href, { waitUntil: "load" });
  await page.waitForURL(`**/c/${id}`);
}

async function roundModes(threadId: string) {
  const rounds: unknown = await served().request("rounds", { threadId });
  const listed: readonly unknown[] = Array.isArray(rounds) ? rounds : [];
  return listed
    .map((round) => {
      const policy = ["phase", "root", "toolPolicy"].reduce<unknown>(
        (at, key) => (typeof at === "object" && at !== null ? Reflect.get(at, key) : undefined),
        round,
      );
      return typeof policy === "object" && policy !== null
        ? `${String(Reflect.get(policy, "selectedMode"))}/${String(Reflect.get(policy, "effectiveMode"))}`
        : "none";
    })
    .sort();
}

function composer({ page, say }: Pick<Paired, "page" | "say">) {
  return page.getByRole("textbox", { name: say("say.composer.label") });
}

async function send(paired: Paired, text: string) {
  step(`${paired.language}: send ${JSON.stringify(text)}`);
  await composer(paired).click();
  await paired.page.keyboard.type(text);
  await paired.page
    .locator("form", { has: composer(paired) })
    .locator('button[type="submit"]:enabled')
    .waitFor({ timeout: 30_000 });
  await paired.page.keyboard.press("Enter");
  await until(
    () => composer(paired).inputValue(),
    (value) => !value.includes(text),
  );
}

interface Folders {
  readonly root: string;
  readonly bare: string;
  readonly slow: string;
  readonly registered: string;
}

function folders() {
  return served().request("folders") as Promise<Folders>;
}

function palette(page: Page) {
  return page.locator('[data-slot="palette"]');
}

function paletteInput(page: Page) {
  return palette(page).locator('input[role="combobox"]');
}

async function openAdding(page: Page) {
  await page.goto(new URL("/new", served().origin).href, { waitUntil: "load" });
  await page.getByTestId("start").waitFor();
  await until(
    async () => {
      if ((await palette(page).count()) === 0) await page.keyboard.press("ControlOrMeta+Shift+O");
      await Bun.sleep(150);
      return palette(page).count();
    },
    (count) => count > 0,
  );
  await paletteInput(page).waitFor();
}

async function restartDaemon() {
  const old = served();
  await old.kill();
  return async () => {
    daemon = await startWebDaemon({
      interfaceDirectory: site,
      stateDir: old.stateDir,
      scratch: old.scratch,
      port: Number(new URL(old.origin).port),
      ...(traced === undefined ? {} : { trace: join(traced, "daemon.log") }),
    });
    return daemon;
  };
}

async function cloneInto(page: Page, say: Say, source: string, destination: string) {
  await openAdding(page);
  await paletteInput(page).fill(source);
  const next = palette(page).getByRole("button", { name: say("act.addp.next") });
  await until(
    () => next.isEnabled(),
    (enabled) => enabled,
  );
  await next.click();
  await paletteInput(page).fill(destination);
  const clone = palette(page).getByRole("button", { name: say("act.addp.create_clone") });
  await until(
    () => clone.isEnabled(),
    (enabled) => enabled,
  );
  await clone.click();
  return page.locator('[data-slot="composer-drawer"][data-kind="creation"]');
}

async function startsIn(page: Page, name: string) {
  await page.waitForURL(/\/new\/[^/]+$/, { timeout: 30_000 });
  await page.locator('[data-slot="start-heading"]').getByText(name).waitFor({ timeout: 30_000 });
  await palette(page).waitFor({ state: "detached" });
}

function scopeButton({ page, say }: Pick<Paired, "page" | "say">) {
  return page.getByRole("button", { name: say("act.threads.scope") }).first();
}

beforeAll(async () => {
  const texts = (await import(
    join(repositoryRoot, "packages/interface-core/src/text/texts.ts")
  )) as {
    readonly sayIn: (language: Language) => Say;
  };
  sayIn = texts.sayIn;
  scratch = await mkdtemp(join(tmpdir(), "kraka-web-interface-"));
  site = await buildInterface(join(scratch, "web"));
  daemon = await startWebDaemon({
    interfaceDirectory: site,
    stateDir: join(scratch, "state"),
    ...(traced === undefined ? {} : { trace: join(traced, "daemon.log") }),
  });
  const executablePath = headlessShell();
  browser = executablePath
    ? await chromium.launch({ executablePath, headless: true })
    : await launchBrowser();
}, 240_000);

let finished = 0;
afterEach(async () => {
  finished += 1;
  for (const [language, held] of live) {
    const { page } = await held.catch(() => ({ page: null }));
    if (page !== null)
      await shot(page, `${String(finished).padStart(2, "0")}-${language}`).catch(() => undefined);
  }
}, 30_000);

let cleaning: Promise<void> | null = null;
function cleanUp() {
  cleaning ??= (async () => {
    try {
      await browser?.close();
    } finally {
      try {
        await daemon?.stop();
      } finally {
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

afterAll(cleanUp, 60_000);

describe("the web interface served by the daemon", () => {
  caseOf(
    "1. the page and its hashed assets load from the daemon under the strict policy",
    async () => {
      const { origin } = served();
      const socket = origin.replace(/^http/, "ws");
      const page = await fetch(origin);
      const policy = page.headers.get("content-security-policy") ?? "";
      expect(page.status).toBe(200);
      expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("script-src 'self';");
      expect(policy).toContain(`connect-src 'self' ${socket};`);
      expect(policy).toContain("frame-ancestors 'none'");
      expect(policy).not.toMatch(/unsafe-eval|\*|https?:/);
      expect(page.headers.get("x-content-type-options")).toBe("nosniff");
      expect(page.headers.get("cache-control")).toBe("no-cache");
      const html = await page.text();
      const assets = Array.from(
        html.matchAll(/(?:src|href)="(\/[^"]+)"/g),
        ([, path]) => path ?? "",
      );
      expect(assets.length).toBeGreaterThanOrEqual(2);
      for (const path of assets) {
        const asset = await fetch(new URL(path, origin));
        await asset.arrayBuffer();
        expect([path, asset.status, asset.headers.get("content-security-policy")]).toEqual([
          path,
          200,
          policy,
        ]);
        expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      }
      const opened = await openPage("/");
      try {
        expect(opened.response?.headers()["content-security-policy"]).toBe(policy);
        expect(await opened.violations()).toEqual([]);
        expect(opened.problems).toEqual([]);
      } finally {
        await opened.close();
      }
    },
    60_000,
  );

  caseOf(
    "2. client routes deep-link to the page",
    async () => {
      for (const [path, shown] of [
        ["/new", "/new"],
        ["/settings/appearance", "/settings/appearance"],
        ["/settings/keys", "/settings/keys"],
        ["/c/cnv_01HZZZZZZZZZZZZZZZZZZZZZZZ", null],
      ] as const) {
        const opened = await openPage(path);
        try {
          expect([path, opened.response?.status()]).toEqual([path, 200]);
          expect(opened.response?.headers()["content-type"]).toBe("text/html; charset=utf-8");
          if (shown) expect(new URL(opened.page.url()).pathname).toBe(shown);
          expect(await opened.violations()).toEqual([]);
          expect(opened.problems).toEqual([]);
        } finally {
          await opened.close();
        }
      }
    },
    90_000,
  );

  caseOf(
    "3. the socket admits its own origin and refuses others",
    async () => {
      const { origin } = served();
      expect(await upgrade(origin, origin)).toBe("HTTP/1.1 101 Switching Protocols");
      for (const other of [
        "http://evil.test",
        origin.replace("127.0.0.1", "localhost"),
        `http://127.0.0.1:${Number(new URL(origin).port) === 1 ? 2 : 1}`,
        "null",
      ])
        expect([other, await upgrade(origin, other)]).toEqual([other, "HTTP/1.1 403 Rejected"]);
      expect(await get(origin, "/ws")).toBe("HTTP/1.1 403 Forbidden");
    },
    30_000,
  );

  caseOf(
    "4. traversal and unknown paths are not found, while each machine's pages are served",
    async () => {
      const { origin } = served();
      const ulid = "01HZZ8Q4S6V7W8X9Y0Z1A2B3C4";
      const uuid = "0b7e6f1d-2a40-4c3a-9c55-0d5c2b7e9a11";
      for (const target of [
        `/c/studio-1/cnv_${ulid}`,
        `/c/${uuid}/${uuid}`,
        `/new/studio-1/prj_${ulid}`,
        "/settings/studio-1/usage",
        "/settings/studio-1/devices",
        "/settings/studio-1/executors",
        "/settings/studio-1/executors/replay",
        "/settings/machines",
        "/settings/machines/local",
        `/settings/machines/${uuid}`,
      ])
        expect([target, await get(origin, target)]).toEqual([target, "HTTP/1.1 200 OK"]);
      for (const target of [
        `/c/settings/cnv_${ulid}`,
        `/c/local/cnv_${ulid}`,
        `/c/studio-1/cnv_${ulid.toLowerCase()}`,
        `/c/studio-1/prj_${ulid}`,
        `/c/studio-1/cnv_${ulid}/more`,
        `/new/studio-1/cnv_${ulid}`,
        "/settings/studio-1/general",
        "/settings/studio-1/executors/..",
        `/c/${"m".repeat(129)}/cnv_${ulid}`,
        "/../index.html",
        "/../../../../etc/passwd",
        "/%2e%2e/index.html",
        "/fonts/..%2f..%2findex.html",
        "/assets/missing.js",
        "/missing-1a2b3c4d.js",
        "/index.html.map",
        "/c/a/b",
        "/settings/a/b",
        "//etc/passwd",
      ])
        expect([target, await get(origin, target)]).toEqual([target, "HTTP/1.1 404 Not Found"]);
    },
    30_000,
  );

  caseOf(
    "5. pairing completes through the interface in both languages",
    async () => {
      for (const language of languages) {
        const { page, connected } = await paired(language);
        await page.getByText(connected).first().waitFor({ timeout: 20_000 });
        expect(await page.getByTestId("pairing").count()).toBe(0);
      }
    },
    120_000,
  );

  caseOf(
    "6. the sidebar lists rows from the subscription and changes them in both languages",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        const rows = page.locator("nav#sidebar [data-thread]");
        await rows.first().waitFor();
        const seeded = page.locator(`nav#sidebar [data-thread="${served().threadId}"]`);
        expect(await rows.count()).toBe(1 + Object.keys(served().threads).length);
        const title = `Renamed ${language}`;
        await seeded.click({ button: "right" });
        await page
          .getByRole("menuitem", { name: new RegExp(`^${escaped(say("act.list.rename"))}`) })
          .click();
        const field = seeded.locator("input");
        await field.waitFor();
        await field.fill(title);
        await field.press("Enter");
        await seeded.getByText(title).waitFor();
        await seeded.click({ button: "right" });
        await page
          .getByRole("menuitem", { name: new RegExp(`^${escaped(say("act.list.archive"))}`) })
          .click();
        await seeded.waitFor({ state: "detached" });
        await page
          .getByRole("button", { name: new RegExp(`^${escaped(say("act.common.undo"))}`) })
          .click();
        await seeded.getByText(title).waitFor();
        await page.locator("nav#sidebar input").first().fill("teal");
        await page.getByText(say("say.list.count", { n: 1 })).waitFor();
        expect(await page.locator("nav#sidebar").innerText()).toContain("Remember the color teal.");
        await page.locator("nav#sidebar input").first().fill("");
        const single = seeded.locator("[data-item]");
        expect((await single.boundingBox())?.height ?? 0).toBeLessThan(40);
      }
    },
    120_000,
  );

  caseOf(
    "7. a thread starts from the start screen on the seeded project with a replay model",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        await visit(paired_, "/new");
        await page.getByTestId("start").waitFor();
        await page
          .getByRole("button", { name: say("say.composer.binding") })
          .first()
          .click();
        const menu = page.locator("[data-slot=executor-menu]");
        for (const name of [
          "Replay: conversation",
          "Replay: tool calls",
          "Replay: approval",
          "Replay: queued input",
          "Replay: long-running turn",
          "Replay: question and sub-agent",
        ])
          await menu.getByRole("button", { name }).waitFor();
        await menu.getByRole("button", { name: "Replay: conversation" }).click();
        await page
          .getByRole("button", { name: say("say.composer.binding") })
          .first()
          .getByText("Replay: conversation")
          .waitFor();
        const text = `Save the flag color ${language === "en" ? "cobalt" : "coral"}.`;
        await send(paired_, text);
        await page.waitForURL(/\/c\/[0-9a-f-]{36}$/, { timeout: 20_000 });
        await page
          .locator('article[data-slot="turn"][data-state="finished"]')
          .filter({ hasText: "Saved the flag color cobalt." })
          .waitFor({ timeout: 20_000 });
        expect(await page.getByText(say("say.ask.review")).count()).toBe(0);
        const id = new URL(page.url()).pathname.slice(3);
        await page.locator(`nav#sidebar [data-thread="${id}"]`).waitFor();
      }
    },
    120_000,
  );

  caseOf(
    "8. a sent message streams replayed text until the round ends",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        await openThread(page, threadOf("conversation", language));
        await page.getByText("Saved the flag color cobalt.").waitFor();
        await send(paired_, "Which flag color did we save?");
        await page
          .locator('article[data-slot="turn"][data-state="finished"]')
          .filter({ hasText: "The flag was cobalt." })
          .waitFor({ timeout: 20_000 });
        expect(await page.getByText(say("say.ask.review")).count()).toBe(0);
        const id = new URL(page.url()).pathname.slice(3);
        await until(
          () => page.locator(`nav#sidebar [data-thread="${id}"]`).innerText(),
          (row) => !row.includes(say("say.threads.state.check")),
        );
      }
    },
    90_000,
  );

  caseOf(
    "9. stop ends a running round",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openThread(page, threadOf("long-turn", language));
        await page
          .getByText("Navy is the darkest.")
          .waitFor()
          .catch(async (error: unknown) => {
            await shot(page, `stop-${language}`);
            throw error;
          });
        await page.getByRole("button", { name: say("act.turn.interrupt") }).click();
        await page.getByText(say("say.tl.stopped_plain")).waitFor({ timeout: 20_000 });
        expect(await page.getByText(before(say, "say.list.failed", { reason: "" })).count()).toBe(
          0,
        );
      }
    },
    90_000,
  );

  caseOf(
    "10. an approval is answered in the interface",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openThread(page, threadOf("approval-turn", language));
        await page
          .getByRole("button", { name: new RegExp(`^${escaped(say("act.tl.approve"))}`) })
          .click();
        await page.getByText("The marker was coral.").waitFor({ timeout: 20_000 });
      }
    },
    90_000,
  );

  caseOf(
    "19. queued inputs are edited, reordered, cancelled and sent now while a round runs",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        await openThread(page, threadOf("queued-input", language));
        await page.getByText("Looking at the jar.").waitFor();
        await send(paired_, "Use a red label.");
        await send(paired_, "Use a blue label.");
        await send(paired_, "Use a pale label.");
        const queued = page.locator("[data-slot=queued]");
        await page.getByText(say("say.queue.count", { n: 3 })).waitFor({ timeout: 20_000 });
        if ((await queued.count()) === 0)
          await page.getByText(say("say.queue.count", { n: 3 })).click();
        await queued.first().waitFor();
        const row = (text: string) => queued.filter({ hasText: text });
        const order = async () =>
          (await queued.allInnerTexts()).map((held) => held.trim().split("\n").at(-1));
        await row("Use a blue label.").hover();
        await row("Use a blue label.")
          .getByRole("button", { name: say("act.tl.edit_queued") })
          .click();
        const field = page.getByRole("textbox", { name: say("act.tl.edit_queued") });
        await field.fill("Use a green label.");
        await field.press("Enter");
        await row("Use a green label.").waitFor({ timeout: 20_000 });
        await row("Use a green label.")
          .getByRole("button", { expanded: false })
          .press("Alt+ArrowUp");
        await until(order, (texts) =>
          Bun.deepEquals(texts, ["Use a green label.", "Use a red label.", "Use a pale label."]),
        );
        await row("Use a red label.").hover();
        await row("Use a red label.")
          .getByRole("button", { name: say("act.tl.remove_queued") })
          .click();
        await row("Use a red label.").waitFor({ state: "detached", timeout: 20_000 });
        await row("Use a pale label.").hover();
        await row("Use a pale label.")
          .getByRole("button", { name: say("act.tl.send_now") })
          .click();
        await until(order, (texts) =>
          Bun.deepEquals(texts, ["Use a pale label.", "Use a green label."]),
        );
        await row("Use a pale label.").hover();
        await row("Use a pale label.")
          .getByRole("button", { name: say("act.tl.remove_queued") })
          .click();
        await page.getByText(say("say.queue.count", { n: 1 })).waitFor({ timeout: 20_000 });
        expect(await page.getByRole("alert").count()).toBe(0);
      }
    },
    120_000,
  );

  caseOf(
    "11. queued inputs wait for the running round and are sent after it",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openThread(page, threadOf("queued-input", language));
        await page.getByText("Looking at the jar.").waitFor({ timeout: 20_000 });
        await page.getByText(say("say.queue.count", { n: 1 })).waitFor({ timeout: 20_000 });
      }
      await until(
        () => served().request("release"),
        (released) => Number(released) > 0,
      );
      for (const language of languages) {
        const { page } = await paired(language);
        await page.getByText("Switched to a green label.").waitFor({ timeout: 20_000 });
        expect(await page.getByText("Use a green label.").count()).toBeGreaterThan(0);
      }
    },
    90_000,
  );

  caseOf(
    "20. edit from here is not offered when the executor cannot roll rounds back",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openThread(page, threadOf("revert", language));
        const prompt = page
          .locator("[data-slot=prompt]")
          .filter({ hasText: "Remember the color teal." });
        await prompt.hover();
        await prompt.getByRole("button", { name: say("act.tl.copy_message") }).waitFor();
        expect(
          await prompt.getByRole("button", { name: say("act.tl.edit_from_here") }).count(),
        ).toBe(0);
      }
    },
    90_000,
  );

  caseOf(
    "21. compact and clear are offered only when the executor supports them",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        await openThread(page, threadOf("compact", language));
        await page.getByText("Note the color plum.").first().waitFor();
        await composer(paired_).click();
        await page.keyboard.type("/");
        const listed = page.locator("[role=listbox]").first();
        await listed.getByText(say("act.composer.model")).first().waitFor();
        const offered = await listed.innerText();
        expect(offered).not.toContain(say("act.composer.clear"));
        expect(offered).not.toContain(say("act.ctx.compact"));
        await page.keyboard.press("Escape");
        await page.keyboard.press("Backspace");
      }
    },
    90_000,
  );

  caseOf(
    "22. an input the daemon returns comes back to the composer",
    async () => {
      const paired_ = await paired("en");
      const { page, say } = paired_;
      const id = threadOf("returned", "en");
      await openThread(page, id);
      await page.getByText("Note the color mint.").first().waitFor();
      const row = page.locator(`nav#sidebar [data-thread="${id}"]`);
      await row.click({ button: "right" });
      await page
        .getByRole("menuitem", { name: new RegExp(`^${escaped(say("act.list.remove"))}`) })
        .click();
      await page.getByRole("button", { name: say("act.list.remove_confirm") }).click();
      await row.waitFor({ state: "detached", timeout: 20_000 });
      await visit(paired_, `/c/${id}`);
      await send(paired_, "Which color was it?");
      const notice = page.locator("[data-slot=returned-input]");
      await notice.waitFor({ timeout: 20_000 });
      await notice.getByText("Which color was it?").waitFor();
      await notice.getByRole("button", { name: say("act.tl.edit_queued") }).click();
      await notice.waitFor({ state: "detached", timeout: 20_000 });
      await until(
        () => composer(paired_).inputValue(),
        (text) => text.includes("Which color was it?"),
      );
    },
    90_000,
  );

  caseOf(
    "12. fork from an answer opens the forked thread",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openThread(page, threadOf("conversation", "en"));
        const before_ = page.url();
        await page.getByText("Saved the flag color cobalt.").first().hover();
        await page
          .getByRole("button", { name: say("act.fork") })
          .first()
          .click();
        await page.getByText(say("say.tl.mark.forked")).waitFor({ timeout: 20_000 });
        expect(page.url()).not.toBe(before_);
        expect(new URL(page.url()).pathname).toMatch(/^\/c\/[0-9a-f-]{36}$/);
      }
    },
    90_000,
  );

  caseOf(
    "13. file search finds project files",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page } = paired_;
        await openThread(page, threadOf("tool-turn", language));
        await composer(paired_).click();
        await page.keyboard.type("@amb");
        await page.getByText("amber.ts").first().waitFor({ timeout: 20_000 });
        await page.keyboard.press("Escape");
        await page.keyboard.press("Control+A");
        await page.keyboard.press("Backspace");
      }
    },
    90_000,
  );

  caseOf(
    "14. the usage page shows real history, the limits and the sidebar quota card",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        await page.goto(new URL("/settings/usage", served().origin).href, { waitUntil: "load" });
        await page.getByText(say("say.usage.period.day")).first().waitFor();
        await page
          .locator("[data-slot=usage-overview], [data-slot=usage-hero]")
          .first()
          .waitFor({ timeout: 20_000 })
          .catch(() => undefined);
        await page.waitForTimeout(1_500);
        expect(await page.getByText(say("say.usage.failed")).count()).toBe(0);
        await page.getByText(say("say.usage.metric.limits"), { exact: true }).click();
        const limits = page.locator("[data-slot=usage-limits]");
        await limits.getByText(say("say.quota.remaining")).waitFor();
        expect((await limits.innerText()).length).toBeGreaterThan(
          say("say.quota.remaining").length,
        );
      }
    },
    90_000,
  );

  caseOf(
    "15. tool detail opens for a tool row",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openThread(page, threadOf("tool-turn", language));
        await page.getByText("The marker was amber.").waitFor();
        const summary = page.getByText(new RegExp(escaped(say("say.tl.sum.command", { n: 2 }))));
        if (!(await summary.isVisible()))
          await page
            .getByText(
              new RegExp(
                `^(${escaped(say("say.tl.worked_plain"))}|${escaped(before(say, "say.tl.worked", { time: "" }))})`,
              ),
            )
            .first()
            .click();
        await summary.click();
        await page
          .getByText(/printf 'amber/)
          .first()
          .click();
        await page.getByText("$ printf 'amber\\n'").waitFor();
      }
    },
    90_000,
  );

  caseOf(
    "18. a question is answered in the interface",
    async () => {
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openThread(page, threadOf("question-task", language));
        await page.getByText("Which label color should I use?").waitFor();
        await page.getByText("green", { exact: true }).click();
        await page.getByRole("button", { name: say("act.tl.submit") }).click();
        await page.getByText("The helper wrote the label.").waitFor({ timeout: 20_000 });
      }
    },
    90_000,
  );

  caseOf(
    "23. an existing folder is picked by clicking through folders, filtering, or typing a path with tab completion",
    async () => {
      const { root } = await folders();
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openAdding(page);
        await palette(page)
          .getByRole("option", { name: say("say.addp.source.local") })
          .click();
        const field = palette(page).getByRole("combobox", {
          name: say("say.addp.filter_placeholder"),
        });
        await field.waitFor();
        expect(await field.inputValue()).toBe("");
        await field.fill(`${root}/`);
        await palette(page).getByRole("option", { name: "code", exact: true }).click();
        await palette(page).getByRole("option", { name: "registered" }).waitFor();
        expect(await field.inputValue()).toBe("");
        if (language === "en") {
          const name = "existing-app";
          await field.fill("exis");
          await palette(page).getByRole("option", { name: "existing-archive" }).waitFor();
          expect(await palette(page).getByRole("option", { name: "registered" }).count()).toBe(0);
          await palette(page)
            .getByRole("button", { name: say("act.addp.add", { name }), exact: true })
            .waitFor();
          await palette(page).getByRole("option", { name }).click();
          await until(
            () => field.inputValue(),
            (value) => value === "",
          );
          const add = palette(page).getByRole("button", {
            name: say("act.addp.add", { name }),
            exact: true,
          });
          await until(
            () => add.isEnabled(),
            (enabled) => enabled,
          );
          await field.press("ControlOrMeta+Enter");
          await startsIn(page, name);
          continue;
        }
        const name = "existing-archive";
        await field.pressSequentially("../code/exis");
        await palette(page).getByRole("option", { name }).waitFor();
        await field.press("Tab");
        await until(
          () => field.inputValue(),
          (value) => value === "../code/existing-a",
        );
        await field.press("r");
        await field.press("Tab");
        await until(
          () => field.inputValue(),
          (value) => value === `../code/${name}/`,
        );
        const add = palette(page).getByRole("button", {
          name: say("act.addp.add", { name }),
          exact: true,
        });
        await until(
          () => add.isEnabled(),
          (enabled) => enabled,
        );
        await field.press("ControlOrMeta+Enter");
        await startsIn(page, name);
      }
    },
    120_000,
  );

  caseOf(
    "24. a missing folder is created and added",
    async () => {
      const { root } = await folders();
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openAdding(page);
        await paletteInput(page).fill(`${root}/code/fresh-${language}/one`);
        await palette(page).getByText(`fresh-${language}/one`).first().waitFor();
        const create = palette(page).getByRole("button", { name: say("act.addp.create_add") });
        await until(
          () => create.isEnabled(),
          (enabled) => enabled,
        );
        await create.click();
        await startsIn(page, "one");
        expect(existsSync(join(root, "code", `fresh-${language}`, "one"))).toBe(true);
      }
    },
    120_000,
  );

  caseOf(
    "25. choosing a folder that is already a project opens it",
    async () => {
      const { registered } = await folders();
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openAdding(page);
        await paletteInput(page).fill(registered);
        const open = palette(page).getByRole("button", {
          name: say("act.addp.open", { name: "registered" }),
        });
        await until(
          () => open.isEnabled(),
          (enabled) => enabled,
        );
        await open.click();
        await startsIn(page, "registered");
      }
    },
    120_000,
  );

  caseOf(
    "26. a new project is created with a git repository",
    async () => {
      const { root } = await folders();
      for (const language of languages) {
        const { page, say } = await paired(language);
        const name = `made-${language}`;
        await openAdding(page);
        await paletteInput(page).fill(say("say.addp.source.new"));
        await paletteInput(page).press("Enter");
        await palette(page).getByText(say("say.addp.git_init")).waitFor();
        await paletteInput(page).fill(name);
        await palette(page)
          .getByRole("button", { name: new RegExp(`^${escaped(say("say.addp.location"))}`) })
          .click();
        await paletteInput(page).fill(`${root}/code/`);
        const use = palette(page).getByRole("button", {
          name: say("act.addp.use_folder", { name: "code" }),
        });
        await until(
          () => use.isEnabled(),
          (enabled) => enabled,
        );
        await use.click();
        await palette(page).getByText(say("say.addp.git_init")).waitFor();
        await palette(page)
          .getByRole("button", { name: say("act.addp.create"), exact: true })
          .click();
        await startsIn(page, name);
        expect(existsSync(join(root, "code", name, ".git"))).toBe(true);
      }
    },
    120_000,
  );

  caseOf(
    "27. a local bare repository is cloned through the pending start screen into a draft",
    async () => {
      const { root, bare } = await folders();
      for (const language of languages) {
        const { page, say } = await paired(language);
        const destination = join(root, "code", `cloned-${language}`);
        await openAdding(page);
        await paletteInput(page).fill(`file://${bare}`);
        await palette(page)
          .getByRole("button", { name: say("act.addp.next") })
          .waitFor();
        const next = palette(page).getByRole("button", { name: say("act.addp.next") });
        await until(
          () => next.isEnabled(),
          (enabled) => enabled,
        );
        await next.click();
        await paletteInput(page).fill(destination);
        const clone = palette(page).getByRole("button", { name: say("act.addp.create_clone") });
        await until(
          () => clone.isEnabled(),
          (enabled) => enabled,
        );
        await clone.click();
        await startsIn(page, `cloned-${language}`);
        expect(existsSync(join(destination, "README.md"))).toBe(true);
        await composer({ page, say }).waitFor();
      }
    },
    120_000,
  );

  caseOf(
    "28. a clone from a missing source fails in the drawer and can be dismissed",
    async () => {
      const { root } = await folders();
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openAdding(page);
        await paletteInput(page).fill(`file://${join(root, "remote", "missing.git")}`);
        const next = palette(page).getByRole("button", { name: say("act.addp.next") });
        await until(
          () => next.isEnabled(),
          (enabled) => enabled,
        );
        await next.click();
        await paletteInput(page).fill(join(root, "code", `broken-${language}`));
        const clone = palette(page).getByRole("button", { name: say("act.addp.create_clone") });
        await until(
          () => clone.isEnabled(),
          (enabled) => enabled,
        );
        await clone.click();
        const drawer = page.locator('[data-slot="composer-drawer"][data-kind="creation"]');
        await drawer.getByText(say("say.creation.failed", { name: "missing" })).waitFor({
          timeout: 30_000,
        });
        await drawer.getByRole("button", { name: say("act.common.retry") }).waitFor();
        await drawer.getByRole("button", { name: say("act.creation.dismiss") }).click();
        await drawer.waitFor({ state: "detached" });
        expect(existsSync(join(root, "code", `broken-${language}`))).toBe(false);
      }
    },
    120_000,
  );

  caseOf(
    "31. a slow clone is cancelled from the drawer, its folder is removed and the drawer dismissed",
    async () => {
      const { root, slow } = await folders();
      for (const language of languages) {
        const { page, say } = await paired(language);
        const destination = join(root, "code", `slow-${language}`);
        const drawer = await cloneInto(page, say, `file://${slow}`, destination);
        const cancel = drawer.getByRole("button", { name: say("act.common.cancel") });
        await until(
          () => cancel.isEnabled(),
          (enabled) => enabled,
        );
        await cancel.click();
        await drawer.getByText(say("say.creation.cancelled", { name: "slow" })).waitFor({
          timeout: 30_000,
        });
        await until(
          () => existsSync(destination),
          (exists) => !exists,
        );
        await drawer.getByRole("button", { name: say("act.creation.dismiss") }).click();
        await drawer.waitFor({ state: "detached" });
        expect(existsSync(destination)).toBe(false);
      }
    },
    150_000,
  );

  caseOf(
    "34. adding a folder inside a project names that project on the draft screen",
    async () => {
      const { registered } = await folders();
      for (const language of languages) {
        const { page, say } = await paired(language);
        await openAdding(page);
        await paletteInput(page).fill(join(registered, `inner-${language}`));
        const create = palette(page).getByRole("button", { name: say("act.addp.create_add") });
        await until(
          () => create.isEnabled(),
          (enabled) => enabled,
        );
        await create.click();
        await startsIn(page, `inner-${language}`);
        await page
          .locator('[data-slot="start-relations"]')
          .getByText(say("say.addp.relation.inside", { names: "registered" }), { exact: true })
          .waitFor();
        await page.reload({ waitUntil: "load" });
        await page.locator('[data-slot="start-heading"]').getByText(`inner-${language}`).waitFor();
        expect(await page.locator('[data-slot="start-relations"]').count()).toBe(0);
      }
    },
    120_000,
  );

  caseOf(
    "29. a project is renamed and removed from the project menu",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        const name = language === "en" ? "existing-app" : "existing-archive";
        const renamed = `Renamed ${language}`;
        await visit(paired_, "/new");
        await scopeButton(paired_).click();
        await page.getByRole("button", { name: say("act.project.more", { name }) }).click();
        await page.getByRole("menuitem", { name: say("act.project.rename_more") }).click();
        const field = page.getByRole("textbox", { name: say("say.addp.name_label") });
        await field.fill(renamed);
        await field.press("Enter");
        await page.getByRole("button", { name: renamed }).first().waitFor();
        await page
          .getByRole("button", { name: say("act.project.more", { name: renamed }) })
          .click();
        await page.getByRole("menuitem", { name: say("act.project.remove_more") }).click();
        await page.getByText(say("say.project.remove_body", { n: 0 })).waitFor();
        await page.getByRole("button", { name: say("act.project.remove_confirm") }).click();
        await scopeButton(paired_).click();
        await page.getByRole("button", { name: say("act.list.project.add") }).waitFor();
        expect(await page.getByRole("button", { name: renamed }).count()).toBe(0);
        await page.keyboard.press("Escape");
      }
    },
    120_000,
  );

  caseOf(
    "30. adding is disabled with its reason when the owner limits paired devices",
    async () => {
      await served().request("fullAccess", { on: false });
      try {
        for (const language of languages) {
          const paired_ = await paired(language);
          const { page, say } = paired_;
          await visit(paired_, "/new");
          await scopeButton(paired_).click();
          const add = page.getByRole("button", {
            name: new RegExp(escaped(say("act.list.project.add"))),
          });
          await until(
            () => add.isDisabled(),
            (disabled) => disabled,
          );
          await page.getByText(say("why.addp.limited")).first().waitFor();
          await page.keyboard.press("Escape");
          await page.keyboard.press("ControlOrMeta+Shift+O");
          await Bun.sleep(300);
          expect(await palette(page).count()).toBe(0);
        }
      } finally {
        await served().request("fullAccess", { on: true });
        for (const language of languages) {
          await visit(await paired(language), "/new");
        }
      }
    },
    150_000,
  );

  caseOf(
    "32. a thread starts without a project",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        await visit(paired_, `/new/${served().projectId}`);
        await page.getByTestId("start").waitFor();
        await page.getByRole("button", { name: say("act.start.without_project") }).click();
        await until(
          () => new URL(page.url()).pathname,
          (path) => path !== `/new/${served().projectId}`,
        );
        await page
          .getByRole("button", { name: say("say.composer.binding") })
          .first()
          .click();
        await page
          .locator("[data-slot=executor-menu]")
          .getByRole("button", { name: "Replay: conversation" })
          .click();
        await send(paired_, `Save the flag color ${language === "en" ? "cobalt" : "coral"}.`);
        await page.waitForURL(/\/c\/[0-9a-f-]{36}$/, { timeout: 20_000 });
        await page.getByText("Saved the flag color cobalt.").waitFor({ timeout: 20_000 });
        const id = new URL(page.url()).pathname.slice(3);
        await page.locator(`nav#sidebar [data-thread="${id}"]`).waitFor();
      }
    },
    120_000,
  );

  caseOf(
    "33. the folder picker shows the dropped link inline and lists again after reconnecting",
    async () => {
      const { root } = await folders();
      const pages = await Promise.all(languages.map((language) => paired(language)));
      for (const { page, say } of pages) {
        await openAdding(page);
        await palette(page)
          .getByRole("option", { name: say("say.addp.source.local") })
          .click();
        await paletteInput(page).fill(`${root}/code/`);
        await palette(page).getByRole("option", { name: "registered" }).waitFor();
      }
      const restart = await restartDaemon();
      for (const { page, say } of pages) {
        await palette(page)
          .getByRole("alert")
          .getByText(say("say.conn.offline"))
          .waitFor({ timeout: 20_000 });
        expect(await palette(page).count()).toBe(1);
      }
      await restart();
      for (const { page, say, connected } of pages) {
        await page.getByText(connected).first().waitFor({ timeout: 60_000 });
        await palette(page).getByRole("alert").waitFor({ state: "detached", timeout: 20_000 });
        await paletteInput(page).fill(`${root}/code/exis`);
        await palette(page).getByRole("option", { name: "existing-archive" }).waitFor();
        await palette(page)
          .getByRole("button", { name: say("act.addp.close") })
          .click();
        await palette(page).waitFor({ state: "detached" });
      }
    },
    150_000,
  );

  caseOf(
    "35. an executor that is not signed in stays out of the model menu, shows its next step in settings and joins the menu after a re-check",
    async () => {
      const pages = await Promise.all(languages.map((language) => paired(language)));
      const menu = (page: Page) => page.locator("[data-slot=executor-menu]");
      const openMenu = async (viewer: Paired) => {
        const { page, say } = viewer;
        await visit(viewer, `/new/${served().projectId}`);
        await page.getByTestId("start").waitFor();
        await page
          .getByRole("button", { name: say("say.composer.binding") })
          .first()
          .click();
        await menu(page).waitFor();
      };
      const nextStep = (page: Page) =>
        page.locator("[data-slot=executor-detail] [data-section=next] [data-slot=executor-step]");
      const openStub = async (viewer: Paired) => {
        const { page } = viewer;
        step("visit /settings/executors");
        await page.goto(new URL("/settings/executors", served().origin).href, {
          waitUntil: "load",
        });
        const card = page.locator("[data-executor]").filter({ hasText: "Stub" }).first();
        await card.waitFor({ timeout: 20_000 });
        await card.locator("a").click();
        await page.locator("[data-slot=executor-detail]").waitFor();
      };
      for (const [index, acting] of pages.entries()) {
        step(`stub ${index === 0 ? "added" : "reset"} signed out`);
        await served().request("stub", { action: index === 0 ? "add" : "reset" });
        for (const viewer of pages) {
          await openStub(viewer);
          await nextStep(viewer.page)
            .getByText(/stub-program login/)
            .waitFor({ timeout: 20_000 });
          await openMenu(viewer);
          expect(await menu(viewer.page).getByText("Stub").count()).toBe(0);
          await viewer.page.keyboard.press("Escape");
        }
        const { page, say } = acting;
        await openStub(acting);
        const stepView = nextStep(page);
        await stepView.getByText(/stub-program login/).waitFor({ timeout: 20_000 });
        step(`${acting.language}: stub signed in, check again`);
        await served().request("stub", { action: "signIn" });
        await stepView.getByRole("button", { name: say("act.exec.check_again") }).click();
        await stepView.waitFor({ state: "detached", timeout: 20_000 });
        for (const viewer of pages) {
          await openMenu(viewer);
          await menu(viewer.page).getByText("Stub").first().waitFor({ timeout: 20_000 });
          await viewer.page.keyboard.press("Escape");
        }
      }
    },
    150_000,
  );

  caseOf(
    "36. recent folders are suggested on the start screen and a chosen one is added at the first send",
    async () => {
      for (const [index, language] of languages.entries()) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        const folder = served().recentFolders[index] ?? "";
        const name = folder.split("/").at(-1) ?? "";
        await visit(paired_, `/new/${served().projectId}`);
        await page.getByTestId("start").waitFor();
        await page
          .getByRole("button", { name: say("act.start.project") })
          .first()
          .click();
        await page.getByText(say("say.recent.title")).waitFor({ timeout: 20_000 });
        const suggested = page.locator("[data-slot=folder-suggestion]");
        for (const other of served().recentFolders.slice(0, index))
          expect(await suggested.and(page.locator(`[title="${other}"]`)).count()).toBe(0);
        await suggested.and(page.locator(`[title="${folder}"]`)).click();
        await page
          .getByRole("button", { name: say("act.start.project") })
          .getByText(name)
          .waitFor();
        await page
          .getByRole("button", { name: say("say.composer.binding") })
          .first()
          .click();
        await page
          .locator("[data-slot=executor-menu]")
          .getByRole("button", { name: "Replay: conversation" })
          .click();
        await send(paired_, `Save the flag color ${language === "en" ? "cobalt" : "coral"}.`);
        await page.waitForURL(/\/c\/[0-9a-f-]{36}$/, { timeout: 30_000 });
        const id = new URL(page.url()).pathname.slice(3);
        await page
          .locator(`nav#sidebar [data-thread="${id}"]`)
          .filter({ hasText: name })
          .waitFor({ timeout: 20_000 });
      }
    },
    150_000,
  );

  caseOf(
    "43. an input whose delivery is uncertain is sent again from its ask",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        await visit(paired_, `/new/${served().projectId}`);
        await page.getByTestId("start").waitFor();
        await page
          .getByRole("button", { name: say("say.composer.binding") })
          .first()
          .click();
        await page
          .locator("[data-slot=executor-menu]")
          .getByRole("button", { name: "Replay: lost delivery" })
          .click();
        await send(paired_, "Note the color slate.");
        await page.waitForURL(/\/c\/[0-9a-f-]{36}$/, { timeout: 30_000 });
        const again = page.getByRole("button", { name: say("act.ask.send_again") });
        await again.waitFor({ timeout: 20_000 });
        expect(await page.getByText("Noted the color slate.").count()).toBe(0);
        await again.click();
        await page.getByText("Noted the color slate.").waitFor({ timeout: 20_000 });
        await again.waitFor({ state: "detached", timeout: 20_000 });
      }
    },
    120_000,
  );

  caseOf(
    "44. the composer changes a thread's mode, the next round runs in it and the change survives a reload",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        const threadId = threadOf("mode", language);
        await openThread(page, threadId);
        await page.getByText("Saved the flag color cobalt.").waitFor({ timeout: 20_000 });
        expect(await roundModes(threadId)).toEqual(["ask/ask"]);
        const control = page.locator('[data-slot="composer"] [data-slot="mode"]');
        const trigger = control.locator("button[aria-expanded]");
        const named = (mode: string) => async () =>
          ((await trigger.getAttribute("aria-label")) ?? "").includes(
            say(`enum.PermissionMode.${mode}`),
          );
        await until(named("ask"), Boolean);
        await trigger.click();
        await control
          .getByRole("button", { name: say("enum.PermissionMode.edits"), exact: true })
          .click();
        await trigger.getByText(say("say.composer.mode.edits"), { exact: true }).waitFor();
        await send(paired_, "Which flag color did we save?");
        await page.getByText("Which flag color did we save?").waitFor({ timeout: 20_000 });
        expect(await page.getByText(before(say, "say.list.failed", { reason: "" })).count()).toBe(
          0,
        );
        expect(
          await until(
            () => roundModes(threadId),
            (seen) => seen.join() === "ask/ask,edits/edits",
          ),
        ).toEqual(["ask/ask", "edits/edits"]);
        await page.reload({ waitUntil: "load" });
        await trigger
          .getByText(say("say.composer.mode.edits"), { exact: true })
          .waitFor({ timeout: 30_000 });
        expect(await named("edits")()).toBe(true);
      }
    },
    120_000,
  );

  caseOf(
    "37. an environment-wide invitation is applied from this browser, the owner allows the code it shows and the browser connects",
    async () => {
      for (const language of languages) {
        const { context, page, say, invited } = await applicant(language, { scope: "environment" });
        try {
          const applied = await application(invited.inviteId);
          await page.locator('[data-slot="pairing-code"]').waitFor();
          expect(await shownCode(page)).toBe(applied.confirmationCode);
          await served().request("approve", { requestId: applied.requestId });
          const connected = new RegExp(
            `${escaped(say("say.conn.local"))}.*${escaped(say("say.conn.connected"))}`,
          );
          await page.getByText(connected).first().waitFor({ timeout: 30_000 });
          expect(await page.getByTestId("pairing").count()).toBe(0);
          await page.locator(`nav#sidebar [data-thread="${served().threadId}"]`).waitFor();
        } finally {
          await context.close();
        }
      }
    },
    120_000,
  );

  caseOf(
    "38. a declined application ends on this browser with one way to start over",
    async () => {
      for (const language of languages) {
        const { context, page, say, invited } = await applicant(language, { scope: "environment" });
        try {
          const applied = await application(invited.inviteId);
          await page.locator('[data-slot="pairing-code"]').waitFor();
          await served().request("reject", { requestId: applied.requestId });
          const pairing = page.getByTestId("pairing");
          await pairing.getByText(say("say.pairx.trouble.declined")).waitFor();
          const startOver = pairing.getByRole("button", { name: say("act.pairx.start_over") });
          expect(await pairing.getByRole("button").count()).toBe(1);
          await startOver.click();
          await pairing.getByLabel(say("say.pair.web.link")).waitFor();
        } finally {
          await context.close();
        }
      }
    },
    120_000,
  );

  caseOf(
    "39. the context word appears past seventy percent and turns amber past ninety",
    async () => {
      for (const language of languages) {
        const paired_ = await paired(language);
        const { page, say } = paired_;
        await visit(paired_, `/new/${served().projectId}`);
        await page.getByTestId("start").waitFor();
        await page
          .getByRole("button", { name: say("say.composer.binding") })
          .first()
          .click();
        await page
          .locator("[data-slot=executor-menu]")
          .getByRole("button", { name: "Replay: context" })
          .click();
        await send(paired_, "Note the color umber.");
        await page.waitForURL(/\/c\/[0-9a-f-]{36}$/, { timeout: 30_000 });
        await page.getByText("Noted the color umber.").waitFor({ timeout: 20_000 });
        const word = page.locator('[data-slot="context-word"]').first();
        await word
          .getByText(say("say.ctxw.word", { n: 75 }))
          .or(word.filter({ hasText: say("say.ctxw.word", { n: 75 }) }))
          .first()
          .waitFor({ timeout: 20_000 });
        expect(await word.getAttribute("data-tone")).not.toBe("caution");
        expect(await word.evaluate((node) => node.tagName)).toBe("SPAN");
        await send(paired_, "Note the color ochre.");
        await page.getByText("Noted the color ochre.").waitFor({ timeout: 20_000 });
        await until(
          () => word.getAttribute("data-tone"),
          (tone) => tone === "caution",
        );
        expect(await word.innerText()).toBe(say("say.ctxw.word", { n: 93 }));
      }
    },
    120_000,
  );

  caseOf(
    "40. an expired invitation ends with start over and a fresh invitation pairs",
    async () => {
      for (const language of languages) {
        const { context, page, say } = await applicant(language, {
          scope: "project",
          expired: true,
        });
        try {
          const pairing = page.getByTestId("pairing");
          await pairing.getByText(say("say.pairx.trouble.expired")).waitFor();
          await pairing.getByRole("button", { name: say("act.pairx.start_over") }).click();
          const field = pairing.getByLabel(say("say.pair.web.link"));
          await field.waitFor();
          const fresh = (await served().request("invite", { scope: "project" })) as {
            readonly url: string;
            readonly inviteId: string;
          };
          await field.fill(fresh.url);
          await pairing.getByRole("button", { name: say("act.pair.use_link") }).click();
          await pairing.getByRole("button", { name: say("act.pair.request") }).click();
          const applied = await application(fresh.inviteId);
          await page.locator('[data-slot="pairing-code"]').waitFor();
          expect(await shownCode(page)).toBe(applied.confirmationCode);
          await served().request("approve", { requestId: applied.requestId });
          const connected = new RegExp(
            `${escaped(say("say.conn.local"))}.*${escaped(say("say.conn.connected"))}`,
          );
          await page.getByText(connected).first().waitFor({ timeout: 30_000 });
        } finally {
          await context.close();
        }
      }
    },
    120_000,
  );

  caseOf(
    "41. a key in its last week is renewed on the next connection and the browser carries on with the new key",
    async () => {
      const days = 86_400_000;
      const { context, page, say, invited } = await applicant("en", { scope: "environment" });
      try {
        const applied = await application(invited.inviteId);
        await page.locator('[data-slot="pairing-code"]').waitFor();
        await served().request("clock", { offsetMs: -24 * days });
        await served().request("approve", { requestId: applied.requestId });
        const connected = new RegExp(
          `${escaped(say("say.conn.local"))}.*${escaped(say("say.conn.connected"))}`,
        );
        await page.getByText(connected).first().waitFor({ timeout: 30_000 });
        const first = (await served().request("deviceKey", { deviceId: applied.deviceId })) as {
          readonly keyId: string;
          readonly state: { readonly kind: string; readonly expiresAt?: number };
        };
        expect(first.state.kind).toBe("usable");
        expect((first.state.expiresAt ?? 0) - Date.now()).toBeLessThan(7 * days);
        await served().request("clock", { offsetMs: 0 });
        await page.reload({ waitUntil: "load" });
        const renewed = await until(
          async () =>
            (await served().request("deviceKey", { deviceId: applied.deviceId })) as typeof first,
          (key) => key.keyId !== first.keyId,
          30_000,
        );
        expect((renewed.state.expiresAt ?? 0) - Date.now()).toBeGreaterThan(29 * days);
        await page.getByText(connected).first().waitFor({ timeout: 30_000 });
        await page.reload({ waitUntil: "load" });
        await page.getByText(connected).first().waitFor({ timeout: 30_000 });
        expect(await page.getByTestId("pairing").count()).toBe(0);
      } finally {
        await served().request("clock", { offsetMs: 0 });
        await context.close();
      }
    },
    120_000,
  );

  caseOf(
    "42. this browser forgets itself, the environment drops it and the pairing surface returns",
    async () => {
      for (const language of languages) {
        const { context, page, say, invited } = await applicant(language, { scope: "environment" });
        try {
          const applied = await application(invited.inviteId);
          await page.locator('[data-slot="pairing-code"]').waitFor();
          await served().request("approve", { requestId: applied.requestId });
          const connected = new RegExp(
            `${escaped(say("say.conn.local"))}.*${escaped(say("say.conn.connected"))}`,
          );
          await page.getByText(connected).first().waitFor({ timeout: 30_000 });
          await page.locator('[data-slot="devices-button"]').click();
          await page.locator('[data-slot="own-device"]').waitFor();
          await page
            .locator('[data-slot="own-device"]')
            .getByRole("button", { name: say("act.dev.forget") })
            .click();
          const dialog = page.getByRole("alertdialog");
          await dialog.getByText(say("say.dev.forget_body")).waitFor();
          await dialog.getByRole("button", { name: say("act.dev.forget") }).click();
          await page.getByTestId("pairing").getByLabel(say("say.pair.web.link")).waitFor();
          const key = (await served().request("deviceKey", { deviceId: applied.deviceId })) as {
            readonly state: { readonly kind: string };
          };
          expect(key.state.kind).toBe("revoked");
          await page.reload({ waitUntil: "load" });
          await page.getByTestId("pairing").getByLabel(say("say.pair.web.link")).waitFor();
        } finally {
          await context.close();
        }
      }
    },
    120_000,
  );

  caseOf(
    "16. the connection shows it is reconnecting and resubscribes after a restart",
    async () => {
      const pages = await Promise.all(languages.map((language) => paired(language)));
      for (const { page } of pages) {
        await openThread(page, threadOf("conversation", "en"));
        await page.getByText("Saved the flag color cobalt.").first().waitFor();
      }
      const old = served();
      await old.kill();
      for (const { page, say } of pages) {
        await page
          .getByText(
            new RegExp(
              `${escaped(say("say.conn.reconnecting_now"))}|${escaped(before(say, "say.conn.reconnecting", { seconds: "" }))}`,
            ),
          )
          .first()
          .waitFor({ timeout: 20_000 });
        expect(await page.getByText("Saved the flag color cobalt.").count()).toBeGreaterThan(0);
      }
      daemon = await startWebDaemon({
        interfaceDirectory: site,
        stateDir: old.stateDir,
        scratch: old.scratch,
        port: Number(new URL(old.origin).port),
        ...(traced === undefined ? {} : { trace: join(traced, "daemon.log") }),
      });
      expect(daemon.restarted).toBe(true);
      for (const { page, connected } of pages)
        await page.getByText(connected).first().waitFor({ timeout: 60_000 });
      const english = pages[0];
      if (english === undefined) throw Error("No English page");
      await send(english, "Which flag color did we save?");
      await english.page.getByText("The flag was cobalt.").first().waitFor({ timeout: 20_000 });
    },
    150_000,
  );

  caseOf(
    "17. a deep link and a reload restore a thread with a real id",
    async () => {
      for (const language of languages) {
        const { page } = await paired(language);
        await openThread(page, threadOf("tool-turn", language));
        await page.getByText("The marker was amber.").waitFor();
        await page.reload({ waitUntil: "load" });
        await page.getByText("The marker was amber.").waitFor({ timeout: 20_000 });
        expect(new URL(page.url()).pathname).toBe(`/c/${served().threads["tool-turn"]}`);
      }
    },
    90_000,
  );
});
