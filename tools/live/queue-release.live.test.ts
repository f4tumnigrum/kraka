// Live cases 2; required groups ["1.", "2."]
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accepted } from "../fixtures/common/first-send";
import { hostRelease } from "../fixtures/common/installed";
import { buildPiPeer } from "../../packages/adapter-pi/testing/pi-rpc";
import { commandId } from "../fixtures/common/paired-project";
import { withQueueDaemon } from "../fixtures/thread/queue-release";
import { removeFixtureState } from "../fixtures/shared/replay-process";

let dir: string, peer: string, archive: Awaited<ReturnType<typeof hostRelease>>;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-queue-release-"));
  [peer, archive] = await Promise.all([buildPiPeer(dir), hostRelease(dir)]);
}, 120_000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60_000);

const held = { kind: "filed", gate: "held" } as const,
  eligible = { kind: "filed", gate: "eligible" } as const;

test("1. S-STATE-024 / S-CLIENT-016 a signed release dispatches a held human queue once, in order", async () => {
  await withQueueDaemon(archive, peer, async (f) => {
    // A is accepted and its session stops before the daemon can claim it, so A is still filed.
    f.hold("get_state");
    const a = await f.start("A");
    const first = await f.open(a.threadId);
    const [stopped] = await f.stopped(1);
    if (!stopped) throw Error("Missing stopped peer");
    const b = await first.send("B");
    expect(first.rounds().map((round) => round.id)).toEqual([a.roundId, b.roundId]);
    expect(first.phases()).toEqual([eligible, eligible]);
    await f.crash([stopped]);

    await f.boot();
    const second = await f.open(a.threadId);
    expect(second.rounds().map((round) => [round.id, String(round.place)])).toEqual([
      [a.roundId, "1"],
      [b.roundId, "2"],
    ]);
    expect(second.phases()).toEqual([held, held]);
    // An input accepted behind a held head is held with it.
    const c = await second.send("C");
    expect(second.phases()).toEqual([held, held, held]);
    await f.crash([]);

    await f.boot();
    const third = await f.open(a.threadId);
    const order = [a, b, c].map((row) => [row.roundId, row.messageId, row.attemptId]);
    expect(
      third.rounds().map((round) => [round.id, round.messageId, round.attempt.attemptId]),
    ).toEqual(order);
    expect(third.rounds().map((round) => String(round.place))).toEqual(["1", "2", "3"]);
    expect(third.phases()).toEqual([held, held, held]);
    expect(f.prompts()).toEqual([]);

    const release = commandId();
    const receipt = await third.signed("input.releaseQueue", {}, release);
    expect(receipt).toEqual({
      kind: "accepted",
      commandId: release,
      result: { kind: "actionAccepted" },
    });
    await third.until(
      () => third.phases().every((phase) => phase.kind === "finished"),
      "A, B and C finished after the release",
    );
    // The same numbered release returns its first receipt and dispatches nothing more.
    expect(await third.signed("input.releaseQueue", {}, release)).toEqual(receipt);
    expect(
      third.rounds().map((round) => [round.id, round.messageId, round.attempt.attemptId]),
    ).toEqual(order);
    expect(f.prompts().map((prompt) => prompt.text)).toEqual(["A", "B", "C"]);
  });
}, 180_000);

test("2. a signed drop or resend decides an unknown head that a release cannot pass", async () => {
  await withQueueDaemon(archive, peer, async (f) => {
    // One finished turn per thread leaves a native session that later deliveries resume.
    const one = await f.start("one"),
      two = await f.start("two");
    const first = [await f.open(one.threadId), await f.open(two.threadId)] as const;
    for (const thread of first)
      await thread.until(() => thread.phases()[0]?.kind === "finished", "the opening turn");
    // Both prompts are written to their peers and stop before any native receipt.
    f.hold("prompt");
    const dropped = await first[0].send("drop"),
      resent = await first[1].send("resend");
    const stopped = await f.stopped(2);
    const behind = await first[0].send("after");
    await f.crash(stopped);
    const texts = () =>
      f
        .prompts()
        .map((prompt) => prompt.text)
        .sort();
    expect(texts()).toEqual(["drop", "one", "resend", "two"]);

    await f.boot();
    const unknown = { kind: "uncertain", next: "inspectInput" } as const;
    const d = await f.open(one.threadId),
      r = await f.open(two.threadId);
    expect(d.phases().slice(1)).toEqual([unknown, held]);
    expect(r.phases().slice(1)).toEqual([unknown]);
    for (const thread of [d, r])
      expect(await thread.signed("input.releaseQueue", {})).toMatchObject({
        kind: "rejected",
        failure: { kind: "queueHeld" },
      });
    expect(texts()).toHaveLength(4);

    accepted(
      await d.signed("input.dropUnknown", { attemptId: dropped.attemptId }),
      "actionAccepted",
    );
    await d.until(() => d.phases()[2]?.kind === "finished", "the row behind the dropped head");
    expect(d.rounds().map((round) => round.id)).toEqual([
      one.roundId,
      dropped.roundId,
      behind.roundId,
    ]);
    expect(d.phases()[1]).toMatchObject({ kind: "notDelivered", lateReceipt: null });

    const decision = commandId();
    const again = () => r.signed("input.resendUnknown", { attemptId: resent.attemptId }, decision);
    const once = await again();
    const next = accepted(once, "inputScheduled");
    expect(next).toMatchObject({ roundId: resent.roundId, messageId: resent.messageId });
    expect(next.attemptId).not.toBe(resent.attemptId);
    expect(next.deliveryId).not.toBe(resent.deliveryId);
    await r.until(() => r.phases()[1]?.kind === "finished", "the resent head");
    expect(await again()).toEqual(once);
    expect(
      r.rounds()[1]?.attempts?.map((attempt) => [attempt.attemptId, attempt.origin.kind]),
    ).toEqual([
      [resent.attemptId, "initial"],
      [next.attemptId, "userResend"],
    ]);
    // The dropped prompt was written once before the crash and never again. The resent one
    // reaches a new peer exactly once more.
    expect(texts()).toEqual(["after", "drop", "one", "resend", "resend", "two"]);
  });
}, 180_000);
