import { existsSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { chromium, type Page } from "playwright";
import * as v from "valibot";
import {
  CommandReceiptSchema,
  DEFAULT_DEVICE_PERMISSIONS,
  PairingCompletedSchema,
  PairingPendingSchema,
  PrincipalIdSchema,
  type CommandReceipt,
  type PermissionItem,
  type TerminalGrid,
  type TerminalSession,
} from "@kraka/protocol";
import { connectDevice } from "../common/paired-project";
import { commandId } from "../shared/command-id";
import { terminate, within } from "../shared/replay-process";
import { Journal } from "../shared/journal";
import type { terminalSite } from "./terminal-live";

export type Site = Awaited<ReturnType<typeof terminalSite>>;
/** What the page's terminal view reports. The page module itself needs DOM types, so it is not imported here. */
type BrowserTerminalView = {
  session: TerminalSession | null;
  text: string;
  next: string;
  lease: string | null;
  ended: string | null;
};
const modulePath = "/assets/browser-host.js";
/** A console host may put cursor and colour sequences between the characters it echoes. */
export const plainText = (text: string) => Bun.stripANSI(text);
const escapes = "\\u001b\\[[0-9;?]*[ -/]*[@-~]|\\u001b\\][^\\u0007\\u001b]*(?:\\u0007|\\u001b\\\\)";

/** CI uses the Chromium that Playwright 1.56.1 ships. A developer machine uses its installed Google Chrome. */
export function phoneBrowserPath() {
  if (process.env.KRAKA_BROWSER === "chromium") return chromium.executablePath();
  const candidates =
    process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
      : process.platform === "win32"
        ? [
            join(
              process.env.PROGRAMFILES ?? "C:\\Program Files",
              "Google/Chrome/Application/chrome.exe",
            ),
            join(
              process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)",
              "Google/Chrome/Application/chrome.exe",
            ),
          ]
        : ["google-chrome", "chromium", "chromium-browser"].map((name) => Bun.which(name) ?? "");
  return candidates.find((path) => path && existsSync(path)) ?? null;
}

