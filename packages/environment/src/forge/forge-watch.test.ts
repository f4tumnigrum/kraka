import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as v from "valibot";
import {
  AttemptIdSchema,
  CommandIdSchema,
  ForgeHistorySchema,
  ForgeRepositorySchema,
  ForgeWatchViewSchema,
  GitObjectIdSchema,
  MessageIdSchema,
  PrincipalIdSchema,
  ProjectIdSchema,
  QueuePositionSchema,
  RoundIdSchema,
  ThreadIdSchema,
  encodeForgeReviewCommand,
  markForgeReviewBody,
  type ForgeHistoryEvent,
} from "@kraka/protocol";
import {
  forgePublicationTables,
  linkThreadPull,
  readPullSchedule,
  readPullThreadLinks,
  readThreadPullLinks,
  savePullSchedule,
} from "./forge-publication-store";
import {
  WATCH_COMMENT_WAKES,
  WATCH_DISCUSSION_REFRESH_MS,
  WATCH_MISSING_CHECKS_MS,
  WATCH_QUIET_REFRESH_MS,
  WATCH_READ_FAILURES,
  WATCH_SCAN_MS,
  planWatchScan,
  type WatchRecord,
} from "./forge-watch";
import {
  logTail,
  readDiscussion,
  type HeadChecks,
  type SourceRead,
  type WatchEvent,
} from "./forge-watch-github";
import {
  commitWatchRead,
  endWatch,
  forgeWatchTables,
  insertWatch,
  readWatch,
  recordWatchFailure,
  unlinkThreadPull,
  watchHistory,
  watchView,
  type WatchReads,
} from "./forge-watch-store";

const repository = v.parse(ForgeRepositorySchema, {
  platform: "github",
  host: "one.example",
  id: "101",
});
const threadId = v.parse(ThreadIdSchema, "thread");
const pull = { repository, number: 42 };
const command = (text: string) => v.parse(CommandIdSchema, text);
const head = v.parse(GitObjectIdSchema, "a".repeat(40));
const start = 1_795_770_000_000;
const whole = { kind: "history", retainedFrom: 0, nextPage: null } as const;

function open(generation = "watch") {
  const db = new Database(":memory:");
  db.exec(forgePublicationTables + forgeWatchTables);
  const branch = { repository, name: "work" };
  linkThreadPull(db, {
    threadId,
    pull,
    projectId: v.parse(ProjectIdSchema, "project"),
    url: "https://one.example/team/widget/pull/42",
    source: branch,
    target: { repository, name: "main" },
    title: "Change",
    repositoryName: "team/widget",
    lastState: "open",
    checkedAt: start,
    linkedAt: start,
    origin: "explicit",
    commandId: command("link"),
  });
  const id = watch(db, generation, start);
  const filed: string[] = [];
  const commit = (reads: WatchReads, as = generation) =>
    db.transaction(() =>
      commitWatchRead(db, {
        id,
        generation: command(as),
        reads,
        file(text) {
          filed.push(text);
          return {
            messageId: v.parse(MessageIdSchema, "message-" + filed.length),
            roundId: v.parse(RoundIdSchema, "round-" + filed.length),
            place: v.parse(QueuePositionSchema, String(filed.length + 1)),
          };
        },
      }),
    )();
  const view = () => {
    const found = readWatch(db, id);
    if (!found) throw Error("Missing watch");
    return v.parse(ForgeWatchViewSchema, watchView(db, found, null));
  };
  return { db, id, filed, commit, view };
}
function watch(db: Database, generation: string, at: number) {
  const boundary = { through: at, idsAtBoundary: [] };
  const record: WatchRecord = {
    watch: { threadId, pull, generation: command(generation) },
    projectId: v.parse(ProjectIdSchema, "project"),
    owner: v.parse(PrincipalIdSchema, "owner"),
    author: { kind: "person", id: v.parse(PrincipalIdSchema, "owner") },
    startedAt: at,
    state: { kind: "active" },
    streams: { checks: boundary, timeline: boundary, discussion: boundary },
    gaps: [],
    headOid: null,
    headSeenAt: null,
    conflict: "unknown",
    fingerprint: null,
    nextScanAt: at,
    fullReadAt: null,
    discussionReadAt: null,
    quiet: false,
    commentOnlyWakes: 0,
    readFailures: 0,
  };
  return insertWatch(db, record);
}
const check = (id: string, at: number, result: "failed" | "passed" | "pending"): WatchEvent => ({
  event: { kind: "check", id, version: result, at, head, result },
  detail: { name: "build", runId: id, attempt: Number(id.at(-1)) },
});
const comment = (id: string, at: number): WatchEvent => ({
  event: { kind: "comment", id, version: String(at), at, author: "bob" },
  detail: { author: "bob", excerpt: "please look" },
});
function reads(
  through: number,
  parts: {
    checks?: WatchEvent[];
    checksEvidence?: SourceRead["evidence"];
    timeline?: SourceRead | null;
    discussion?: SourceRead | null;
    state?: "open" | "closed" | "merged";
    conflict?: "conflicting" | "clean" | "unknown";
    promised?: boolean;
  } = {},
): WatchReads {
  const checks: HeadChecks = {
    read: { source: "checks", events: parts.checks ?? [], evidence: parts.checksEvidence ?? whole },
    runs: [],
    promised: parts.promised ?? false,
    fingerprint: "checks",
  };
  return {
    through,
    sample: {
      state: parts.state ?? "open",
      headOid: head,
      updatedAt: through,
      conflict: parts.conflict ?? "clean",
    },
    checks: new Map([[head, checks]]),
    timeline:
      parts.timeline === undefined
        ? { source: "timeline", events: [], evidence: whole }
        : parts.timeline,
    discussion:
      parts.discussion === undefined
        ? { source: "discussion", events: [], evidence: whole }
        : parts.discussion,
    fingerprint: "fingerprint",
  };
}

