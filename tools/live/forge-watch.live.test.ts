// Live cases 5; required groups ["1.", "2.", "3.", "4.", "5."]
import { expect, test } from "bun:test";
import { accepted } from "../fixtures/common/writer-fixture";
import { forgeHost } from "../fixtures/forge/forge-publication";
import { commandId as command } from "../fixtures/shared/command-id";
import { pullOf, watchScenario, type WatchScenario } from "../fixtures/forge/forge-watch";

const headA = "a".repeat(40),
  headB = "c".repeat(40);
const bob = { user: 11, login: "bob" };
/** One workflow whose single job is the check named build. A rerun adds an attempt. */
function build(f: WatchScenario, head: string, at: number) {
  f.hub.workflows.push({ id: 500, head, suite: 900, attempt: 1, created: at });
  const run = {
    id: 7001,
    head,
    name: "build",
    suite: 900,
    attempt: 1,
    status: "in_progress" as const,
    conclusion: null as string | null,
    started: at,
    completed: null as number | null,
  };
  f.hub.runs.push(run);
  return {
    fail(when: number) {
      Object.assign(run, { status: "completed", conclusion: "failure", completed: when });
    },
    /** The rerun passes as attempt 2 under its own run ID. */
    rerunPasses(started: number, when: number) {
      const [workflow] = f.hub.workflows;
      if (workflow) workflow.attempt = 2;
      f.hub.runs.push({
        ...run,
        id: 7002,
        attempt: 2,
        status: "completed",
        conclusion: "success",
        started,
        completed: when,
      });
    },
  };
}
const text = (f: WatchScenario, messageId: string) => f.message(messageId).text;

