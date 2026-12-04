// Live cases 6; required groups ["1.", "2.", "3.", "4.", "5.", "6."]
import { afterAll, beforeAll, expect } from "bun:test";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "node:tls";
import { chromium, type BrowserContext, type Page } from "playwright";
import { certificate } from "../fixtures/shared/browser-cert";
import { liveCase, watchSockets } from "../fixtures/shared/live-report";
import { repositoryRoot } from "../fixtures/shared/repository";
import { buildInterface } from "../fixtures/web/web-build";
import { startWebDaemon } from "../fixtures/web/web-daemon-client";

type Daemon = Awaited<ReturnType<typeof startWebDaemon>>;
type Say = (key: string, args?: Readonly<Record<string, string | number>>) => string;
interface Application {
  readonly requestId: string;
  readonly inviteId: string;
  readonly confirmationCode: string;
  readonly pageOrigin?: string;
}
interface Tls {
  readonly cert: string;
  readonly key: string;
  readonly ca: string;
  readonly publicOrigin: string;
}

let say: Say = () => {
  throw Error("The interface text is not loaded");
};
let scratch = "";
let site = "";
let machineA: Daemon | undefined;
let machineB: Daemon | undefined;
let tlsA: Tls | undefined;
let tlsB: Tls | undefined;
let context: BrowserContext | undefined;
let page: Page | undefined;
const trail: string[] = [];
const toB: string[] = [];
const violations: string[] = [];
const step = (what: string) => {
  trail.push(what);
  if (trail.length > 40) trail.splice(0, trail.length - 40);
};
const caseOf = liveCase("browser-machines", () => ({
  pages: page ? [{ label: "page", page }] : [],
  daemon: `A:\n${machineA?.tail() ?? ""}\nB:\n${machineB?.tail() ?? ""}`,
  trail,
}));

function headlessShell() {
  const root =
    process.env.PLAYWRIGHT_BROWSERS_PATH ??
    join(
      homedir(),
      process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright",
    );
  const found = Array.from(
    new Bun.Glob("chromium_headless_shell-*/*/chrome-headless-shell").scanSync({
      cwd: root,
      onlyFiles: true,
    }),
  )
    .sort()
    .at(-1);
  return found ? join(root, found) : undefined;
}

function escaped(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean, ms = 20_000) {
  const end = Date.now() + ms;
  let value = await read();
  while (!done(value)) {
    if (Date.now() > end) throw Error(`Timed out waiting, last saw ${JSON.stringify(value)}`);
    await Bun.sleep(150);
    value = await read();
  }
  return value;
}

function held<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw Error(`${what} is not running`);
  return value;
}

const a = () => held(machineA, "Machine A");
const b = () => held(machineB, "Machine B");
const view = () => held(page, "The page");

async function spki(pem: string) {
  const der = new X509Certificate(pem).publicKey.export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("base64");
}

function upgrade(daemon: Daemon, tls: Tls, from: string, target?: string) {
  const url = new URL(daemon.origin);
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  return new Promise<string>((resolve, reject) => {
    const socket = connect(
      { host: "127.0.0.1", port: Number(url.port), servername: url.hostname, ca: tls.ca },
      () => {
        socket.write(
          [
            `GET ${target ?? `/ws?nonce=${nonce}`} HTTP/1.1`,
            `Host: ${url.host}`,
            "Connection: Upgrade",
            "Upgrade: websocket",
            "Sec-WebSocket-Version: 13",
            `Sec-WebSocket-Key: ${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64")}`,
            `Origin: ${from}`,
            "",
            "",
          ].join("\r\n"),
        );
      },
    );
    let text = "";
    socket.setEncoding("latin1");
    socket.on("data", (chunk: string) => {
      text += chunk;
      if (text.includes("\r\n")) {
        socket.destroy();
        resolve(text.split("\r\n")[0] ?? "");
      }
    });
    socket.on("error", reject);
    socket.on("end", () => resolve(text.split("\r\n")[0] ?? ""));
  });
}

async function startB(port?: number, stateDir?: string, daemonScratch?: string) {
  const tls = held(tlsB, "B's certificate");
  machineB = await startWebDaemon({
    interfaceDirectory: site,
    stateDir: stateDir ?? join(scratch, "machine-b"),
    ...(daemonScratch === undefined ? {} : { scratch: daemonScratch }),
    ...(port === undefined ? {} : { port }),
    tls,
    machineLabel: "Lantern",
  });
  return machineB;
}