test("a repeated page queues one wake and same-time runs stay distinct", () => {
  const f = open();
  const page = reads(start + 100, {
    checks: [
      check("run-0", start - 5, "failed"),
      check("run-1", start + 10, "failed"),
      check("run-2", start + 10, "passed"),
      check("run-3", start + 20, "pending"),
    ],
  });
  const first = f.commit(page);
  if (first.kind !== "committed" || !first.wake) throw Error("Expected a wake");
  // The failure from before the start is the baseline. The running check wakes nobody.
  expect(first.wake.keys).toHaveLength(2);
  expect(new Set(first.wake.keys).size).toBe(2);
  expect(first.wake).toMatchObject({ source: "monitor", threadId, place: "2" });
  expect(f.filed).toHaveLength(1);
  expect(f.filed[0]).toContain("run run-1, attempt 1");
  expect(f.filed[0]).toContain("run run-2, attempt 2");
  expect(f.filed[0]).not.toContain("run-0");
  expect(f.commit(page)).toMatchObject({ kind: "committed", wake: null, notices: [] });
  expect(
    f.commit(reads(start + 200, { checks: page.checks.get(head)?.read.events ?? [] })),
  ).toMatchObject({
    kind: "committed",
    wake: null,
  });
  expect(f.filed).toHaveLength(1);
  expect(f.view().wakes).toHaveLength(1);
  expect(f.view().streams.checks.through).toBe(start + 200);
  const history = watchHistory(f.db, f.id, start, start + 200, true);
  expect(v.parse(v.array(ForgeHistorySchema), history)).toEqual(history);
  expect(history.flatMap((batch) => batch.events.map((event) => event.id)).sort()).toEqual([
    "run-1",
    "run-2",
    "run-3",
  ]);
}, 30000);

test("a stopped or replaced generation cannot wake", () => {
  const f = open("first");
  const page = reads(start + 100, { checks: [check("run-1", start + 10, "failed")] });
  endWatch(f.db, f.id, "stopped", start + 50);
  expect(f.commit(page, "first")).toEqual({ kind: "discarded", generation: command("first") });
  const next = watch(f.db, "second", start + 60);
  expect(readWatch(f.db, f.id)?.record.state).toMatchObject({ kind: "ended", reason: "stopped" });
  expect(f.commit(page, "second")).toMatchObject({ kind: "discarded" });
  expect(f.filed).toHaveLength(0);
  // Starting again retires the generation that was still running.
  watch(f.db, "third", start + 70);
  expect(readWatch(f.db, next)?.record.state).toMatchObject({ kind: "ended", reason: "restarted" });
}, 30000);