test("1. Stack and logs", { timeout: 240_000 }, async () => {
  await watchScenario(async (f) => {
    const first = await f.tool.start("first"),
      other = await f.tool.start("other");
    const now = await f.now();
    f.hub.pull(7, headA, now);
    f.hub.pull(8, headB, now);
    const stack = { threadId: first.threadId, pulls: [pullOf(7), pullOf(8), pullOf(7)] };
    const linkCommand = command();
    const linked = (
      await f.tool_(first.attemptId, "forge.linkPulls", stack, "forgeLinks", linkCommand)
    ).links;
    expect(linked.links.map((link) => [link.pull.number, link.stackPosition])).toEqual([
      [7, 1],
      [8, 2],
    ]);
    expect(linked.links[0]).toMatchObject({
      origin: "explicit",
      commandId: linkCommand,
      lastState: "open",
      repositoryName: "team/widget",
      url: `https://${forgeHost}/team/widget/pull/7`,
    });
    // The same command returns its first receipt. A new command in another order moves nothing.
    expect(
      (await f.tool_(first.attemptId, "forge.linkPulls", stack, "forgeLinks", linkCommand)).links,
    ).toEqual(linked);
    const again = await f.tool_(
      first.attemptId,
      "forge.linkPulls",
      { threadId: first.threadId, pulls: [pullOf(8), pullOf(7)] },
      "forgeLinks",
    );
    expect(again.links.links).toEqual(linked.links);
    await f.tool_(
      other.attemptId,
      "forge.linkPulls",
      { threadId: other.threadId, pulls: [pullOf(8)] },
      "forgeLinks",
    );
    // The thread's tool sees its own side. A device that may view both threads sees both.
    const own = await f.tool_(
      first.attemptId,
      "forge.links",
      { threadId: first.threadId, pull: pullOf(8) },
      "forgeLinks",
    );
    expect(own.links.links.map((link) => link.pull.number)).toEqual([7, 8]);
    expect(own.links.threads.map((link) => link.threadId)).toEqual([first.threadId]);
    const device = await f.device(first.threadId);
    const both = accepted(
      await device.rpc("forge.links", { threadId: first.threadId, pull: pullOf(8) }),
      "forgeLinks",
    ).links;
    expect(both.threads.map((link) => link.threadId).sort()).toEqual(
      [first.threadId, other.threadId].sort(),
    );
    expect(
      await f.tool.callTool(first.attemptId, "forge.links", { threadId: other.threadId }),
    ).toMatchObject({ kind: "rejected", failure: { kind: "notFound" } });

    const checks = build(f, headA, now - 60_000);
    checks.fail(now - 30_000);
    checks.rerunPasses(now - 20_000, now - 10_000);
    f.hub.runs.push({
      id: 7003,
      head: headA,
      name: "lint",
      suite: 901,
      attempt: 1,
      status: "completed",
      conclusion: "failure",
      started: now - 60_000,
      completed: now - 50_000,
    });
    const known = Array.from({ length: 150 }, (_, line) => "build line " + line);
    f.hub.logs.set(7001, known.join("\n") + "\n");
    f.hub.logs.set(7003, 403);
    const key = { threadId: first.threadId, pull: pullOf(7) };
    const { lookup } = await f.tool_(
      first.attemptId,
      "forge.checkLookup",
      { ...key, name: "build" },
      "forgeCheckLookup",
    );
    if (lookup.kind !== "checkRuns") throw Error("Expected check runs");
    expect(lookup).toMatchObject({ headOid: headA, name: "build", complete: true });
    // Two runs share the name and stay two identities.
    expect(lookup.runs.map((run) => [run.runId, run.attempt, run.failed])).toEqual([
      ["7001", 1, true],
      ["7002", 2, false],
    ]);
    const failed = lookup.runs.find((run) => run.failed);
    const { log } = await f.tool_(
      first.attemptId,
      "forge.failedLog",
      { ...key, runId: failed?.runId },
      "forgeFailedLog",
    );
    expect(log).toMatchObject({
      kind: "logTail",
      runId: "7001",
      attempt: 1,
      name: "build",
      text: known.slice(50).join("\n"),
      lines: 100,
      omittedLines: true,
      omittedBytes: false,
    });
    expect(
      (
        await f.tool_(
          first.attemptId,
          "forge.failedLog",
          { ...key, runId: "7002" },
          "forgeFailedLog",
        )
      ).log,
    ).toEqual({ kind: "notFailed", runId: "7002", attempt: 2, name: "build" });
    expect(
      (
        await f.tool_(
          first.attemptId,
          "forge.failedLog",
          { ...key, runId: "7003" },
          "forgeFailedLog",
        )
      ).log,
    ).toEqual({
      kind: "logUnavailable",
      runId: "7003",
      // No workflow run names this check, so the platform gave it no attempt.
      attempt: null,
      name: "lint",
      reason: "forbidden",
    });
    expect(
      (
        await f.tool_(
          other.attemptId,
          "forge.checkLookup",
          { threadId: other.threadId, pull: pullOf(7), name: "build" },
          "forgeCheckLookup",
        )
      ).lookup,
    ).toEqual({ kind: "notLinked" });

    const byKey = await f.tool_(
      first.attemptId,
      "forge.unlinkPulls",
      { threadId: first.threadId, selector: { kind: "keys", pulls: [pullOf(7)] } },
      "forgeLinks",
    );
    expect(byKey.links.links.map((link) => [link.pull.number, link.stackPosition])).toEqual([
      [8, 2],
    ]);
    // The pull request merges on the platform. The link still holds the state read when it was made.
    const merged = f.hub.pulls.get(8);
    if (!merged) throw Error("Missing fixture pull request");
    Object.assign(merged, { state: "closed", merged: true });
    await f.advance(61_000);
    const byStatus = { threadId: first.threadId, selector: { kind: "status", states: ["merged"] } };
    const stale = await f.tool_(first.attemptId, "forge.unlinkPulls", byStatus, "forgeLinks");
    expect(stale.links.needsRefresh).toEqual([pullOf(8)]);
    expect(stale.links.links).toHaveLength(1);
    const fresh = await f.tool_(
      first.attemptId,
      "forge.links",
      { threadId: first.threadId, refresh: true },
      "forgeLinks",
    );
    expect(fresh.links.links[0]).toMatchObject({ lastState: "merged", stackPosition: 2 });
    const gone = await f.tool_(first.attemptId, "forge.unlinkPulls", byStatus, "forgeLinks");
    expect(gone.links).toMatchObject({ links: [], needsRefresh: [] });
    // The other thread's relation to the same pull request is untouched.
    expect(f.pullThreads(pullOf(8)).map((link) => link.threadId)).toEqual([other.threadId]);
    const there = accepted(
      await device.rpc("forge.links", { threadId: other.threadId, pull: pullOf(8) }),
      "forgeLinks",
    ).links;
    expect(there.links.map((link) => link.pull.number)).toEqual([8]);
    expect(there.threads.map((link) => link.threadId)).toEqual([other.threadId]);
    await device.close();
  });
});

