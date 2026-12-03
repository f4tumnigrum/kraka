// Live cases 4; skips allowed; required groups ["1.", "2.", "3.", "4."]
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
let daemon: Daemon | undefined;
let browser: Browser | undefined;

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

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "kraka-web-interface-"));
  const site = await buildInterface(join(scratch, "web"));
  daemon = await startWebDaemon({ interfaceDirectory: site });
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

  const pending = {
    pairing:
      "Needs the pairing screen in apps/web/src/features/pairing to drive the browser link: open daemon.pairingUrl, apply, then daemon.request('approve') and expect the live sidebar.",
    sidebar:
      "Needs apps/web/src/platform/live to fill the sidebar from the list subscription: the seeded project and thread (daemon.projectId, daemon.threadId) must show as rows.",
    start:
      "Needs the live platform to send thread.start and the browser daemon to route it: listenBrowserDaemon only routes forge.account, project.repositorySource, project.register and thread.rename today.",
    send: "Needs thread.start/thread.send over the browser link and a fresh replay per turn: the writer holds one codex/basic-turn replay, whose text is 'amber'.",
    stop: "Needs the stop control wired to the live platform; the codex/interrupt recording does not load in the replay adapter.",
    approval:
      "No replay recording provides an approval: only fixtures/executors/codex/basic-turn.jsonl loads in createReplayAdapter.",
    queue: "Needs queued inputs and queue edits over the browser link in the live platform.",
    fork: "Needs fork and revert requests over the browser link in the live platform.",
    search: "Needs workspace file search over the browser link in the live platform.",
    quota: "Needs account quota and usage reads in the live platform to render their empty states.",
    tool: "Needs a recording with tool calls and the tool detail view on live rounds.",
    offline:
      "Needs the live platform's offline banner and resubscription, and a web-daemon restart on the same state directory (the fixture reseeds and rebootstraps its owner today).",
  } as const;
  const later = (name: keyof typeof pending) => () => {
    throw Error(pending[name]);
  };
  test.skipIf(true)("5. pairing completes through the interface", later("pairing"), 60_000);
  test.skipIf(true)("6. the sidebar lists rows from the subscription", later("sidebar"), 60_000);
  test.skipIf(true)("7. a thread starts from the interface", later("start"), 60_000);
  test.skipIf(true)(
    "8. a sent message streams replayed text until the round ends",
    later("send"),
    60_000,
  );
  test.skipIf(true)("9. stop ends a running round", later("stop"), 60_000);
  test.skipIf(true)("10. an approval is answered in the interface", later("approval"), 60_000);
  test.skipIf(true)("11. queued inputs can be edited", later("queue"), 60_000);
  test.skipIf(true)("12. fork and revert create the expected threads", later("fork"), 60_000);
  test.skipIf(true)("13. file search finds project files", later("search"), 60_000);
  test.skipIf(true)("14. quota and usage show their empty states", later("quota"), 60_000);
  test.skipIf(true)("15. tool detail opens for a tool row", later("tool"), 60_000);
  test.skipIf(true)(
    "16. the offline banner shows and clears after a restart",
    later("offline"),
    60_000,
  );
});
