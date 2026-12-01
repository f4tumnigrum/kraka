// Live junit terminal.xml
// Live cases 4; required groups ["1.", "2.", "3.", "4."]
import { expect, test, beforeAll, afterAll } from "bun:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, realpath, writeFile } from "node:fs/promises";
import { captureManifest } from "../fixtures/terminal/terminal-manifest";
import { git, terminalBuild, terminalSite, verifyGone } from "../fixtures/terminal/terminal-live";
import { accepted } from "../fixtures/common/first-send";
import { Journal } from "../fixtures/shared/journal";
import type { TerminalSession } from "@kraka/protocol";
import type { TerminalUpdate } from "@kraka/client-runtime";
import { exactGap } from "../fixtures/terminal/terminal-gap";
let root: string, bin: string, origin: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "kraka-s27-"));
  await captureManifest(join(process.env.RUNNER_TEMP ?? root, "terminal-fixture.json"));
  bin = await terminalBuild(root);
  origin = join(root, "origin.git");
  git(root, "init", "--bare", origin);
}, 120000);
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
}, 30000);
type Site = Awaited<ReturnType<typeof terminalSite>>;
async function withSite(run: (site: Site) => Promise<void>) {
  const dir = await mkdtemp(join(root, "case-")),
    site = await terminalSite(dir, bin, origin);
  try {
    await run(site);
  } finally {
    await site.close();
  }
}
async function open(s: Site) {
  const id = crypto.randomUUID();
  const args = ["open", "--thread", s.thread, "--cols", "120", "--rows", "40", "--command-id", id];
  const session = accepted(await s.cli(...args), "terminalSession").session;
  if (session.kind !== "running") throw Error("Missing live shell");
  const retry = accepted(await s.cli(...args), "terminalSession").session;
  expect(retry.terminalId).toBe(session.terminalId);
  expect(await s.cli(...args.map((a) => (a === "120" ? "80" : a)))).toMatchObject({
    kind: "rejected",
    failure: { kind: "idConflict" },
  });
  return session;
}
async function attach(s: Site, session: TerminalSession, after = "0") {
  const updates = new Journal<TerminalUpdate>();
  const client = await s.viewer((u) => updates.push(u));
  const subscriptionId = crypto.randomUUID();
  const address = {
    threadId: s.thread,
    terminalId: session.terminalId,
    generation: session.generation,
    subscriptionId,
  };
  const at = updates.until((u) => u.kind === "installed" && u.block.kind === "terminal.snapshot");
  try {
    const bound = accepted(
      await client.request("terminal.attach", {
        ...address,
        after,
        grid: { cols: 120, rows: 40 },
        streamId: 1,
      }),
      "subscriptionOpened",
    );
    expect(String(bound.subscriptionId)).toBe(subscriptionId);
    const snapshot = await at;
    if (snapshot.kind !== "installed") throw Error("Missing installed snapshot");
    accepted(
      await client.request("terminal.ack", { ...address, through: snapshot.cursor.next }),
      "actionAccepted",
    );
    const authority = await client.request("terminal.control", address);
    expect(authority.kind).toBe("rejected");
    return {
      client,
      updates,
      snapshot,
      address,
      async detach() {
        const observed = s.events.until((e) => e.kind === "viewerDetached", s.events.items.length);
        accepted(await client.request("terminal.detach", address), "actionAccepted");
        await observed;
        client.close();
        await client.disconnected;
      },
    };
  } catch (e) {
    client.close();
    await client.disconnected;
    throw e;
  }
}
test(
  "1. Reattach during output (S-STATE-041, S-WORK-037)",
  () =>
    withSite(async (s) => {
      const session = await open(s);
      const cli = await s.cliViewer(session);
      const first = await attach(s, session);
      try {
        await cli.detach();
      } finally {
        await cli.close();
      }
      await s.produce(session.terminalId);
      await first.detach();
      const x = "001-€-" + crypto.randomUUID(),
        y = "002-€-" + crypto.randomUUID();
      await s.write(x);
      const second = await attach(s, session, first.snapshot.cursor.next);
      expect(Buffer.from(second.snapshot.bytes).toString()).toContain(x);
      expect(second.updates.items).toContainEqual(
        expect.objectContaining({
          kind: "state",
          session: expect.objectContaining({ kind: "running", process: session.process }),
        }),
      );
      const live = second.updates.until(
        (e) =>
          e.kind === "installed" &&
          e.block.kind === "terminal.output" &&
          Buffer.from(e.bytes).includes(y),
      );
      await s.write(y);
      const seen = await live;
      if (seen.kind !== "installed") throw Error("Missing live output");
      expect(Buffer.from(seen.bytes).toString().split(y)).toHaveLength(2);
      expect(s.events.items.filter((e) => e.kind === "opened")).toHaveLength(1);
      expect(s.events.items.filter((e) => e.kind === "written")).toHaveLength(1);
      await second.detach();
    }),
  60000,
);
test(
  "2. Restart (S-STATE-025)",
  () =>
    withSite(async (s) => {
      const session = await open(s);
      const producer = await s.produce(session.terminalId);
      const marker = "001-before-" + crypto.randomUUID();
      const prefix = await s.write(marker);
      const recovered = s.events.until((e) => e.kind === "recovered");
      const previous = s.publication;
      await s.restart();
      const event = await recovered;
      expect(previous.environmentId).toBe(s.publication.environmentId);
      expect(previous.instanceId).not.toBe(s.publication.instanceId);
      await verifyGone(session.process);
      await verifyGone({ pid: producer.pid!, startedAt: producer.startedAt! });
      expect(event.current).toMatchObject({
        threadId: s.thread,
        terminalId: session.terminalId,
        generation: "2",
        head: "0",
        previous: { generation: "1", head: prefix.through, process: session.process },
      });
      const sessions = accepted(await s.cli("list", "--thread", s.thread), "terminalList").sessions;
      expect(sessions).toHaveLength(2);
      const [current, old] = sessions;
      if (current?.kind !== "running" || old?.kind !== "lost")
        throw Error("Generation recovery incomplete");
      expect(current.process).not.toEqual(old.process);
      expect(current.process.startedAt).toBe(
        await import("@kraka/environment").then((m) => m.writerStart(current.process.pid)),
      );
      const historical = await attach(s, old);
      expect(Buffer.from(historical.snapshot.bytes).toString()).toContain(marker);
      expect(historical.snapshot.cursor.next).toBe(old.head);
      await historical.detach();
      const next = await attach(s, current);
      expect(String(next.snapshot.block.from)).toBe("0");
      expect(Buffer.from(next.snapshot.bytes).toString()).not.toContain(marker);
      expect(s.events.items.filter((e) => e.kind === "written")).toHaveLength(1);
      await next.detach();
    }),
  60000,
);
test(
  "3. Clone selection (S-WORK-050)",
  () =>
    withSite(async (a) =>
      withSite(async (b) => {
        const marker = "B-" + crypto.randomUUID();
        await writeFile(join(b.site.cwd, "marker.txt"), marker);
        expect(await Bun.file(join(a.site.cwd, "marker.txt")).exists()).toBe(false);
        expect(a.publication.environmentId).not.toBe(b.publication.environmentId);
        const session = await open(b);
        const producer = await b.produce(session.terminalId);
        expect(await realpath(producer.cwd!)).toBe(await realpath(b.site.cwd));
        await b.write("marker", marker);
        const viewer = await attach(b, session);
        expect(viewer.snapshot.block).toMatchObject({
          threadId: b.thread,
          terminalId: session.terminalId,
          generation: session.generation,
        });
        expect(Buffer.from(viewer.snapshot.bytes).toString()).toContain(marker);
        expect(
          accepted(await a.cli("list", "--thread", a.thread), "terminalList").sessions,
        ).toEqual([]);
        await viewer.detach();
      }),
    ),
  90000,
);
test("4. Exact gap", exactGap, 90000);