test("2. Complete history (J-4.5, S-AUTO-021, S-AUTO-036)", { timeout: 300_000 }, async () => {
  await watchScenario(async (f) => {
    const parent = await f.tool.start("parent");
    const started = await f.now();
    f.hub.pull(7, headA, started - 120_000);
    const checks = build(f, headA, started - 60_000);
    // An old comment is part of the baseline.
    f.hub.comment(7, { id: 9000, ...bob, body: "before the watch", at: started - 90_000 });
    const key = { threadId: parent.threadId, pull: pullOf(7) };
    await f.tool_(
      parent.attemptId,
      "forge.linkPulls",
      { threadId: parent.threadId, pulls: [pullOf(7)] },
      "forgeLinks",
    );
    const watching = await f.watch(parent.attemptId, parent.threadId, 7);
    expect(watching.view).toMatchObject({
      startedAt: started,
      state: { kind: "active" },
      gaps: [],
      wakes: [],
      streams: { checks: { through: started, idsAtBoundary: [] } },
    });
    await f.committed(watching.generation, watching.since);
    expect(f.wakes(parent.threadId)).toEqual([]);

    // While the daemon is down: a third-party comment, a conflict, and a check that fails then passes.
    const minute = 60_000;
    f.hub.comment(7, {
      id: 9001,
      ...bob,
      body: "does this handle retries?",
      at: started + 10 * minute,
    });
    f.hub.conflict(7, 3001, started + 15 * minute, "dirty");
    checks.fail(started + 20 * minute);
    checks.rerunPasses(started + 25 * minute, started + 30 * minute);
    const back = started + 60 * minute;
    const since = await f.restart(back);
    const commit = await f.committed(watching.generation, since);
    if (!commit.messageId) throw Error("The restored watch committed no wake");

    const device = await f.device(parent.threadId);
    const status = async () =>
      accepted(await device.rpc("forge.watchStatus", key), "forgeWatch").view;
    const view = await status();
    expect(view.wakes).toHaveLength(1);
    const [wake] = view.wakes;
    // S-AUTO-021: the original thread gets a monitor-sourced message that reports the comment.
    expect(wake).toMatchObject({
      source: "monitor",
      threadId: parent.threadId,
      generation: watching.generation,
      messageId: commit.messageId,
      at: back,
    });
    expect(wake?.keys).toHaveLength(4);
    const message = f.message(commit.messageId);
    expect(message).toMatchObject({ threadId: parent.threadId, author: { kind: "executor" } });
    expect(message.text).toContain('Comment 9001 by "bob"');
    expect(message.text).toContain("does this handle retries?");
    expect(message.text).not.toContain("9000");
    expect(message.text).toContain("(run 7001, attempt 1) failed");
    expect(message.text).toContain("(run 7002, attempt 2) passed");
    expect(message.text).toContain("now conflicts with its base");
    expect(f.round(wake?.roundId ?? "")).toMatchObject({
      source: "automation",
      place: wake?.place,
    });
    expect(view).toMatchObject({ gaps: [], notices: [], state: { kind: "active" } });
    for (const source of ["checks", "timeline", "discussion"] as const)
      expect(view.streams[source].through).toBe(back);

    // S-AUTO-036: the observation covers the downtime and holds both attempts.
    const history = accepted(
      await device.rpc("forge.history", { watch: watching.watch, from: started, through: back }),
      "forgeHistory",
    ).history;
    const events = history.flatMap((batch) => batch.events);
    expect(
      events.flatMap((event) => (event.kind === "check" ? [[event.id, event.result]] : [])),
    ).toEqual([
      ["7001", "failed"],
      ["7002", "passed"],
    ]);
    expect(events.filter((event) => event.kind === "conflict")).toMatchObject([
      { id: "3001", state: "conflicting", at: started + 15 * minute },
    ]);
    for (const source of ["checks", "timeline", "discussion"] as const) {
      const covering = history.filter((batch) => batch.source === source);
      expect(covering.every((batch) => batch.coverage.kind === "complete")).toBe(true);
      expect(Math.min(...covering.map((batch) => batch.from))).toBe(started);
      expect(Math.max(...covering.map((batch) => batch.through))).toBe(back);
    }
    await device.close();

    // The same pages again, and again after another restart, queue nothing more.
    await f.advance(120_000);
    const later = await f.restart(back + 10 * minute);
    await f.committed(watching.generation, later);
    expect(f.wakes(parent.threadId)).toHaveLength(1);
    const again = await f.device(parent.threadId);
    const replay = accepted(
      await again.rpc("forge.history", {
        watch: watching.watch,
        from: started,
        through: back + 10 * minute,
      }),
      "forgeHistory",
    ).history.flatMap((batch) => batch.events.map((event) => event.id + "/" + event.version));
    expect(new Set(replay).size).toBe(replay.length);
    expect(replay).toHaveLength(events.length);
    await again.close();
  });
});