const versionSchema = v.object({
  Browser: v.string(),
  "Protocol-Version": v.string(),
  webSocketDebuggerUrl: v.string(),
});
/** Start a phone-sized browser on the daemon's loopback page with a profile of its own. */
export async function launchPhone(executable: string, profileDir: string, startUrl: string) {
  const child = Bun.spawn(
    [
      executable,
      "--headless",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []),
      startUrl,
    ],
    { stdout: "ignore", stderr: "pipe" },
  );
  const listening = Promise.withResolvers<string>();
  const stderr = createInterface({ input: Readable.fromWeb(child.stderr) });
  let tail = "";
  stderr.on("line", (line) => {
    tail = (tail + line + "\n").slice(-2000);
    const endpoint = /^DevTools listening on (ws:\/\/\S+)$/.exec(line.trim())?.[1];
    if (endpoint) listening.resolve(endpoint);
  });
  stderr.on("close", () => listening.reject(Error("Browser exited before DevTools: " + tail)));
  // The browser also publishes the endpoint in its profile. Either notice is enough.
  const published = join(profileDir, "DevToolsActivePort");
  const readPublished = () => {
    try {
      const [port, path] = readFileSync(published, "utf8").split("\n");
      if (port && path?.startsWith("/devtools/"))
        listening.resolve(`ws://127.0.0.1:${port}${path}`);
    } catch {
      // Not written yet. The next change to the profile directory reads it again.
    }
  };
  const watcher = watch(profileDir, readPublished);
  void listening.promise.then(
    () => watcher.close(),
    () => watcher.close(),
  );
  readPublished();
  async function stop() {
    await terminate(child);
    stderr.close();
  }
  try {
    const endpoint = await within(listening.promise, 30000, "Browser DevTools endpoint");
    const version = v.parse(
      versionSchema,
      await (await fetch("http://" + new URL(endpoint).host + "/json/version")).json(),
    );
    const browser = await chromium.connectOverCDP(endpoint);
    const context = browser.contexts()[0];
    if (!context) throw Error("Missing default browser context");
    const page = context.pages()[0] ?? (await context.newPage());
    await page.setViewportSize({ width: 390, height: 844 });
    return {
      page,
      build: { browser: version.Browser, protocol: version["Protocol-Version"] },
      /** Ask the browser itself to quit, then wait for its process. */
      async close() {
        try {
          const cdp = await browser.newBrowserCDPSession();
          await cdp.send("Browser.close").catch(() => {});
          await within(child.exited, 10000, "Phone browser exit");
        } finally {
          await stop();
        }
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
type Phone = Awaited<ReturnType<typeof launchPhone>>;

async function phase(page: Page, name: string) {
  await page.locator("output").getByText(name, { exact: true }).waitFor({ timeout: 15000 });
}
/** Register the browser's own device key through the page, with the host approving at its console. */
export async function pairPhone(site: Site, page: Page, rights: readonly PermissionItem[]) {
  const invitation = site.invitation;
  if (!invitation) throw Error("Missing pairing invitation");
  // The page is already open on the daemon's origin. It takes the invitation the way a person types it in.
  const link = new URLSearchParams(new URL(invitation.url).hash.slice(1));
  const fill = async (label: string, parameter: string) =>
    page.getByLabel(label, { exact: true }).fill(link.get(parameter) ?? "");
  await page.getByRole("button", { name: "Confirm host" }).waitFor({ timeout: 15000 });
  await fill("Environment ID", "environmentId");
  await fill("Public key", "publicKey");
  await fill("Key version", "keyVersion");
  await page.getByRole("button", { name: "Confirm host" }).click();
  await phase(page, "helloVerified");
  await fill("Project ID", "projectId");
  await fill("Invite ID", "inviteId");
  for (const right of DEFAULT_DEVICE_PERMISSIONS)
    await page.getByLabel(right, { exact: true }).setChecked(rights.includes(right));
  await page.getByRole("button", { name: "Request pairing" }).click();
  const pending = await site.daemon.next(PairingPendingSchema);
  if (!Bun.deepEquals([...pending.permissions].sort(), [...rights].sort()))
    throw Error("Phone asked for other rights: " + pending.permissions.join(","));
  await page.locator("#application").waitFor({ timeout: 15000 });
  await site.daemon.input("approve " + pending.requestId + " " + pending.confirmationCode);
  await site.daemon.next(PairingCompletedSchema);
  await phase(page, "sendable");
  const principal: unknown = await page.evaluate(async (path) => {
    const m = await import(path);
    const snapshot = m.pageSession?.snapshot();
    return snapshot?.phase === "sendable" ? snapshot.authorization.principal.id : null;
  }, modulePath);
  return v.parse(PrincipalIdSchema, principal);
}

/** Drive the terminal view of the phone page. Every wait resolves on an installed update inside the page. */
export function phoneTerminal(page: Page) {
  const call = <T>(label: string, run: Promise<T>) => within(run, 20000, "Phone " + label);
  const receipt = (value: unknown) => v.parse(CommandReceiptSchema, value);
  return {
    async open(session: TerminalSession, grid: TerminalGrid) {
      await page.getByLabel("Terminal thread").fill(session.threadId);
      await page.getByLabel("Terminal ID").fill(session.terminalId);
      await page.getByLabel("Generation").fill(session.generation);
      await page.getByLabel("Columns").fill(String(grid.cols));
      await page.getByLabel("Rows").fill(String(grid.rows));
      await page.getByRole("button", { name: "Open terminal" }).click();
      await page.getByLabel("Terminal output").waitFor({ timeout: 15000 });
    },
    view: () =>
      page.evaluate(async (path) => {
        const m = await import(path);
        return m.pageTerminal.view() as BrowserTerminalView;
      }, modulePath),
    /** The page's view once its installed output contains this text. */
    installed: (text: string) =>
      call(
        "installs " + text,
        page.evaluate(
          async ({ path, text, escapes }) => {
            const m = await import(path);
            const sequence = new RegExp(escapes, "g");
            return m.pageTerminal.wait((view: BrowserTerminalView) =>
              view.text.replace(sequence, "").includes(text) ? { ...view } : null,
            ) as Promise<BrowserTerminalView>;
          },
          { path: modulePath, text, escapes },
        ),
      ),
    /** The page's view once the environment confirmed this grid to it. */
    grid: ({ cols, rows }: TerminalGrid) =>
      call(
        `receives ${cols}x${rows}`,
        page.evaluate(
          async ({ path, cols, rows }) => {
            const m = await import(path);
            return m.pageTerminal.wait((view: BrowserTerminalView) =>
              view.session &&
              "grid" in view.session &&
              view.session.grid.cols === cols &&
              view.session.grid.rows === rows
                ? { ...view }
                : null,
            ) as Promise<BrowserTerminalView>;
          },
          { path: modulePath, cols, rows },
        ),
      ),
    async control() {
      return receipt(
        await call(
          "control receipt",
          page.evaluate(async (path) => (await import(path)).pageTerminal.control(), modulePath),
        ),
      );
    },
    async write(keys: string, id: string, lease?: string) {
      return receipt(
        await call(
          "write receipt",
          page.evaluate(
            async ({ path, keys, id, lease }) =>
              (await import(path)).pageTerminal.write(keys, id, lease),
            { path: modulePath, keys, id, lease },
          ),
        ),
      );
    },
    async detach() {
      return receipt(
        await call(
          "detach receipt",
          page.evaluate(async (path) => (await import(path)).pageTerminal.detach(), modulePath),
        ),
      );
    },
  };
}

type Line =
  | CommandReceipt
  | { kind: "terminal.state"; subscriptionId: string; session: TerminalSession }
  | {
      kind: "terminal.snapshot" | "terminal.output" | "terminal.gap";
      subscriptionId: string;
      from: string;
      to?: string;
      head: string;
      bytes: string;
    };
/** Attach the installed CLI as the desktop device and sign control, input and size through its connection. */
export async function desktopTerminal(
  site: Site,
  session: Pick<TerminalSession, "terminalId" | "generation">,
  grid: TerminalGrid,
  after = "0",
) {
  const { bin, env, cwd, state } = site.site;
  const child = Bun.spawn(
    [
      bin,
      "terminal",
      "attach",
      "--state-dir",
      state,
      "--thread",
      site.thread,
      "--terminal",
      session.terminalId,
      "--generation",
      session.generation,
      "--after",
      after,
      "--cols",
      String(grid.cols),
      "--rows",
      String(grid.rows),
    ],
    { env, cwd, stdout: "pipe", stderr: "pipe" },
  );
  const errors = new Response(child.stderr).text();
  const reader = createInterface({ input: Readable.fromWeb(child.stdout) });
  const lines = new Journal<Line>();
  reader.on("line", (line) => lines.push(JSON.parse(line)));
  const ended = child.exited.then(async (code) => {
    reader.close();
    if (code !== 0) throw Error("Terminal attach failed: " + (await errors));
  });
  void ended.catch(() => {});
  const until = async <T extends Line>(
    label: string,
    match: (line: Line) => line is T,
    since = 0,
  ): Promise<T> => {
    const line = await Promise.race([
      lines.until(match, since, 20000).catch((error) => {
        throw Error("Desktop CLI did not print " + label, { cause: error });
      }),
      ended.then(() => {
        throw Error("Desktop CLI exited before " + label);
      }),
    ]);
    if (!match(line)) throw Error("Unexpected desktop line");
    return line;
  };
  async function command(verb: string, ...args: string[]) {
    const p = Bun.spawn([bin, "terminal", verb, "--subscription", subscriptionId, ...args], {
      env,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, out, err] = await Promise.all([
      p.exited,
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
    ]);
    if (!out.trim()) throw Error(`Terminal ${verb} failed (${code}): ${err}`);
    return out.trim();
  }
  let subscriptionId = "";
  try {
    const bound = await until(
      "the attach receipt",
      (line): line is Extract<CommandReceipt, { kind: "accepted" }> =>
        line.kind === "accepted" && line.result.kind === "subscriptionOpened",
    );
    if (bound.result.kind !== "subscriptionOpened") throw Error("Missing subscription");
    subscriptionId = bound.result.subscriptionId;
    type Block = Extract<Line, { bytes: string }>;
    const snapshot = await until(
      "the first snapshot",
      (line): line is Block => line.kind === "terminal.snapshot",
    );
    const blocks = () =>
      lines.items.filter(
        (line): line is Block =>
          line.kind === "terminal.snapshot" ||
          line.kind === "terminal.output" ||
          line.kind === "terminal.gap",
      );
    const bytes = () => Buffer.concat(blocks().map((b) => Buffer.from(b.bytes, "base64")));
    const plain = () => plainText(bytes().toString());
    return {
      subscriptionId,
      lines,
      snapshot,
      /** The next byte this device has not installed. */
      cursor() {
        const last = blocks().at(-1);
        return last ? (last.kind === "terminal.snapshot" ? last.head : (last.to ?? "0")) : after;
      },
      text: plain,
      /** Resolve once the installed output of this attachment contains the text. */
      async installed(text: string) {
        for (;;) {
          const seen = lines.items.length;
          if (plain().includes(text)) return;
          await until("output containing " + text, (line): line is Block => "bytes" in line, seen);
        }
      },
      /** The live blocks printed from line `since` on, once together they contain the text. */
      async live(text: string, since: number) {
        for (;;) {
          const seen = lines.items.length;
          const found = lines.items
            .slice(since)
            .filter((line): line is Block => line.kind === "terminal.output");
          if (Buffer.concat(found.map((b) => Buffer.from(b.bytes, "base64"))).includes(text))
            return found;
          await until(
            "live output containing " + text,
            (line): line is Block => "bytes" in line,
            seen,
          );
        }
      },
      /** The grid in the last state this attachment printed. */
      lastGrid() {
        const state = lines.items
          .filter(
            (line): line is Extract<Line, { kind: "terminal.state" }> =>
              line.kind === "terminal.state",
          )
          .at(-1);
        return state && "grid" in state.session ? state.session.grid : null;
      },
      grid: ({ cols, rows }: TerminalGrid, since = 0) =>
        until(
          `a ${cols}x${rows} state`,
          (line): line is Extract<Line, { kind: "terminal.state" }> =>
            line.kind === "terminal.state" &&
            "grid" in line.session &&
            line.session.grid.cols === cols &&
            line.session.grid.rows === rows,
          since,
        ),
      control: async (id?: string) =>
        v.parse(
          CommandReceiptSchema,
          JSON.parse(await command("control", ...(id ? ["--command-id", id] : []))),
        ),
      write: async (lease: string, text: string, id: string) =>
        v.parse(
          CommandReceiptSchema,
          JSON.parse(await command("write", "--lease", lease, "--text", text, "--command-id", id)),
        ),
      resize: async (to: TerminalGrid) =>
        v.parse(
          CommandReceiptSchema,
          JSON.parse(await command("resize", "--cols", String(to.cols), "--rows", String(to.rows))),
        ),
      async detach() {
        const out = JSON.parse(await command("detach"));
        if (out.subscriptionId !== subscriptionId) throw Error("Terminal detach unconfirmed");
        await within(ended, 10000, "Owning attach exit");
      },
      async close() {
        await terminate(child);
        await errors;
      },
    };
  } catch (error) {
    await terminate(child);
    await errors;
    throw error;
  }
}

/** The owner extends the phone's rights on the real thread. */
export async function grantInput(site: Site, principalId: v.InferOutput<typeof PrincipalIdSchema>) {
  const invitation = site.invitation;
  if (!invitation) throw Error("Missing daemon origin");
  const owner = await connectDevice(
    new URL(invitation.url).origin,
    site.identity,
    site.owner.device,
    site.owner.principal,
  );
  try {
    const granted = await owner.request({
      method: "access.grant",
      commandId: commandId(),
      payload: {
        principalId,
        target: { kind: "thread", threadId: site.thread },
        permission: "term.input",
        modeCeiling: "ask",
        inheritance: "targetOnly",
      },
    });
    if (granted.kind !== "accepted") throw Error("Input grant denied: " + JSON.stringify(granted));
  } finally {
    owner.close();
  }
}

type Observation = Site["events"]["items"][number];
const brief = (e: Observation) =>
  e.kind === "settled"
    ? {
        settled: e.commandId,
        generation: e.address?.generation,
        writes: e.writes,
        resizes: e.resizes,
        confirmedGrid: e.grid,
      }
    : e.kind === "grid"
      ? { childGrid: { cols: e.cols, rows: e.rows } }
      : e.kind === "headCommitted"
        ? { headCommitted: e.through, bytes: Buffer.from(e.bytes ?? "", "base64").length }
        : e.kind === "line" || e.kind === "lines"
          ? { [e.kind]: e.text ?? e.lines }
          : { [e.kind]: e.session?.generation ?? e.current?.generation ?? true };
/**
 * Wait for one private observation from the daemon or the child in the PTY.
 * A timeout says what was awaited and lists, in order, everything that arrived instead.
 */
export async function observed(
  site: Site,
  label: string,
  match: (event: Observation) => boolean,
  since: number,
  context?: () => unknown,
) {
  try {
    return await site.events.until(match, since);
  } catch (cause) {
    const seen = site.events.items.slice(since).map(brief);
    const extra = context
      ? " Context: " + JSON.stringify(await Promise.resolve().then(context).catch(String))
      : "";
    throw Error(
      `Waited for ${label} and it did not arrive. Observed since the wait began (${seen.length}): ${JSON.stringify(seen)}.${extra}`,
      { cause },
    );
  }
}
/** The writer's report for one resolved operation, with its cumulative native call counts. */
export async function settled(site: Site, id: string, since: number) {
  const event = await observed(
    site,
    "the writer to settle command " + id,
    (e) => e.kind === "settled" && e.commandId === id,
    since,
  );
  if (event.writes === undefined || event.resizes === undefined || !event.address)
    throw Error("Incomplete settled report");
  return { address: event.address, writes: event.writes, resizes: event.resizes };
}
/**
 * Ask the child inside the PTY for its grid and wait until it reports the expected one.
 * `ends` adds what each viewer last heard, so a timeout shows all three sizes side by side.
 */
export async function childGrid(
  site: Site,
  { cols, rows }: TerminalGrid,
  since: number,
  ends?: () => unknown,
) {
  site.ask("sample-grid");
  return observed(
    site,
    `the child in the PTY to report ${cols}x${rows}`,
    (e) => e.kind === "grid" && e.cols === cols && e.rows === rows,
    since,
    ends,
  );
}
export type { Phone };