async function shot(name: string) {
  const directory = process.env.KRAKA_WEB_SHOTS;
  if (directory !== undefined) await view().screenshot({ path: join(directory, `${name}.png`) });
}

function turn(text: string) {
  return view()
    .locator('article[data-slot="turn"]')
    .filter({ hasText: text })
    .first()
    .waitFor({ timeout: 30_000 });
}

function machineRow(id: string) {
  return view().locator(`[data-slot="machines"] [data-slot="machine"][data-machine="${id}"]`);
}

function remoteId() {
  const id = /environmentId=([^&]+)/.exec(b().pairingUrl)?.[1];
  if (id === undefined) throw Error("Machine B has no environment id");
  return decodeURIComponent(id);
}

async function settingsMachines() {
  step("open settings/machines");
  await view().goto(new URL("/settings/machines", a().origin).href, { waitUntil: "load" });
  await view().locator('[data-slot="machines"]').waitFor();
}

beforeAll(async () => {
  const texts = (await import(
    join(repositoryRoot, "packages/interface-core/src/text/texts.ts")
  )) as { readonly sayIn: (language: "en" | "zh") => Say };
  say = texts.sayIn("en");
  scratch = await mkdtemp(join(tmpdir(), "kraka-browser-machines-"));
  site = await buildInterface(join(scratch, "web"));
  const certA = await certificate(scratch, "a", "DNS:a.kraka.test,IP:127.0.0.1");
  const certB = await certificate(scratch, "b", "DNS:b.kraka.test,IP:127.0.0.1");
  tlsA = { ...certA, publicOrigin: "https://a.kraka.test" };
  tlsB = { ...certB, publicOrigin: "https://b.kraka.test" };
  await startB();
  machineA = await startWebDaemon({
    interfaceDirectory: site,
    stateDir: join(scratch, "machine-a"),
    tls: tlsA,
    linkedOrigins: [b().origin],
    machineLabel: "Harbor",
  });
  const pins = await Promise.all([certA.cert, certB.cert].map((file) => readFile(file, "utf8")));
  const executablePath = headlessShell();
  context = await chromium.launchPersistentContext(join(scratch, "profile"), {
    ...(executablePath ? { executablePath } : { channel: "chrome" }),
    headless: true,
    viewport: { width: 1240, height: 860 },
    locale: "en-US",
    args: [
      "--host-resolver-rules=MAP a.kraka.test 127.0.0.1, MAP b.kraka.test 127.0.0.1",
      `--ignore-certificate-errors-spki-list=${(await Promise.all(pins.map(spki))).join(",")}`,
    ],
  });
  await watchSockets(context);
  await context.addInitScript(
    'document.addEventListener("securitypolicyviolation",e=>console.error("csp "+e.violatedDirective+" "+e.blockedURI))',
  );
  page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(20_000);
  const remote = new URL(b().origin).host;
  page.on("request", (request) => {
    if (new URL(request.url()).host === remote) toB.push(`${request.method()} ${request.url()}`);
  });
  page.on("console", (message) => {
    if (message.text().startsWith("csp ")) violations.push(message.text());
  });
}, 300_000);

afterAll(async () => {
  await context?.close().catch(() => undefined);
  await machineA?.stop().catch(() => undefined);
  await machineB?.stop().catch(() => undefined);
  if (scratch) await rm(scratch, { recursive: true, force: true });
}, 60_000);