test("3. Partial history", { timeout: 300_000 }, async () => {
  await watchScenario(async (f) => {
    const parent = await f.tool.start("parent");
    const started = await f.now();
    f.hub.pull(7, headA, started - 120_000);
    const checks = build(f, headA, started - 60_000);
    const key = { threadId: parent.threadId, pull: pullOf(7) };
    await f.tool_(
      parent.attemptId,
      "forge.linkPulls",
      { threadId: parent.threadId, pulls: [pullOf(7)] },
      "forgeLinks",
    );
    const watching = await f.watch(parent.attemptId, parent.threadId, 7);
    await f.committed(watching.generation, watching.since);
    const status = async () =>
      (await f.tool_(parent.attemptId, "forge.watchStatus", key, "forgeWatch")).view;

    // The platform now shows only the final success, one page of the conversation and no conflict record.
    checks.fail(started + 20_000);
    checks.rerunPasses(started + 30_000, started + 40_000);
    f.hub.hiddenAttempts.add(1);
    f.hub.comment(7, { id: 9001, ...bob, body: "first page", at: started + 50_000 });
    f.hub.comment(7, { id: 9002, ...bob, body: "second page", at: started + 55_000 });
    f.hub.commentPage = 1;
    f.hub.brokenCommentPage = 2;
    f.hub.conflict(7, 3001, started + 45_000, "dirty");
    f.hub.hideConflictRecords = true;
    let since = f.tool.log.items.length;
    const first = started + 120_000;
    await f.advance(120_000);
    const partial = await f.committed(watching.generation, since);
    if (!partial.messageId) throw Error("The partial read committed no wake");
    const told = text(f, partial.messageId);
    expect(told).toContain("(run 7002, attempt 2) passed");
    expect(told).toContain("Comment 9001");
    expect(told).not.toContain("7001");
    expect(told).not.toContain("9002");
    expect(told).not.toContain("conflicts with its base");
    const gapped = await status();
    const gaps = [
      { source: "checks", from: started, through: first, reason: "incompleteRetention" },
      { source: "timeline", from: started, through: first, reason: "conflictHistoryMissing" },
      { source: "discussion", from: started, through: first, reason: "forbidden" },
    ] as const;
    expect(gapped.gaps).toEqual([...gaps]);
    expect(gapped.notices).toMatchObject(gaps.map((gap) => ({ kind: "gap", ...gap, at: first })));
    for (const gap of gaps) {
      expect(told).toContain(`${gap.source} history from ${new Date(started).toISOString()}`);
      // The proved boundary stays where the last complete read left it.
      expect(gapped.streams[gap.source].through).toBe(started);
    }
    expect(gapped.wakes).toHaveLength(1);
    expect(gapped.wakes[0]?.keys).toHaveLength(5);

    // The missing pages arrive. Only what was not yet reported wakes the thread.
    f.hub.hiddenAttempts.clear();
    f.hub.brokenCommentPage = null;
    f.hub.hideConflictRecords = false;
    since = f.tool.log.items.length;
    await f.advance(120_000);
    const repaired = await f.committed(watching.generation, since);
    if (!repaired.messageId) throw Error("The repair committed no wake");
    const rest = text(f, repaired.messageId);
    expect(rest).toContain("(run 7001, attempt 1) failed");
    expect(rest).toContain("Comment 9002");
    expect(rest).toContain("now conflicts with its base");
    expect(rest).not.toContain("7002");
    expect(rest).not.toContain("9001");
    expect(rest).not.toContain("could not be established");
    const whole = await status();
    expect(whole.gaps).toEqual([]);
    expect(whole.notices).toEqual(gapped.notices);
    expect(whole.wakes).toHaveLength(2);
    expect(whole.wakes[1]?.keys).toHaveLength(3);
    for (const source of ["checks", "timeline", "discussion"] as const)
      expect(whole.streams[source].through).toBe(first + 120_000);
  });
});

