// Live cases 4; required groups ["1.", "2.", "3.", "4."]
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PermissionItem, TerminalGrid, TerminalSession } from "@kraka/protocol";
import { connectGitClient } from "@kraka/cli-client";
import type { TerminalUpdate } from "@kraka/client-runtime";
import { accepted } from "../fixtures/common/writer-fixture";
import { removeFixtureState } from "../fixtures/shared/replay-process";
import { Journal } from "../fixtures/shared/journal";
import {
  childGrid,
  desktopTerminal,
  grantInput,
  launchPhone,
  observed,
  pairPhone,
  phoneBrowserPath,
  phoneTerminal,
  plainText,
  settled,
  type Site,
} from "../fixtures/terminal/shared-terminal";
import { git, terminalBuild, terminalSite } from "../fixtures/terminal/terminal-live";
import { captureManifest } from "../fixtures/terminal/terminal-manifest";

const desktopGrid = { cols: 120, rows: 24 },
  phoneGrid = { cols: 80, rows: 40 },
  sharedGrid = { cols: 80, rows: 24 };
const viewOnly: PermissionItem[] = ["thread.view", "term.view"];
const browserPath = phoneBrowserPath();
if (!browserPath && process.env.CI === "true") throw Error("The phone browser is not installed");
if (!browserPath) console.info("本机未安装 Google Chrome，跳过需要手机浏览器的用例");
let root: string, bin: string, origin: string, manifestPath: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "kraka-s59-"));
  manifestPath = join(process.env.RUNNER_TEMP ?? root, "terminal-fixture.json");
  await captureManifest(manifestPath);
  bin = await terminalBuild(root);
  origin = join(root, "origin.git");
  git(root, "init", "--bare", origin);
  git(origin, "config", "core.autocrlf", "false");
}, 120000);
afterAll(async () => {
  if (root) await removeFixtureState(root);
}, 60000);

type Case = {
  site: Site;
  dir: string;
  /** Closed first, by asking the browser itself to quit. */
  browsers: (() => Promise<unknown>)[];
  /** Closed next, before the daemon and its shell. */
  viewers: (() => Promise<unknown>)[];
  address?: Pick<TerminalSession, "threadId" | "terminalId" | "generation">;
};
async function withCase(name: string, run: (c: Case) => Promise<void>) {
  const dir = await mkdtemp(join(root, "case-"));
  const c: Partial<Case> & Pick<Case, "dir" | "browsers" | "viewers"> = {
    dir,
    browsers: [],
    viewers: [],
  };
  let outcome = "failed";
  const failures: unknown[] = [];
  try {
    const site = await terminalSite(dir, bin, origin);
    const started: Case = Object.assign(c, { site });
    await run(started);
    outcome = "passed";
  } catch (error) {
    failures.push(error);
  }
  for (const close of [...c.browsers, ...c.viewers, () => c.site?.close()])
    await Promise.resolve()
      .then(close)
      .catch((error) => failures.push(error));
  await removeFixtureState(dir).catch((error) => failures.push(error));
  console.log(`Shared terminal case "${name}" ${outcome}`, JSON.stringify(c.address ?? null));
  if (failures.length) throw failures[0];
}
function shared(name: string, needsBrowser: boolean, run: (c: Case) => Promise<void>) {
  test.skipIf(needsBrowser && !browserPath)(name, () => withCase(name, run), 120000);
}