caseOf(
  "1. the page served by machine A pairs with A and links only its own origins",
  async () => {
    const loopback = new URL("/", a().origin);
    loopback.hostname = "127.0.0.1";
    const served = await fetch(loopback.href, {
      tls: { ca: held(tlsA, "A's certificate").ca },
    } as RequestInit);
    const policy = served.headers.get("content-security-policy") ?? "";
    expect(policy).toContain(
      `connect-src 'self' ${a().origin.replace("https", "wss")} ${b().origin} ${b().origin.replace("https", "wss")};`,
    );
    expect(policy).not.toContain("*");
    step("pair with A");
    const invited = (await a().request("invite", { scope: "environment" })) as { url: string };
    await view().goto(invited.url, { waitUntil: "load" });
    await view()
      .getByRole("button", { name: say("act.pair.trust") })
      .click();
    await view()
      .getByRole("button", { name: say("act.pair.request") })
      .click();
    await until(
      async () => ((await a().request("pending")) as Application[]).length,
      (count) => count > 0,
    );
    await a().request("approve");
    const connected = new RegExp(
      `${escaped(say("say.conn.remote"))}.*${escaped(say("say.conn.connected"))}`,
    );
    await view().getByText(connected).first().waitFor({ timeout: 30_000 });
    await settingsMachines();
    await until(
      () => view().locator('[data-slot="machines"] [data-slot="machine"]').count(),
      (count) => count === 1,
    );
    await machineRow("local").getByText("Harbor").waitFor();
  },
  180_000,
);

caseOf(
  "2. pasting B's invite adds B once the person has compared the codes",
  async () => {
    await settingsMachines();
    const invited = (await b().request("invite", { scope: "environment" })) as {
      url: string;
      inviteId: string;
    };
    await view().locator('button[data-slot="add-machine"]').click();
    const dialog = view().locator('[data-slot="add-machine"]').last();
    await dialog.getByLabel(say("say.mach.link")).fill(invited.url);
    await view()
      .getByRole("button", { name: say("act.mach.continue") })
      .click();
    const code = (await dialog.locator('[data-slot="pairing-code"]').innerText()).replace(
      /\s/g,
      "",
    );
    expect(code).toMatch(/^\d{6}$/);
    await shot("02-code");
    const listed = await until(
      async () => (await b().request("pending")) as Application[],
      (pending) => pending.some((held) => held.inviteId === invited.inviteId),
    );
    const application = listed.find((held) => held.inviteId === invited.inviteId);
    if (application === undefined) throw Error("No application reached B");
    expect(application.confirmationCode).toBe(code);
    step("approve on B after comparing codes");
    await b().request("approve", { requestId: application.requestId });
    await dialog.getByText(say("say.mach.added", { name: "Lantern" })).waitFor({ timeout: 30_000 });
    await view()
      .getByRole("button", { name: say("act.mach.done") })
      .click();
    await machineRow(remoteId()).getByText("Lantern").waitFor();
    await until(
      () => machineRow(remoteId()).getAttribute("data-status"),
      (status) => status === "online",
      30_000,
    );
  },
  120_000,
);

caseOf(
  "3. B's projects and threads appear in A's page as B's, and a B thread opens and reloads",
  async () => {
    const id = remoteId();
    const rows = view().locator(`nav#sidebar [data-machine="${id}"][data-thread]`);
    await view().goto(new URL("/", a().origin).href, { waitUntil: "load" });
    await until(
      () => rows.count(),
      (count) => count === 1 + Object.keys(b().threads).length,
      30_000,
    );
    await until(
      () => view().locator('nav#sidebar [data-machine="local"][data-thread]').count(),
      (count) => count === 1 + Object.keys(a().threads).length,
      30_000,
    );
    await shot("03-sidebar");
    const thread = b().threads.conversation;
    if (thread === undefined) throw Error("B has no conversation thread");
    expect(a().threads.conversation).not.toBe(thread);
    step("open B's thread");
    await view()
      .locator(`nav#sidebar [data-machine="${id}"][data-thread="${thread}"] a`)
      .first()
      .dispatchEvent("click");
    await view().waitForURL(`**/c/${id}/${thread}`);
    await turn("Saved the flag color cobalt.");
    await view().reload({ waitUntil: "load" });
    expect(new URL(view().url()).pathname).toBe(`/c/${id}/${thread}`);
    await turn("Saved the flag color cobalt.");
    await until(
      () => view().locator('[data-slot="machine-line"]').count(),
      (count) => count === 0,
    );
  },
  120_000,
);