test("4. Busy thread and stop (S-AUTO-039)", { timeout: 300_000 }, async () => {
  await watchScenario(async (f) => {
    const parent = await f.tool.start("busy parent");
    const started = await f.now();
    f.hub.pull(7, headA, started - 120_000);
    const checks = build(f, headA, started - 60_000);
    const key = { threadId: parent.threadId, pull: pullOf(7) };
    await f.tool_(
      parent.attemptId,
      "forge.linkPulls",
      { threadId: parent.threadId, pulls: [pullOf(7)] },
      "forgeLinks",
    );
    const watching = await f.watch(parent.attemptId, parent.threadId, 7);
    await f.committed(watching.generation, watching.since);
    const [active] = f.rounds(parent.threadId);
    if (!active) throw Error("Missing the parent's round");

    // The running check fails while the parent's own turn is still working.
    checks.fail(started + 30_000);
    let since = f.tool.log.items.length;
    await f.advance(120_000);
    const commit = await f.committed(watching.generation, since);
    if (!commit.messageId) throw Error("The failed check committed no wake");
    const [wake] = f.wakes(parent.threadId);
    expect(wake).toMatchObject({
      source: "monitor",
      threadId: parent.threadId,
      messageId: commit.messageId,
      keys: [expect.any(String)],
    });
    const message = f.message(commit.messageId);
    // The environment wrote it under the executor identity that started the watch.
    expect(message.author.kind).toBe("executor");
    expect(message.roundId).toBe(wake?.roundId ?? null);
    expect(message.text).toContain("(run 7001, attempt 1) failed");
    const before = f.round(active),
      queued = f.round(wake?.roundId ?? "");
    expect(before).toMatchObject({ source: "person", attempt: { phase: { kind: "working" } } });
    expect(queued).toMatchObject({
      source: "automation",
      threadId: parent.threadId,
      attempt: { phase: { kind: "filed" } },
    });
    expect(BigInt(queued.place)).toBeGreaterThan(BigInt(before.place));
    expect(String(queued.place)).toBe(String(wake?.place));
    // The parent's turn still owns delivery: nothing was handed to the executor for the wake.
    expect(
      f.tool.log.items.some(
        (item) => item.event === "start" && item.attempt === queued.attempt.attemptId,
      ),
    ).toBe(false);

    // A second page is held after it returned. The watch stops before the writer uses it.
    f.hub.comment(7, { id: 9001, ...bob, body: "held page", at: started + 150_000 });
    await f.tool.control("holdPage", { path: "/issues/7/comments" });
    await f.setClock(started + 240_000);
    since = f.tool.log.items.length;
    await f.tool.control("startPoll");
    await f.tool.log.until((item) => item.event === "watchPage", since, 120_000, "the held page");
    const stopped = await f.tool_(parent.attemptId, "forge.stopWatch", key, "forgeWatch");
    expect(stopped.view.state).toMatchObject({ kind: "ended", reason: "stopped" });
    await f.tool.control("releasePage");
    await f.committed(watching.generation, since, "discarded");
    expect(f.wakes(parent.threadId)).toHaveLength(1);
    expect(f.rounds(parent.threadId)).toHaveLength(2);
    const after = await f.tool_(parent.attemptId, "forge.watchStatus", key, "forgeWatch");
    expect(after.view).toMatchObject({ state: { kind: "ended", reason: "stopped" } });
    expect(after.view.streams.discussion.through).toBe(started + 120_000);
    // The link reads the same from the thread and from the pull request.
    const links = await f.tool_(parent.attemptId, "forge.links", key, "forgeLinks");
    expect(links.links.links).toEqual(links.links.threads);
    expect(links.links.links).toMatchObject([{ threadId: parent.threadId, stackPosition: 1 }]);
    expect(f.pullThreads(pullOf(7)).map((link) => link.threadId)).toEqual([parent.threadId]);
  });
});

