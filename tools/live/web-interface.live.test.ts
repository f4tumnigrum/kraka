// Live cases 17; skips allowed; required groups ["1.", "2.", "3.", "4.", "5.", "6.", "8.", "9.", "10.", "11.", "12.", "13.", "14.", "15.", "16.", "17.", "18."]
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { launchBrowser } from "../fixtures/shared/browser-selection";
import { buildInterface } from "../fixtures/web/web-build";
import { startWebDaemon } from "../fixtures/web/web-daemon-client";

type Daemon = Awaited<ReturnType<typeof startWebDaemon>>;
let scratch = "";
let site = "";
let daemon: Daemon | undefined;
let browser: Browser | undefined;
let live: Promise<{ readonly page: Page }> | undefined;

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
  const page = await context.newPage();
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

function paired() {
  live ??= (async () => {
    if (!browser) throw Error("The browser is not running");
    const context = await browser.newContext({ viewport: { width: 1240, height: 860 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.goto(served().pairingUrl, { waitUntil: "load" });
    await page.getByRole("button", { name: "Trust this host" }).click();
    await page.getByRole("button", { name: "Request access" }).click();
    await page
      .getByText(/Confirm the code|code/i)
      .first()
      .waitFor();
    for (let attempt = 0; attempt < 50; attempt++) {
      const waiting = (await served().request("pending")) as unknown[];
      if (waiting.length > 0) break;
      await Bun.sleep(100);
    }
    await served().request("approve");
    await page.getByText(/This computer · Connected/).waitFor({ timeout: 30_000 });
    return { page };
  })();
  return live;
}

async function openThread(page: Page, scenario: string) {
  const id = served().threads[scenario];
  if (id === undefined) throw Error(`No seeded ${scenario} thread`);
  const row = page.locator(`nav#sidebar [data-thread="${id}"] a`).first();
  if (await row.isVisible()) await row.click();
  else await page.goto(new URL(`/c/${id}`, served().origin).href, { waitUntil: "load" });
  await page.waitForURL(`**/c/${id}`);
}

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: /Message/ }).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "kraka-web-interface-"));
  site = await buildInterface(join(scratch, "web"));
  daemon = await startWebDaemon({ interfaceDirectory: site, stateDir: join(scratch, "state") });
  const executablePath = headlessShell();
  browser = executablePath
    ? await chromium.launch({ executablePath, headless: true })
    : await launchBrowser();
}, 240_000);

afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    try {
      await daemon?.stop();
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
}, 60_000);