test("a repaired gap keeps its notice and only new keys wake", () => {
  const f = open();
  const failed = check("run-1", start + 10, "failed"),
    passed = check("run-2", start + 40, "passed");
  const partial = f.commit(
    reads(start + 60, {
      checks: [passed],
      checksEvidence: { kind: "history", retainedFrom: start + 30, nextPage: null },
    }),
  );
  if (partial.kind !== "committed" || !partial.wake) throw Error("Expected a wake");
  expect(partial.notices.map((notice) => notice.kind)).toEqual(["event", "gap"]);
  const [gap] = f.view().gaps;
  expect(gap).toEqual({
    source: "checks",
    from: start,
    through: start + 60,
    reason: "incompleteRetention",
  });
  expect(f.view().streams.checks.through).toBe(start);
  expect(f.view().streams.timeline.through).toBe(start + 60);
  // The same gap read again later extends it and sends nothing.
  const again = f.commit(
    reads(start + 90, {
      checks: [passed],
      checksEvidence: { kind: "history", retainedFrom: start + 30, nextPage: null },
    }),
  );
  expect(again).toMatchObject({ kind: "committed", wake: null });
  if (!gap) throw Error("Missing gap");
  expect(f.view().gaps).toEqual([{ ...gap, through: start + 90 }]);
  const repaired = f.commit(reads(start + 120, { checks: [failed, passed] }));
  if (repaired.kind !== "committed" || !repaired.wake) throw Error("Expected the repair to wake");
  expect(repaired.wake.keys).toHaveLength(1);
  expect(f.filed[1]).toContain("run-1");
  expect(f.filed[1]).not.toContain("run-2");
  const view = f.view();
  expect(view.gaps).toEqual([]);
  expect(view.streams.checks.through).toBe(start + 120);
  expect(view.notices).toEqual([
    {
      kind: "gap",
      key: expect.any(String),
      source: "checks",
      from: start,
      through: start + 60,
      reason: "incompleteRetention",
      at: start + 60,
    },
  ]);
  const checks = watchHistory(f.db, f.id, start, start + 120, true).filter(
    (batch) => batch.source === "checks",
  );
  expect(checks).toHaveLength(1);
  expect(checks[0]).toMatchObject({
    from: start,
    through: start + 120,
    coverage: { kind: "complete" },
  });
  expect(checks[0]?.events.map((event) => event.id)).toEqual(["run-1", "run-2"]);
}, 30000);

test("stopping or unlinking keeps other relations and the publication schedule", () => {
  const f = open();
  const other = v.parse(ThreadIdSchema, "other");
  const [link] = readThreadPullLinks(f.db, threadId);
  if (!link) throw Error("Missing link");
  const { stackPosition, ...input } = link;
  linkThreadPull(f.db, { ...input, threadId: other });
  const schedule = {
    commandId: command("publish"),
    attemptId: v.parse(AttemptIdSchema, "attempt"),
    host: repository.host,
    accountId: "10",
    nextCheckAt: start,
    paused: null,
  };
  savePullSchedule(f.db, schedule);
  expect(endWatch(f.db, f.id, "stopped", start + 5)?.record.state).toMatchObject({
    kind: "ended",
    reason: "stopped",
    at: start + 5,
  });
  expect(readPullSchedule(f.db, schedule.commandId)).toEqual(schedule);
  expect(readThreadPullLinks(f.db, threadId)).toEqual([link]);
  const again = watch(f.db, "again", start + 6);
  expect(unlinkThreadPull(f.db, threadId, pull, start + 7)).toBe(true);
  expect(readWatch(f.db, again)?.record.state).toMatchObject({ kind: "ended", reason: "unlinked" });
  expect(readThreadPullLinks(f.db, threadId)).toEqual([]);
  expect(readPullThreadLinks(f.db, pull).map((item) => item.threadId)).toEqual([other]);
  expect(readPullSchedule(f.db, schedule.commandId)).toEqual(schedule);
  expect(stackPosition).toBe(1);
}, 30000);