/** A publication whose create reply was lost, so its pull request step waits in verify. */
async function lostCreation(f: WatchScenario) {
  const work = await f.checkout("publication");
  work.git("commit", "--allow-empty", "-m", "Publish for the shared limit");
  f.peer.dropCreate = true;
  const device = await f.device(work.threadId);
  const operation = command();
  accepted(
    await device.rpc(
      "forge.publish",
      work.publish({ push: true, pullRequest: { title: "Shared limit", body: "" } }),
      operation,
    ),
    "forgeOperation",
  );
  const verify = await f.signal(operation, "pullRequest", "verify");
  if (!verify.attempt) throw Error("The verify step named no attempt");
  // Its first read back follows at once. Wait until the platform has answered that listing.
  await f.github.answered("GET", /^\/repositories\/101\/pulls\?state=all/, 1);
  await device.close();
  return { work, operation, attempt: verify.attempt };
}
const listings = (f: WatchScenario, since: number) =>
  f
    .api(since)
    .filter((call) => call.method === "GET" && /^\/repositories\/101\/pulls\?/.test(call.path));
async function pullStep(
  f: WatchScenario,
  threadId: Parameters<WatchScenario["device"]>[0],
  operation: ReturnType<typeof command>,
) {
  const device = await f.device(threadId);
  try {
    return (await device.operation(operation)).steps.pullRequest;
  } finally {
    await device.close();
  }
}