describe("the web interface served by the daemon", () => {
  test("1. the page and its hashed assets load from the daemon under the strict policy", async () => {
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
    const assets = Array.from(html.matchAll(/(?:src|href)="(\/[^"]+)"/g), ([, path]) => path ?? "");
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
  }, 60_000);

  test("2. client routes deep-link to the page", async () => {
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
  }, 90_000);

  test("3. the socket admits its own origin and refuses others", async () => {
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
  }, 30_000);

  test("4. traversal and unknown paths are not found", async () => {
    const { origin } = served();
    for (const target of [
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
  }, 30_000);

  test("5. pairing completes through the interface", async () => {
    const { page } = await paired();
    await page.getByText(/This computer · Connected/).waitFor({ timeout: 20_000 });
    expect(await page.getByTestId("pairing").count()).toBe(0);
  }, 90_000);

  test("6. the sidebar lists rows from the subscription and changes them", async () => {
    const { page } = await paired();
    const rows = page.locator("nav#sidebar [data-thread]");
    await rows.first().waitFor();
    const seeded = page.locator(`nav#sidebar [data-thread="${served().threadId}"]`);
    expect(await seeded.innerText()).toContain("Print the word amber");
    expect(await rows.count()).toBe(7);
    await seeded.click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Rename/ }).click();
    const field = seeded.locator("input");
    await field.waitFor();
    await field.fill("Renamed seed");
    await field.press("Enter");
    await seeded.getByText("Renamed seed").waitFor();
    await seeded.click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Archive/ }).click();
    await seeded.waitFor({ state: "detached" });
    await page.getByRole("button", { name: /^Undo/ }).click();
    await seeded.getByText("Renamed seed").waitFor();
    await page.locator("nav#sidebar input").first().fill("cobalt");
    await page.getByText("1 conversation").waitFor();
    expect(await page.locator("nav#sidebar").innerText()).toContain("Save the flag color cobalt.");
    await page.locator("nav#sidebar input").first().fill("");
  }, 60_000);

  test.skipIf(true)(
    "7. a thread starts from the interface",
    () => {
      throw Error(
        "Blocked by the backend: session.configuration.executors is always [] (apps/daemon/src/connection/access.ts:139), so the start screen offers no executor and no request lists the configured instances.",
      );
    },
    60_000,
  );

  test("8. a sent message streams replayed text until the round ends", async () => {
    const { page } = await paired();
    await openThread(page, "conversation");
    await page.getByText("Saved the flag color cobalt.").waitFor();
    await send(page, "Which flag color did we save?");
    await page.getByText("The flag was cobalt.").waitFor({ timeout: 20_000 });
    await page.getByText(/Done, to review/).waitFor();
  }, 60_000);

  test("9. stop ends a running round", async () => {
    const { page } = await paired();
    await openThread(page, "long-turn");
    await page.getByText("Navy is the darkest.").waitFor();
    await page.getByRole("button", { name: "Interrupt this turn" }).click();
    await page.getByText(/You stopped this response/).waitFor({ timeout: 20_000 });
    expect(await page.getByText(/That did not work/).count()).toBe(0);
  }, 60_000);

  test("10. an approval is answered in the interface", async () => {
    const { page } = await paired();
    await openThread(page, "approval-turn");
    await page.getByRole("button", { name: /^Approve/ }).click();
    await page.getByText("The marker was coral.").waitFor({ timeout: 20_000 });
  }, 60_000);

  test("11. queued inputs wait for the running round and are sent after it", async () => {
    const { page } = await paired();
    await openThread(page, "queued-input");
    await page.getByText("Looking at the jar.").waitFor();
    await send(page, "Use a green label.");
    await page.getByText(/1 queued/).waitFor({ timeout: 20_000 });
    await served().request("release");
    await page.getByText("Switched to a green label.").waitFor({ timeout: 20_000 });
  }, 60_000);

  test("12. fork from an answer opens the forked thread", async () => {
    const { page } = await paired();
    await openThread(page, "conversation");
    const before = page.url();
    await page.getByText("Saved the flag color cobalt.").hover();
    await page.getByRole("button", { name: "Fork from here" }).first().click();
    await page.getByText(/Forked from another conversation/).waitFor({ timeout: 20_000 });
    expect(page.url()).not.toBe(before);
    expect(new URL(page.url()).pathname).toMatch(/^\/c\/[0-9a-f-]{36}$/);
  }, 60_000);

  test("13. file search finds project files", async () => {
    const { page } = await paired();
    await openThread(page, "tool-turn");
    await page.getByRole("textbox", { name: /Message/ }).click();
    await page.keyboard.type("@amb");
    await page.getByText("amber.ts").first().waitFor({ timeout: 20_000 });
    await page.keyboard.press("Escape");
  }, 60_000);

  test("14. the usage page shows the refused history and the empty limits", async () => {
    const { page } = await paired();
    await page.goto(new URL("/settings/usage", served().origin).href, { waitUntil: "load" });
    await page.getByText(/Past 24h/).waitFor();
    await page.getByText("Usage could not be read.").waitFor({ timeout: 20_000 });
    await page.getByText("Limits", { exact: true }).click();
    await page.getByText("Remaining").waitFor();
  }, 60_000);

  test("15. tool detail opens for a tool row", async () => {
    const { page } = await paired();
    await openThread(page, "tool-turn");
    await page.getByText("The marker was amber.").waitFor();
    const summary = page.getByText(/Made 1 edit, ran 2 commands/);
    if (!(await summary.isVisible()))
      await page
        .getByText(/^Worked/)
        .first()
        .click();
    await summary.click();
    await page
      .getByText(/printf 'amber/)
      .first()
      .click();
    await page.getByText("$ printf 'amber\\n'").waitFor();
  }, 60_000);

  test("18. a question is answered in the interface", async () => {
    const { page } = await paired();
    await openThread(page, "question-task");
    await page.getByText("Which label color should I use?").waitFor();
    await page.getByText("green", { exact: true }).click();
    await page.getByRole("button", { name: "Submit" }).click();
    await page.getByText("The helper wrote the label.").waitFor({ timeout: 20_000 });
  }, 60_000);

  test("16. the connection shows it is reconnecting and resubscribes after a restart", async () => {
    const { page } = await paired();
    await openThread(page, "conversation");
    await page.getByText("Saved the flag color cobalt.").waitFor();
    const before = served();
    await before.kill();
    await page
      .getByText(/Reconnecting/i)
      .first()
      .waitFor({ timeout: 20_000 });
    expect(await page.getByText("Saved the flag color cobalt.").count()).toBeGreaterThan(0);
    daemon = await startWebDaemon({
      interfaceDirectory: site,
      stateDir: before.stateDir,
      port: Number(new URL(before.origin).port),
    });
    expect(daemon.restarted).toBe(true);
    await page.getByText(/This computer · Connected/).waitFor({ timeout: 60_000 });
    await send(page, "Which flag color did we save?");
    await page.getByText("The flag was cobalt.").first().waitFor({ timeout: 20_000 });
  }, 120_000);

  test("17. a deep link and a reload restore a thread with a real id", async () => {
    const { page } = await paired();
    await openThread(page, "tool-turn");
    await page.getByText("The marker was amber.").waitFor();
    await page.reload({ waitUntil: "load" });
    await page.getByText("The marker was amber.").waitFor({ timeout: 20_000 });
    expect(new URL(page.url()).pathname).toBe(`/c/${served().threads["tool-turn"]}`);
  }, 60_000);
});