async function open(c: Case) {
  const { site } = c;
  const session = accepted(
    await site.cli(
      "open",
      "--thread",
      site.thread,
      "--cols",
      String(desktopGrid.cols),
      "--rows",
      String(desktopGrid.rows),
      "--command-id",
      crypto.randomUUID(),
    ),
    "terminalSession",
  ).session;
  if (session.kind !== "running") throw Error("Missing live shell");
  const { threadId, terminalId, generation } = session;
  c.address = { threadId, terminalId, generation };
  await site.produce(terminalId, "shared");
  return session;
}
async function desktop(c: Case, session: TerminalSession, grid: TerminalGrid, after?: string) {
  const desk = await desktopTerminal(c.site, session, grid, after);
  c.viewers.push(desk.close);
  return desk;
}
/** One run uses one browser build. The record sits beside the frozen shell and image versions. */
async function recordBrowser(build: { browser: string; protocol: string }) {
  const record = JSON.stringify({
    terminal: JSON.parse(await readFile(manifestPath, "utf8")),
    browserPath,
    ...build,
  });
  const file = Bun.file(join(process.env.RUNNER_TEMP ?? root, "shared-terminal-fixture.json"));
  if ((await file.exists()) && (await file.text()) !== record)
    throw Error("Shared terminal fixture versions changed");
  if (!(await file.exists())) console.log("Shared terminal fixture", record);
  await Bun.write(file, record);
}
async function phoneFor(c: Case, rights: PermissionItem[]) {
  const invitation = c.site.invitation;
  if (!browserPath || !invitation) throw Error("Missing phone browser or daemon page");
  const phone = await launchPhone(
    browserPath,
    await mkdtemp(join(c.dir, "profile-")),
    new URL(invitation.url).origin + "/",
  );
  c.browsers.push(phone.close);
  await recordBrowser(phone.build);
  const principalId = await pairPhone(c.site, phone.page, rights);
  return { ...phoneTerminal(phone.page), principalId };
}
const lastSettled = (site: Site, terminalId: string) => {
  const event = site.events.items
    .filter((e) => e.kind === "settled" && e.address?.terminalId === terminalId)
    .at(-1);
  if (event?.writes === undefined || event.resizes === undefined)
    throw Error("No settled writer operation yet");
  return { writes: event.writes, resizes: event.resizes };
};
/** Release a marker from the producer and return the exact byte range the journal committed for it. */
async function release(site: Site, text: string) {
  let next = site.events.items.length,
    collected = Buffer.alloc(0),
    start: bigint | undefined;
  site.ask(text);
  for (;;) {
    const e = await observed(
      site,
      "the journal to commit " + text,
      (e) => e.kind === "headCommitted",
      next,
    );
    next = site.events.items.indexOf(e, next) + 1;
    const bytes = Buffer.from(e.bytes ?? "", "base64");
    start ??= BigInt(e.through ?? "0") - BigInt(bytes.length);
    collected = Buffer.concat([collected, bytes]);
    const at = collected.indexOf(text);
    if (at >= 0)
      return { from: start + BigInt(at), to: start + BigInt(at + Buffer.byteLength(text)) };
  }
}
const occurrences = (text: string, part: string) => text.split(part).length - 1;

shared("1. Read-only input and duplicate echo (S-CONN-028)", true, async (c) => {
  const { site } = c;
  const session = await open(c);
  const { threadId, terminalId, generation } = session;
  const desk = await desktop(c, session, desktopGrid);
  const phone = await phoneFor(c, viewOnly);
  await phone.open(session, desktopGrid);
  const shown = "shown-" + crypto.randomUUID();
  await site.write(shown);
  await Promise.all([phone.installed(shown), desk.installed(shown)]);

  const base = lastSettled(site, terminalId);
  const refusedId = crypto.randomUUID();
  let since = site.events.items.length;
  expect<unknown>(await phone.write("001 refused\r", refusedId)).toEqual({
    kind: "rejected",
    commandId: refusedId,
    failure: {
      kind: "missingPermission",
      permission: "term.input",
      target: { kind: "thread", threadId: site.thread },
    },
  });
  // The refusal passed through the writer of this generation, which made no native call for it.
  expect(await settled(site, refusedId, since)).toEqual({
    address: { threadId, terminalId, generation },
    ...base,
  });

  await grantInput(site, phone.principalId);
  const control = accepted(await phone.control(), "terminalControl").control;
  expect(control).toMatchObject({ threadId, terminalId, generation });
  expect(await desk.control()).toMatchObject({
    kind: "rejected",
    failure: { kind: "invalidState" },
  });

  const line = "001 " + crypto.randomUUID(),
    id = crypto.randomUUID();
  since = site.events.items.length;
  const read = observed(
    site,
    "the child to read the typed line",
    (e) => e.kind === "line" && e.text === line,
    since,
  );
  const first = await phone.write(line + "\r", id);
  expect<unknown>(first).toEqual({
    kind: "accepted",
    commandId: id,
    result: {
      kind: "terminalInput",
      receipt: { threadId, terminalId, generation, commandId: id, outcome: "confirmed" },
    },
  });
  // The same command again carries a fresh signature and sequence. It finds the first receipt.
  expect(await phone.write(line + "\r", id)).toEqual(first);
  await read;
  const handed = await settled(site, id, since);
  const retried = await settled(
    site,
    id,
    site.events.items.findIndex(
      (e, i) => i >= since && e.kind === "settled" && e.commandId === id,
    ) + 1,
  );
  expect([handed.writes, retried.writes]).toEqual([base.writes + 1, base.writes + 1]);

  await Promise.all([phone.installed(line), desk.installed(line)]);
  const later = "later-" + crypto.randomUUID();
  await site.write(later);
  const [view] = await Promise.all([phone.installed(later), desk.installed(later)]);
  expect(occurrences(plainText(view.text), line)).toBe(1);
  expect(occurrences(desk.text(), line)).toBe(1);
  const listed = observed(
    site,
    "the child to list the lines it read",
    (e) => e.kind === "lines",
    site.events.items.length,
  );
  site.ask("list-lines");
  expect((await listed).lines).toEqual([line]);
  expect(lastSettled(site, terminalId)).toEqual({ ...base, writes: base.writes + 1 });
});