test("a conflict change needs the platform's dated record", () => {
  const f = open();
  expect(f.commit(reads(start + 10, { conflict: "clean" }))).toMatchObject({ wake: null });
  const moved = f.commit(reads(start + 20, { conflict: "conflicting" }));
  if (moved.kind !== "committed") throw Error("Expected a commit");
  expect(moved.notices).toMatchObject([
    { kind: "gap", source: "timeline", from: start + 10, reason: "conflictHistoryMissing" },
  ]);
  expect(f.view().streams.timeline.through).toBe(start + 10);
  const event: ForgeHistoryEvent = {
    kind: "conflict",
    id: "c1",
    version: "conflicting",
    at: start + 15,
    state: "conflicting",
  };
  const proved = f.commit(
    reads(start + 30, {
      conflict: "conflicting",
      timeline: { source: "timeline", events: [{ event, detail: {} }], evidence: whole },
    }),
  );
  if (proved.kind !== "committed" || !proved.wake) throw Error("Expected a wake");
  expect(f.filed.at(-1)).toContain("now conflicts with its base");
  expect(f.view().gaps).toEqual([]);
  const timeline = (conflicts: boolean) =>
    watchHistory(f.db, f.id, start, start + 30, conflicts).filter(
      (batch) => batch.source === "timeline" && batch.through === start + 30,
    );
  expect(timeline(true)).toMatchObject([{ coverage: { kind: "complete" }, events: [event] }]);
  // A session that cannot decode the variant is told the interval is not represented.
  expect(timeline(false)).toMatchObject([
    { coverage: { kind: "gap", reason: "unrepresentable" }, events: [] },
  ]);
}, 30000);

test("the watch ends on the tenth comment-only wake, the eighth failure, or a closed pull request", () => {
  const f = open();
  let at = start;
  const talk = () => {
    at += 100;
    return f.commit(
      reads(at, {
        discussion: { source: "discussion", events: [comment("c" + at, at - 1)], evidence: whole },
      }),
    );
  };
  for (let wake = 1; wake <= 3; wake++) expect(talk()).toMatchObject({ ended: null });
  expect(f.view().commentOnlyWakes).toBe(3);
  // A check outcome is progress and starts the count again.
  at += 100;
  f.commit(reads(at, { checks: [check("run-1", at - 1, "failed")] }));
  expect(f.view().commentOnlyWakes).toBe(0);
  for (let wake = 1; wake < WATCH_COMMENT_WAKES; wake++)
    expect(talk()).toMatchObject({ ended: null });
  expect(talk()).toMatchObject({ ended: "commentLimit", wake: { source: "monitor" } });
  expect(f.view().state).toMatchObject({ kind: "ended", reason: "commentLimit" });

  const g = open();
  for (let failure = 1; failure < WATCH_READ_FAILURES; failure++)
    expect(
      recordWatchFailure(g.db, g.id, command("watch"), "unreachable", start + failure),
    ).toBeNull();
  expect(g.view()).toMatchObject({
    readFailures: WATCH_READ_FAILURES - 1,
    state: { kind: "active" },
  });
  expect(recordWatchFailure(g.db, g.id, command("watch"), "unreachable", start + 9)).toBe(
    "readFailures",
  );
  expect(g.view().state).toEqual({
    kind: "ended",
    reason: "readFailures",
    at: start + 9,
    failure: "unreachable",
  });

  const h = open();
  const merged: WatchEvent = {
    event: { kind: "pullRequest", id: "m1", version: "merged", at: start + 5, state: "merged" },
    detail: {},
  };
  expect(
    h.commit(
      reads(start + 10, {
        state: "merged",
        timeline: { source: "timeline", events: [merged], evidence: whole },
      }),
    ),
  ).toMatchObject({ ended: "merged", wake: { keys: [expect.any(String)] } });
  expect(readThreadPullLinks(h.db, threadId)[0]).toMatchObject({
    lastState: "merged",
    checkedAt: start + 10,
  });
}, 30000);