caseOf(
  "4. a file attached in B's thread goes to B over B's socket and nothing else reaches B over HTTP",
  async () => {
    const id = remoteId();
    const thread = b().threads.compact;
    if (thread === undefined) throw Error("B has no compact thread");
    await view().goto(new URL(`/c/${id}/${thread}`, a().origin).href, { waitUntil: "load" });
    const composer = view().getByRole("textbox", { name: say("say.composer.label") });
    await composer.waitFor({ timeout: 30_000 });
    await view()
      .locator('form input[type="file"]')
      .first()
      .setInputFiles({
        name: "amber-note.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("amber\n"),
      });
    await composer.click();
    await view().keyboard.type("Note the color amber.");
    await view()
      .locator("form", { has: composer })
      .locator('button[type="submit"]:enabled')
      .waitFor({ timeout: 30_000 });
    await view().keyboard.press("Enter");
    const prompt = view()
      .locator('main [data-slot="prompt"]')
      .filter({ hasText: "Note the color amber." });
    await prompt.waitFor({ timeout: 30_000 });
    await prompt.getByText("amber-note.txt").waitFor({ timeout: 30_000 });
    await shot("04-attachment");
    await until(
      async () => ((await b().request("rounds", { threadId: thread })) as unknown[]).length,
      (count) => count >= 2,
      30_000,
    );
    expect(toB).toEqual([]);
    expect(violations).toEqual([]);
  },
  120_000,
);

caseOf(
  "5. B going away leaves A working, says B is offline, and B comes back on its own",
  async () => {
    const id = remoteId();
    const old = b();
    const port = Number(new URL(old.origin).port);
    step("stop B");
    await old.kill();
    await settingsMachines();
    await until(
      () => machineRow(id).getAttribute("data-status"),
      (status) => status === "offline",
      30_000,
    );
    await machineRow("local").getByText("Harbor").waitFor();
    await shot("05-offline-machines");
    await until(
      () => machineRow("local").getAttribute("data-status"),
      (status) => status === "online",
      30_000,
    );
    const thread = old.threads.conversation;
    await view().goto(new URL(`/c/${id}/${thread}`, a().origin).href, { waitUntil: "load" });
    await view().locator('[data-slot="machine-line"]').waitFor({ timeout: 30_000 });
    await shot("05-offline-line");
    const local = a().threads.conversation;
    await view().goto(new URL(`/c/${local}`, a().origin).href, { waitUntil: "load" });
    await turn("Saved the flag color cobalt.");
    await settingsMachines();
    step("restart B");
    await startB(port, old.stateDir, old.scratch);
    await until(
      () => machineRow(id).getAttribute("data-status"),
      (status) => status === "online",
      60_000,
    );
  },
  150_000,
);

caseOf(
  "6. other origins cannot reach B, and removing B forgets this page on B",
  async () => {
    const id = remoteId();
    const tls = held(tlsB, "B's certificate");
    expect(await upgrade(b(), tls, a().origin)).toBe("HTTP/1.1 101 Switching Protocols");
    for (const other of [
      "https://evil.kraka.test",
      "https://a.kraka.test",
      `http://a.kraka.test:${new URL(a().origin).port}`,
      "null",
    ])
      expect([other, await upgrade(b(), tls, other)]).toEqual([other, "HTTP/1.1 403 Rejected"]);
    const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    expect(
      await upgrade(
        b(),
        tls,
        "https://evil.kraka.test",
        `/ws?nonce=${nonce}&invite=${crypto.randomUUID()}`,
      ),
    ).toBe("HTTP/1.1 403 Rejected");
    await settingsMachines();
    step("remove B");
    await machineRow(id).locator('[data-slot="machine-more"]').click();
    await view()
      .getByRole("menuitem", { name: say("act.mach.remove") })
      .click();
    await view()
      .getByRole("alertdialog")
      .getByRole("button", { name: say("act.mach.remove") })
      .click();
    await machineRow(id).waitFor({ state: "detached" });
    await until(
      () => upgrade(b(), tls, a().origin),
      (status) => status === "HTTP/1.1 403 Rejected",
    );
    await view().goto(new URL("/", a().origin).href, { waitUntil: "load" });
    await view().locator('nav#sidebar [data-machine="local"][data-thread]').first().waitFor();
    expect(await view().locator(`nav#sidebar [data-machine="${id}"]`).count()).toBe(0);
    await view().reload({ waitUntil: "load" });
    await settingsMachines();
    await until(
      () => view().locator('[data-slot="machines"] [data-slot="machine"]').count(),
      (count) => count === 1,
    );
    expect(toB).toEqual([]);
  },
  120_000,
);