shared("2. Shared grid (S-WORK-036)", true, async (c) => {
  const { site } = c;
  const session = await open(c);
  const desk = await desktop(c, session, desktopGrid);
  await childGrid(site, desktopGrid, 0, () => ({ desktop: desk.lastGrid() }));
  const phone = await phoneFor(c, viewOnly);
  // On a timeout, the size each viewer last heard is printed beside what the child read.
  const ends = async () => ({
    desktop: desk.lastGrid(),
    phone: await phone
      .view()
      .then(
        (view) => (view.session && "grid" in view.session ? view.session.grid : view.ended),
        String,
      ),
  });
  let since = site.events.items.length,
    printed = desk.lines.items.length;
  await phone.open(session, phoneGrid);
  const [onDesk, onPhone] = await Promise.all([
    desk.grid(sharedGrid, printed),
    phone.grid(sharedGrid),
  ]);
  const child = await childGrid(site, sharedGrid, since, ends);
  expect(onDesk.session).toMatchObject({ kind: "running", grid: sharedGrid });
  expect(onPhone.session).toMatchObject({ kind: "running", grid: sharedGrid });
  expect({ cols: child.cols, rows: child.rows }).toEqual(sharedGrid);
  expect(
    accepted(await site.cli("list", "--thread", site.thread), "terminalList").sessions,
  ).toMatchObject([{ terminalId: session.terminalId, grid: sharedGrid }]);

  since = site.events.items.length;
  printed = desk.lines.items.length;
  accepted(await phone.detach(), "actionAccepted");
  const restored = await desk.grid(desktopGrid, printed);
  expect(restored.session).toMatchObject({ kind: "running", grid: desktopGrid });
  const native = await childGrid(site, desktopGrid, since, () => ({ desktop: desk.lastGrid() }));
  expect({ cols: native.cols, rows: native.rows }).toEqual(desktopGrid);
  expect(lastSettled(site, session.terminalId)).toEqual({ writes: 0, resizes: 2 });
});

shared("3. Unwatched output (S-WORK-037)", true, async (c) => {
  const { site } = c;
  const session = await open(c);
  const desk = await desktop(c, session, desktopGrid);
  const phone = await phoneFor(c, viewOnly);
  await phone.open(session, phoneGrid);
  const seen = "seen-" + crypto.randomUUID();
  await site.write(seen);
  await Promise.all([phone.installed(seen), desk.installed(seen)]);

  const since = site.events.items.length;
  accepted(await phone.detach(), "actionAccepted");
  const firstGone = await observed(
    site,
    "the phone's viewer to detach",
    (e) => e.kind === "viewerDetached",
    since,
  );
  await desk.detach();
  await observed(
    site,
    "the desktop's viewer to detach",
    (e) => e.kind === "viewerDetached",
    site.events.items.indexOf(firstGone, since) + 1,
  );
  const saved = desk.cursor();

  const x = "X-" + crypto.randomUUID(),
    y = "Y-" + crypto.randomUUID();
  const range = await release(site, x);
  expect(range.from >= BigInt(saved)).toBe(true);
  // Nobody is watching, and the same daemon and shell are still there.
  expect(site.daemon.child.exitCode).toBeNull();
  expect(
    accepted(await site.cli("list", "--thread", site.thread), "terminalList").sessions,
  ).toMatchObject([{ kind: "running", terminalId: session.terminalId, process: session.process }]);

  const back = await desktop(c, session, desktopGrid, saved);
  const from = BigInt(back.snapshot.from);
  expect(from >= BigInt(saved) && from <= range.from).toBe(true);
  expect(BigInt(back.snapshot.head) >= range.to).toBe(true);
  expect(
    Buffer.from(back.snapshot.bytes, "base64")
      .subarray(Number(range.from - from), Number(range.to - from))
      .toString(),
  ).toBe(x);
  const printed = back.lines.items.length;
  site.ask(y);
  const live = await back.live(y, printed);
  expect(live.every((block) => block.subscriptionId === back.subscriptionId)).toBe(true);
  expect(BigInt(live[0]?.from ?? "0") >= BigInt(back.snapshot.head)).toBe(true);
  expect(occurrences(back.text(), y)).toBe(1);
  await back.detach();
});