test("a promised check that never reports is noticed once after the wait", () => {
  const f = open();
  expect(f.commit(reads(start + 10, { promised: true }))).toMatchObject({ wake: null });
  expect(
    f.commit(reads(start + 10 + WATCH_MISSING_CHECKS_MS - 1, { promised: true })),
  ).toMatchObject({ wake: null });
  const late = f.commit(reads(start + 10 + WATCH_MISSING_CHECKS_MS, { promised: true }));
  expect(late).toMatchObject({ notices: [{ kind: "missingChecks", headOid: head }] });
  expect(f.commit(reads(start + 20 + WATCH_MISSING_CHECKS_MS, { promised: true }))).toMatchObject({
    wake: null,
  });
  expect(f.filed).toHaveLength(1);
}, 30000);

test("a scan reads beside the checks only what its fingerprint and intervals call for", () => {
  const f = open();
  const record = () => {
    const found = readWatch(f.db, f.id);
    if (!found) throw Error("Missing watch");
    return found.record;
  };
  expect(planWatchScan(record(), "fingerprint", start)).toEqual({
    timeline: true,
    discussion: true,
  });
  f.commit(reads(start + 10));
  expect(record().nextScanAt).toBe(start + 10 + WATCH_SCAN_MS);
  const quiet = start + 10;
  expect(planWatchScan(record(), "fingerprint", quiet + WATCH_SCAN_MS)).toEqual({
    timeline: false,
    discussion: false,
  });
  expect(planWatchScan(record(), "changed", quiet + WATCH_SCAN_MS)).toEqual({
    timeline: true,
    discussion: true,
  });
  expect(planWatchScan(record(), "fingerprint", quiet + WATCH_DISCUSSION_REFRESH_MS)).toEqual({
    timeline: false,
    discussion: true,
  });
  expect(planWatchScan(record(), null, quiet + WATCH_QUIET_REFRESH_MS - 1)).toEqual({
    timeline: false,
    discussion: false,
  });
  expect(planWatchScan(record(), null, quiet + WATCH_QUIET_REFRESH_MS)).toEqual({
    timeline: true,
    discussion: true,
  });
}, 30000);

test("a log tail keeps the last hundred lines within the byte cap", () => {
  const lines = Array.from({ length: 150 }, (_, index) => "line " + index);
  expect(logTail({ text: lines.join("\n") + "\n", omitted: false })).toEqual({
    text: lines.slice(50).join("\n"),
    lines: 100,
    omittedLines: true,
    omittedBytes: false,
  });
  expect(logTail({ text: "tail of a cut line\nwhole", omitted: true })).toEqual({
    text: "whole",
    lines: 1,
    omittedLines: true,
    omittedBytes: true,
  });
  const wide = logTail({
    text: Array.from({ length: 100 }, () => "é".repeat(500)).join("\n"),
    omitted: false,
  });
  expect(Buffer.byteLength(wide.text)).toBeLessThanOrEqual(65_536);
  expect(wide).toMatchObject({ lines: 65, omittedLines: true, omittedBytes: true });
  expect(logTail({ text: "short", omitted: false })).toEqual({
    text: "short",
    lines: 1,
    omittedLines: false,
    omittedBytes: false,
  });
}, 30000);

test("a comment excerpt leaves out the marker line of a review command", async () => {
  const marked = markForgeReviewBody("please look", encodeForgeReviewCommand("command 1"));
  const read = await readDiscussion(
    {
      accountId: "1",
      login: "alice",
      repository: { platform: "github", host: "github.example", id: "7" },
      remote: { name: "origin", host: "github.example", owner: "acme", repository: "widgets" },
      push: true,
      request: async ({ path }) => ({
        kind: "ok",
        status: 200,
        next: null,
        body: path.includes("/issues/")
          ? [
              {
                id: 11,
                user: { id: 2, login: "bob" },
                body: marked,
                created_at: "2026-01-01T00:00:00Z",
              },
              {
                id: 12,
                user: { id: 2, login: "bob" },
                body: "plain",
                created_at: "2026-01-01T00:00:01Z",
              },
            ]
          : [],
      }),
    },
    5,
    0,
  );
  expect(read.events.map(({ detail }) => detail.excerpt)).toEqual(["please look", "plain"]);
}, 30000);