test("5. Shared limit", { timeout: 480_000 }, async () => {
  // The watcher learns the limit. The publication's verification waits on the same row.
  await watchScenario(async (f) => {
    const alice = f.github.accounts[forgeHost];
    if (!alice) throw Error("Missing fixture account");
    const carol = { id: 12, login: "carol", credential: "synthetic-second-account" };
    const publication = await lostCreation(f);
    const posts = f.github.posts();
    const t0 = await f.now();
    f.hub.pull(7, headA, t0 - 120_000);
    f.hub.pull(8, headB, t0 - 120_000);
    // Another thread watches under a second account before the first is limited.
    f.github.accounts[forgeHost] = carol;
    const second = await f.tool.start("second account");
    await f.tool_(
      second.attemptId,
      "forge.linkPulls",
      { threadId: second.threadId, pulls: [pullOf(8)] },
      "forgeLinks",
    );
    const other = await f.watch(second.attemptId, second.threadId, 8);
    await f.committed(other.generation, other.since);
    f.github.accounts[forgeHost] = alice;
    const key = { threadId: publication.work.threadId, pull: pullOf(7) };
    await f.tool_(
      publication.work.attemptId,
      "forge.linkPulls",
      { threadId: key.threadId, pulls: [pullOf(7)] },
      "forgeLinks",
    );
    const deadline = (Math.floor(t0 / 1000) + 300) * 1000;
    f.hub.limited = { path: /^\/repos\/team\/widget\/pulls\/7$/, reset: deadline };
    const watching = await f.watch(publication.work.attemptId, key.threadId, 7);
    const limited = await f.decided(watching.generation, "limited", watching.since);
    expect(limited.at).toBe(deadline);
    f.hub.limited = null;
    const view = (await f.tool_(publication.work.attemptId, "forge.watchStatus", key, "forgeWatch"))
      .view;
    // The limit pauses the watch. It is not one of the eight ordinary failures.
    expect(view).toMatchObject({
      state: { kind: "active", pausedUntil: deadline },
      readFailures: 0,
    });

    // The second account reads again shortly before the deadline, so only the limited one is due at it.
    f.github.accounts[forgeHost] = carol;
    await f.setClock(deadline - 60_000);
    let since = f.tool.log.items.length;
    await f.poll();
    await f.committed(other.generation, since);
    f.github.accounts[forgeHost] = alice;
    await f.setClock(deadline - 1);
    let ledger = f.github.ledger.length;
    since = f.tool.log.items.length;
    await f.tool.control("verify", { operation: publication.operation });
    await f.poll();
    await f.decided(watching.generation, "limited", since);
    // Neither the person's check nor the scheduled ones borrowed the login or sent a request.
    expect(f.github.ledger.slice(ledger)).toEqual([]);
    expect(await pullStep(f, key.threadId, publication.operation)).toMatchObject({
      kind: "verify",
      attemptId: publication.attempt,
    });
    // The other account is not held by it.
    f.github.accounts[forgeHost] = carol;
    ledger = f.github.ledger.length;
    const read = await f.tool_(
      second.attemptId,
      "forge.checkLookup",
      { threadId: second.threadId, pull: pullOf(8), name: "build" },
      "forgeCheckLookup",
    );
    expect(read.lookup.kind).toBe("checkRuns");
    expect(f.api(ledger).length).toBeGreaterThan(0);
    f.github.accounts[forgeHost] = alice;

    // Stopping the watches keeps the limit and the publication's schedule across a restart.
    await f.tool_(publication.work.attemptId, "forge.stopWatch", key, "forgeWatch");
    await f.tool_(
      second.attemptId,
      "forge.stopWatch",
      { threadId: second.threadId, pull: pullOf(8) },
      "forgeWatch",
    );
    f.peer.hidden.clear();
    ledger = f.github.ledger.length;
    await f.restart(deadline - 1);
    await f.poll();
    expect(listings(f, ledger)).toEqual([]);
    await f.advance(1);
    expect(listings(f, ledger)).toHaveLength(1);
    expect(f.github.posts()).toBe(posts);
    expect(f.api(ledger).some((call) => call.path.startsWith("/repos/team/widget/pulls/"))).toBe(
      false,
    );
    const settled = await pullStep(f, key.threadId, publication.operation);
    expect(settled).toMatchObject({ kind: "done", proof: { evidence: "marker" } });
    // The original attempt settled it. Nothing was created again and no watch woke its thread.
    expect(
      f.tool.log.items.some(
        (item) =>
          item.event === "forge" &&
          item.id === publication.operation &&
          item.text === "pullRequest" &&
          item.kind === "done" &&
          item.attempt === publication.attempt,
      ),
    ).toBe(true);
    expect(f.wakes(key.threadId)).toEqual([]);
    expect(f.wakes(second.threadId)).toEqual([]);
    expect(
      f
        .links(key.threadId)
        .map((link) => link.pull.number)
        .sort((a, b) => a - b),
    ).toEqual([7, 42]);
  });

  // The publication reader learns the limit first. The watcher waits on the same row.
  await watchScenario(async (f) => {
    const publication = await lostCreation(f);
    const posts = f.github.posts();
    const t0 = await f.now();
    f.hub.pull(7, headA, t0 - 120_000);
    const key = { threadId: publication.work.threadId, pull: pullOf(7) };
    await f.tool_(
      publication.work.attemptId,
      "forge.linkPulls",
      { threadId: key.threadId, pulls: [pullOf(7)] },
      "forgeLinks",
    );
    const watching = await f.watch(publication.work.attemptId, key.threadId, 7);
    await f.committed(watching.generation, watching.since);
    const deadline = (Math.floor(t0 / 1000) + 600) * 1000;
    f.hub.limited = { path: /^\/repositories\/101\/pulls\?/, reset: deadline };
    let ledger = f.github.ledger.length;
    let since = f.tool.log.items.length;
    // Both are due. The publication reads first and is told to wait.
    await f.advance(120_000);
    expect(listings(f, ledger)).toHaveLength(1);
    const held = await f.decided(watching.generation, "limited", since);
    expect(held.at).toBe(deadline);
    expect(f.api(ledger).some((call) => call.path.startsWith("/repos/team/widget/pulls/"))).toBe(
      false,
    );
    f.hub.limited = null;
    await f.setClock(deadline - 1);
    ledger = f.github.ledger.length;
    since = f.tool.log.items.length;
    await f.tool.control("verify", { operation: publication.operation });
    await f.poll();
    await f.decided(watching.generation, "limited", since);
    expect(f.github.ledger.slice(ledger)).toEqual([]);
    // At the deadline each reads once.
    since = f.tool.log.items.length;
    await f.advance(1);
    await f.committed(watching.generation, since);
    expect(listings(f, ledger)).toHaveLength(1);
    expect(f.api(ledger).filter((call) => call.path === "/repos/team/widget/pulls/7")).toHaveLength(
      1,
    );
    expect(f.github.posts()).toBe(posts);
    expect(await pullStep(f, key.threadId, publication.operation)).toMatchObject({
      kind: "verify",
      attemptId: publication.attempt,
    });
    expect(f.wakes(key.threadId)).toEqual([]);
  });
});
