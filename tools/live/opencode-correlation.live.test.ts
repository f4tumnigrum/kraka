// Live cases 4; exact names [
//   "1. Receipt crosses an SSE event (J-1.5, S-STATE-007)",
//   "2. A steer has one reader (S-STATE-028)",
//   "3. Ambiguous activity gains one assignment",
//   "4. The lease determines shutdown"
// ]
// Live junit opencode-correlation.xml
import { beforeAll, afterAll, test, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostRelease, disposableRelease } from "../fixtures/common/installed";
import { openOpenCodeFixture } from "../fixtures/opencode/opencode-live";
import { openCodePeerEntry } from "@kraka/adapter-opencode/testing";

type Fixture = Awaited<ReturnType<typeof openOpenCodeFixture>>;
let root: string, peer: string, archive: Awaited<ReturnType<typeof hostRelease>>;
beforeAll(async () => {
  expect(Bun.version).toBe("1.4.5");
  root = await mkdtemp(join(tmpdir(), "kraka-opencode-"));
  archive = await hostRelease(root);
  peer = join(root, process.platform === "win32" ? "opencode-peer.exe" : "opencode-peer");
  const child = Bun.spawn(
    [process.execPath, "build", "--compile", openCodePeerEntry, "--outfile", peer],
    { stdout: "ignore", stderr: "pipe" },
  );
  const [code, error] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw Error(error);
}, 120000);
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
}, 30000);
function run(owned: boolean, body: (f: Fixture) => Promise<void>) {
  return disposableRelease(archive, async (site, dir) => {
    const fixture = await openOpenCodeFixture(site, dir, peer, owned);
    try {
      await body(fixture);
    } finally {
      await fixture.close();
    }
  });
}
async function crossed(f: Fixture) {
  const a = await f.post(0);
  const b = await f.send();
  await f.event("session.inbox.delivered", a.sessionID, { inboxID: a.id });
  const early = await f.event("session.execution.started", a.sessionID);
  await f.wait(
    () => f.observations().some((o) => o.source.sourceId === early),
    "unassigned activity while HTTP is held",
  );
  expect(f.readRound()?.attempt.phase.kind).toBe("armed");
  f.release(a.id);
  await f.wait(() => f.readRound()?.attempt.phase.kind === "received", "first receipt");
  expect(f.readRound()?.attempt.phase).toMatchObject({
    proof: { sessionId: a.sessionID, itemId: a.id },
  });
  expect(f.refreshed.snapshot?.permission).toEqual({ ceiling: "edits", selected: "ask" });
  expect(f.readRound()?.executor).toMatchObject({
    nativeSessionId: a.sessionID,
    selectedMode: "ask",
    supportedModes: ["ask", "edits"],
    enforcement: "native",
  });
  const foreign = await f.event("session.execution.started", a.sessionID);
  await f.wait(() => f.observations().some((o) => o.source.sourceId === foreign), "foreign root");
  expect(f.readRound()?.attempt.phase.kind).toBe("received");
  expect(f.readRound(b.roundId)?.attempt.phase.kind).toBe("filed");
  await f.linkedRoot("started", a, "root-A");
  await f.wait(() => f.readRound()?.attempt.phase.kind === "working", "verified root A");
  expect(f.readRound()?.attempt.phase).toMatchObject({
    root: { id: "root-A", beganAt: expect.any(Number) },
  });
  await f.linkedRoot("succeeded", a, "root-A");
  const second = await f.post(1);
  expect(second.sessionID).toBe(a.sessionID);
  expect(second.id).not.toBe(a.id);
  f.release(second.id);
  await f.wait(() => f.readRound(b.roundId)?.attempt.phase.kind === "received", "second receipt");
  await f.event("session.inbox.delivered", second.sessionID, { inboxID: second.id });
  const marker = await f.event("session.execution.succeeded", second.sessionID);
  await f.wait(
    () => f.observations().some((o) => o.source.sourceId === marker),
    "second event consumed",
  );
  expect(f.readRound(b.roundId)?.attempt.phase).toMatchObject({ proof: { itemId: second.id } });
  expect(f.readRound()?.attempt.phase).toMatchObject({ receipt: { itemId: a.id } });
  expect((await f.ledger()).map((row) => [row.id, row.payload.text])).toEqual([
    [a.id, "Continue"],
    [second.id, "Continue"],
  ]);
}
test("1. Receipt crosses an SSE event (J-1.5, S-STATE-007)", () => run(false, crossed), 60000);
test(
  "2. A steer has one reader (S-STATE-028)",
  () =>
    run(false, async (f) => {
      const a = await f.post(0);
      f.release(a.id);
      await f.linkedRoot("started", a, "root-A");
      await f.wait(() => f.readRound()?.attempt.phase.kind === "working", "working");
      const m = await f.steer(f.first.attemptId),
        n = await f.steer(f.first.attemptId);
      expect(m.roundId).toBe(f.first.roundId);
      expect(n.roundId).toBe(f.first.roundId);
      const p = await f.post(1),
        q = await f.post(2);
      f.release(p.id);
      f.release(q.id);
      const state = (id: string) => f.readRound()?.steering?.find((s) => s.messageId === id);
      await f.wait(
        () =>
          state(m.messageId)?.submission === "submitted" &&
          state(n.messageId)?.submission === "submitted",
        "two submissions",
      );
      expect(state(m.messageId)?.state).toBe("pending");
      const id = await f.event("session.inbox.delivered", a.sessionID, { inboxID: p.id });
      await f.wait(() => state(m.messageId)?.state === "completed", "matched steer read");
      const version = f.readRound()?.version;
      await f.event("session.inbox.delivered", a.sessionID, { inboxID: p.id }, id);
      const marker = await f.event("session.execution.succeeded", a.sessionID);
      await f.wait(
        () => f.observations().some((o) => o.source.sourceId === marker),
        "replay consumed",
      );
      expect(state(n.messageId)?.state).toBe("pending");
      expect(f.readRound()?.version).toBe(version);
      expect(await f.ledger()).toHaveLength(3);
    }),
  60000,
);
test(
  "3. Ambiguous activity gains one assignment",
  () =>
    run(false, async (f) => {
      const a = await f.post(0);
      f.release(a.id);
      const id = await f.event("session.execution.succeeded", a.sessionID);
      const find = () => f.observations().find((o) => o.source.sourceId === id);
      await f.wait(() => !!find(), "session observation");
      const before = find()!;
      expect(before).toMatchObject({ version: "1", assignment: { kind: "session" } });
      const row = {
        type: "idle",
        id: "msg_idle",
        sourceEventID: id,
        sourceID: id,
        parentID: a.id,
        executionID: "root-A",
      };
      await f.history([row]);
      const page = f.holdHistory();
      await f.event("session.execution.started", a.sessionID);
      await page.seen();
      expect(find()).toEqual(before);
      page.release();
      await f.wait(() => find()?.version === "2", "history assignment");
      const promoted = find()!;
      expect(promoted).toMatchObject({
        ...before,
        version: "2",
        assignment: {
          kind: "attempt",
          attemptId: f.first.attemptId,
          relationship: { kind: "root", nativeRootTurnId: "root-A" },
        },
      });
      for (const executionID of ["root-A", "other-root"]) {
        await f.history([{ ...row, executionID }]);
        const other = await f.event("session.execution.succeeded", a.sessionID);
        await f.wait(
          () =>
            f
              .observations()
              .some((o) => o.source.sourceId === other && o.assignment.kind === "session"),
          "unattributed second source",
        );
        expect(f.observations().filter((o) => o.id === before.id)).toEqual([promoted]);
      }
      expect(f.readRound()?.attempt.phase.kind).toBe("received");
    }),
  60000,
);
test("4. The lease determines shutdown", () => run(true, crossed), 60000);