shared("4. Old generation", false, async (c) => {
  const { site } = c;
  const session = await open(c);
  const { threadId, terminalId } = session;
  const updates = new Journal<TerminalUpdate>();
  const connect = async () => {
    const client = await connectGitClient(
      site.publication.endpoint,
      {
        identity: site.identity,
        principal: site.owner.principal,
        signer: {
          kind: "device",
          deviceId: site.owner.device.deviceId,
          keyId: site.owner.device.keyId,
        },
        sign: site.owner.device.sign,
      },
      () => {},
      false,
      (update) => updates.push(update),
    );
    c.viewers.push(async () => {
      client.close();
      await client.disconnected;
    });
    return client;
  };
  const base64 = (text: string) => Buffer.from(text).toString("base64");
  const viewer = {
    threadId,
    terminalId,
    generation: session.generation,
    subscriptionId: crypto.randomUUID(),
  };
  const desk = await connect();
  accepted(
    await desk.request("terminal.attach", {
      ...viewer,
      after: "0",
      grid: desktopGrid,
      streamId: 1,
    }),
    "subscriptionOpened",
  );
  const lease = accepted(await desk.request("terminal.control", viewer), "terminalControl").control
    .lease;
  const line = "001 " + crypto.randomUUID(),
    writeId = crypto.randomUUID();
  const typed = observed(
    site,
    "the child to read the typed line",
    (e) => e.kind === "line" && e.text === line,
    0,
  );
  const write = { ...viewer, lease, bytes: base64(line + "\r") };
  const confirmed = await desk.request("terminal.write", write, writeId);
  expect(accepted(confirmed, "terminalInput").receipt.outcome).toBe("confirmed");
  await typed;
  expect(
    accepted(
      await desk.request("terminal.resize", { ...viewer, grid: { cols: 100, rows: 24 } }),
      "terminalSession",
    ).session,
  ).toMatchObject({ grid: { cols: 100, rows: 24 } });
  // These name the shell, viewer and lease of the first generation. They are first sent after it is gone.
  const oldWrite = { ...viewer, lease, bytes: base64("002 late\r") },
    oldResize = { ...viewer, grid: { cols: 90, rows: 20 } };

  const recovery = observed(
    site,
    "the restarted daemon to recover the terminal",
    (e) => e.kind === "recovered",
    site.events.items.length,
  );
  await site.restart();
  const { current } = await recovery;
  await desk.disconnected;
  if (current?.kind !== "running") throw Error("Missing recovered successor");
  expect(current).toMatchObject({ threadId, terminalId, generation: "2", grid: desktopGrid });
  c.address = { threadId, terminalId, generation: current.generation };

  const again = await connect();
  const since = site.events.items.length,
    attachId = crypto.randomUUID();
  accepted(
    await again.request(
      "terminal.attach",
      { ...viewer, generation: current.generation, after: "0", grid: current.grid, streamId: 1 },
      attachId,
    ),
    "subscriptionOpened",
  );
  const untouched = {
    address: { threadId, terminalId, generation: current.generation },
    writes: 0,
    resizes: 0,
  };
  expect(await settled(site, attachId, since)).toEqual(untouched);
  const lateWrite = crypto.randomUUID(),
    lateResize = crypto.randomUUID();
  expect<unknown>(await again.request("terminal.write", oldWrite, lateWrite)).toEqual({
    kind: "rejected",
    commandId: lateWrite,
    failure: { kind: "invalidState" },
  });
  expect<unknown>(await again.request("terminal.resize", oldResize, lateResize)).toEqual({
    kind: "rejected",
    commandId: lateResize,
    failure: { kind: "invalidState" },
  });
  expect(await settled(site, lateWrite, since)).toEqual(untouched);
  expect(await settled(site, lateResize, since)).toEqual(untouched);
  // The command the first shell already took answers with its first receipt and types nothing.
  expect(await again.request("terminal.write", write, writeId)).toEqual(confirmed);
  expect(await settled(site, writeId, since)).toEqual(untouched);
  // The old lease does not carry over, even on the new shell's own address.
  const carried = crypto.randomUUID();
  expect(
    await again.request("terminal.write", { ...oldWrite, generation: current.generation }, carried),
  ).toMatchObject({ kind: "rejected", failure: { kind: "invalidState" } });
  expect(await settled(site, carried, since)).toEqual(untouched);
  expect(
    accepted(await again.request("terminal.list", { threadId }), "terminalList").sessions,
  ).toMatchObject([
    { kind: "running", generation: "2", grid: current.grid, process: current.process },
    { kind: "lost", generation: "1" },
  ]);
  accepted(
    await again.request("terminal.detach", { ...viewer, generation: current.generation }),
    "actionAccepted",
  );
});
