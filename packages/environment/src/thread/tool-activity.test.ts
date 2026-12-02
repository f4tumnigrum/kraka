import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import * as v from "valibot";
import {
  EnvironmentIdSchema,
  PrincipalIdSchema,
  ThreadIdSchema,
  AttemptIdSchema,
  RoundIdSchema,
  NativeSessionIdSchema,
  NativeRootTurnIdSchema,
  ExecutorInstanceIdSchema,
  NativeItemIdSchema,
  ThreadSchema,
  ObjectVersionSchema,
  TimelineItemIdSchema,
  TIMELINE_DETAIL_MINOR,
  TOOL_ACTIVITY_DETAIL_MINOR,
  ToolActivityContentSchema,
  toolActivityForProtocol,
  type ThreadId,
  type ToolActivityHistoryItem,
  type ToolKind,
} from "@kraka/protocol";
import { ThreadJournal } from "./thread-journal";
import { evolveToolActivity, type ToolActivityEvent } from "./tool-activity";
import { classifyTool } from "./tool-identity";
import {
  recordAdapterActivity,
  readActivity,
  type ToolActivityActor,
} from "./tool-activity-journal";

const environmentId = v.parse(EnvironmentIdSchema, "environment");
const actor = (canRead: (threadId: ThreadId) => boolean): ToolActivityActor => ({
  environmentId,
  visibility: "visible",
  timelineItems: true,
  protocolMinor: 2,
  allows: canRead,
});
const thread = (id: string) =>
  v.parse(ThreadSchema, {
    id,
    projectId: "project",
    worktreeId: null,
    title: id,
    lineage: { kind: "root" },
    version: "1",
  });
function store() {
  const db = new Database(":memory:");
  db.exec(
    "CREATE TABLE threads(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE messages(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE rounds(id TEXT PRIMARY KEY,data TEXT NOT NULL);",
  );
  const journal = ThreadJournal.open(db, environmentId);
  const recordThread = (id: string) => {
    const value = thread(id);
    db.transaction(() => journal.record([{ objectType: "thread", value }]))();
    return value.id;
  };
  return { db, journal, recordThread };
}
function event(overrides: Partial<ToolActivityEvent> = {}): ToolActivityEvent {
  return {
    threadId: v.parse(ThreadIdSchema, "thread"),
    instanceId: "codex",
    nativeSessionId: "session",
    epoch: 1,
    eventId: "event-start",
    callId: "call",
    attemptId: "attempt-1",
    nativeRootTurnId: "root-1",
    phase: "started",
    inputJson: JSON.stringify({ command: "printf 'amber\\n'" }),
    outputText: null,
    exitCode: null,
    at: 100,
    ...overrides,
  };
}
function read(
  journal: ThreadJournal,
  threadId: ThreadId,
  itemId: string,
  expectedVersion: string | null = null,
) {
  return readActivity({
    actor: actor(() => true),
    journal,
    threadId,
    itemId: v.parse(TimelineItemIdSchema, itemId),
    expectedVersion: expectedVersion ? v.parse(ObjectVersionSchema, expectedVersion) : null,
  });
}

function stored(journal: ThreadJournal, ...args: Parameters<ThreadJournal["activityTransfer"]>) {
  const version = journal.activityTransfer(...args);
  return version && { ...version, body: journal.activityBody(version) };
}
test("stores one stable call across progress, preserves exact bytes, and ignores stale finals", () => {
  const f = store(),
    threadId = f.recordThread("thread");
  const started = event();
  expect(f.journal.recordToolActivity(started)).toBe("stored");
  expect(f.journal.recordToolActivity({ ...started, at: 900 })).toBe("unchanged");

  let current = f.journal
    .read(
      {
        threadId,
        environmentId,
        canRead: () => true,
        timelineItems: true,
        protocolMinor: 2,
      },
      "visible",
    )
    .rows.find((row) => row.row.objectType === "timelineItem");
  if (!current || current.row.objectType !== "timelineItem") throw Error("Missing activity row");
  const itemId = current.row.value.id;
  expect(current.row.value.kind === "toolActivity" && current.row.value.phase).toBe("started");

  expect(
    f.journal.recordToolActivity(
      event({
        eventId: "event-high-surrogate",
        phase: "progress",
        inputJson: null,
        outputText: "\ud83d",
      }),
    ),
  ).toBe("stored");
  const lowSurrogate = event({
    eventId: "event-low-surrogate",
    phase: "progress",
    inputJson: null,
    outputText: "\ude00",
  });
  expect(f.journal.recordToolActivity(lowSurrogate)).toBe("stored");
  expect(f.journal.recordToolActivity({ ...lowSurrogate, at: 901 })).toBe("unchanged");
  expect(
    f.journal.recordToolActivity(
      event({
        eventId: "event-end",
        phase: "ended",
        inputJson: null,
        outputText: "😀\n",
        exitCode: 0,
      }),
    ),
  ).toBe("stored");

  const ended = stored(f.journal, threadId, itemId, "4");
  expect(ended?.body).toEqual({
    input: { kind: "captured", json: JSON.stringify({ command: "printf 'amber\\n'" }) },
    output: { kind: "complete", text: "😀\n" },
    status: "completed",
    exitCode: 0,
    success: true,
    fileCoverage: "unknown",
    changes: [],
  });
  const stale = event({
    eventId: "stale-end",
    phase: "ended",
    inputJson: null,
    outputText: "old output",
    exitCode: 1,
  });
  expect(f.journal.recordToolActivity(stale)).toBe("unchanged");
  expect(stored(f.journal, threadId, itemId, "4")?.body.output).toEqual({
    kind: "complete",
    text: "😀\n",
  });
  expect(f.journal.recordToolActivity({ ...stale, outputText: "conflict" })).toBe("conflict");

  current = f.journal
    .read(
      {
        threadId,
        environmentId,
        canRead: () => true,
        timelineItems: true,
        protocolMinor: 2,
      },
      "visible",
    )
    .rows.find((row) => row.row.objectType === "timelineItem");
  expect(String(current?.row.value.version)).toBe("4");
  f.db.close();
}, 30000);

test("isolates reused native IDs by thread and attempt, and does not assign free file evidence", () => {
  const f = store(),
    firstThread = f.recordThread("thread-a"),
    secondThread = f.recordThread("thread-b");
  f.journal.recordToolActivity(event({ threadId: firstThread, callId: "reused" }));
  f.journal.recordToolActivity(
    event({
      threadId: firstThread,
      eventId: "event-start",
      callId: "reused",
      attemptId: "attempt-2",
      nativeRootTurnId: "root-2",
    }),
  );
  f.journal.recordToolActivity(event({ threadId: secondThread, callId: "reused" }));
  const ids = f.db
    .query<{ item_id: string }, []>("SELECT item_id FROM tool_activity_sources ORDER BY rowid")
    .all()
    .map((row) => row.item_id);
  expect(new Set(ids).size).toBe(3);

  f.journal.recordUnattributedToolChange({
    threadId: firstThread,
    attemptId: "attempt-2",
    eventId: "file-change",
    path: "result.txt",
    change: "modified",
    destination: null,
    patch: "+line",
  });
  const detail = stored(f.journal, firstThread, v.parse(TimelineItemIdSchema, ids[1]), "1");
  expect(detail?.body.changes).toEqual([]);
  expect(
    f.db.query("SELECT data FROM tool_activity_scoped_changes WHERE thread_id=?").all(firstThread),
  ).toHaveLength(1);
  f.db.close();
}, 30000);

test("opens exact old versions, returns a replacement for an expired version, and rechecks source access", () => {
  const f = store(),
    threadId = f.recordThread("thread");
  f.journal.recordToolActivity(event());
  f.journal.recordToolActivity(
    event({ eventId: "event-progress", phase: "progress", inputJson: null, outputText: "kept" }),
  );
  const rows = f.journal.read(
    {
      threadId,
      environmentId,
      canRead: () => true,
      timelineItems: true,
      protocolMinor: 2,
    },
    "visible",
  ).rows;
  const activity = rows.find((row) => row.row.objectType === "timelineItem");
  if (!activity || activity.row.objectType !== "timelineItem") throw Error("Missing activity row");

  expect(read(f.journal, threadId, activity.row.value.id, "1")).toMatchObject({
    kind: "ready",
    version: { item: { version: "1", phase: "started" } },
  });
  f.db.run(
    "DELETE FROM tool_activity_versions WHERE source=(SELECT id FROM tool_activity_sources WHERE thread_id=? AND item_id=?) AND version=?",
    [threadId, activity.row.value.id, "1"],
  );
  expect(read(f.journal, threadId, activity.row.value.id, "1")).toMatchObject({
    kind: "expired",
    replacement: { version: "2" },
  });
  expect(
    readActivity({
      actor: actor((source) => source === threadId),
      journal: f.journal,
      threadId,
      itemId: activity.row.value.id,
      expectedVersion: null,
    }).kind,
  ).toBe("ready");
  expect(
    readActivity({
      actor: actor(() => false),
      journal: f.journal,
      threadId,
      itemId: activity.row.value.id,
      expectedVersion: null,
    }),
  ).toEqual({ kind: "notFound" });
  f.db.close();
}, 30000);

test("a failed body commit rolls back its blocks, event and summary and permits retry", () => {
  const f = store();
  try {
    const threadId = f.recordThread("thread");
    f.journal.recordToolActivity(event());
    const prior = f.db
      .query<{ item_id: string }, []>("SELECT item_id FROM tool_activity_sources")
      .get();
    const id = v.parse(TimelineItemIdSchema, prior?.item_id);
    const count = () =>
      f.db.query<{ n: number }, []>("SELECT COUNT(*) n FROM tool_activity_parts").get()?.n;
    const blocks = count();
    f.db.exec(
      "CREATE TEMP TRIGGER reject_version BEFORE INSERT ON tool_activity_versions BEGIN SELECT RAISE(ABORT,'interrupted'); END",
    );
    const end = event({ eventId: "end", phase: "ended", outputText: "", exitCode: null });
    expect(() => f.journal.recordToolActivity(end)).toThrow("interrupted");
    expect(count()).toBe(blocks);
    expect(read(f.journal, threadId, id)).toMatchObject({
      current: { version: "1", phase: "started" },
    });
    f.db.exec("DROP TRIGGER reject_version");
    expect(f.journal.recordToolActivity(end)).toBe("stored");
    expect(stored(f.journal, threadId, id, "2")?.body).toMatchObject({
      output: { kind: "complete", text: "" },
      status: "unknown",
      exitCode: null,
    });
  } finally {
    f.db.close();
  }
}, 30000);

test("session evidence promotes in place and a parent end cannot invent the tool exit", () => {
  const f = store();
  try {
    const threadId = f.recordThread("thread"),
      attemptId = v.parse(AttemptIdSchema, "attempt"),
      roundId = v.parse(RoundIdSchema, "round"),
      sessionId = v.parse(NativeSessionIdSchema, "native"),
      root = v.parse(NativeRootTurnIdSchema, "root");
    const binding = {
      threadId,
      attemptId,
      nativeSessionId: sessionId,
      instanceId: v.parse(ExecutorInstanceIdSchema, "instance"),
      family: "codex" as const,
      epoch: 1,
    };
    const envelope = {
      instanceId: binding.instanceId,
      family: binding.family,
      epoch: 1,
      sessionId,
    };
    const observation = {
      ...envelope,
      eventId: "obs",
      payload: {
        kind: "sessionObservation" as const,
        sourceId: "native-observation",
        category: "toolActivity" as const,
        redactedSummary: "read",
        observedAt: 1,
      },
    };
    recordAdapterActivity(f.journal, binding, roundId, observation, null);
    recordAdapterActivity(f.journal, binding, roundId, observation, null);
    const rows = () =>
      f.journal
        .read(
          { threadId, environmentId, canRead: () => true, timelineItems: true, protocolMinor: 2 },
          "visibility",
        )
        .rows.flatMap((r) =>
          r.row.objectType === "timelineItem" &&
          (r.row.value.kind === "executorObservation" || r.row.value.kind === "toolActivity")
            ? [r.row.value]
            : [],
        );
    const prior = rows()[0]!;
    expect(rows()).toHaveLength(1);
    expect(prior.assignment).toEqual({ kind: "session" });
    const tool = {
      ...envelope,
      eventId: "start",
      payload: {
        kind: "toolActivity" as const,
        callId: v.parse(NativeItemIdSchema, "call"),
        attemptId,
        phase: "started" as const,
        input: { command: "test" },
        output: null,
        relationship: { kind: "root" as const, nativeRootTurnId: root },
        observation: { sourceId: "native-observation", eventId: "obs" },
      },
    };
    expect(() =>
      recordAdapterActivity(f.journal, binding, roundId, { ...tool, epoch: 2 }, root),
    ).toThrow("Foreign");
    recordAdapterActivity(f.journal, binding, roundId, tool, root);
    expect(
      recordAdapterActivity(
        f.journal,
        binding,
        roundId,
        {
          ...tool,
          payload: { ...tool.payload, observation: { sourceId: "wrong", eventId: "other" } },
        },
        root,
      ),
    ).toBe("conflict");
    expect(rows().find((r) => r.kind === "executorObservation")).toMatchObject({
      id: prior.id,
      createdPosition: prior.createdPosition,
      assignment: { kind: "attempt", attemptId },
      version: "2",
    });
    recordAdapterActivity(
      f.journal,
      binding,
      roundId,
      {
        ...envelope,
        eventId: "parent-end",
        payload: {
          kind: "roundEnded",
          attemptId,
          nativeRootTurnId: root,
          endedAt: 10,
          endTimeEvidence: {
            source: "executorReported",
            executorEndedAt: 10,
            environmentObservedAt: null,
          },
          outcome: { reason: "completed", nativeReason: null },
        },
      },
      root,
    );
    const active = rows().find((r) => r.kind === "toolActivity")!;
    expect(stored(f.journal, threadId, active.id, "1")?.body).toMatchObject({
      status: "running",
      exitCode: null,
      output: { kind: "unobserved" },
    });
  } finally {
    f.db.close();
  }
}, 30000);

test("reopens the previous storage format with identical wire bytes, versions and event receipts", () => {
  const f = store();
  try {
    const threadId = f.recordThread("thread");
    const input = event();
    const text = "古い記録\n".repeat(900);
    const end = event({
      phase: "ended",
      eventId: "end",
      inputJson: null,
      outputText: text,
      exitCode: 7,
    });
    const id = v.parse(TimelineItemIdSchema, "retained-call");
    const saved = evolveToolActivity(null, input, { id, createdPosition: "2" });
    const previousFormat = <T extends { item: ToolActivityHistoryItem }>(version: T) => ({
      ...version,
      item: toolActivityForProtocol(version.item, TOOL_ACTIVITY_DETAIL_MINOR),
    });
    const first = previousFormat(saved);
    const last = previousFormat(evolveToolActivity(saved, end, { id, createdPosition: "2" }));
    f.db.exec(`DROP TABLE tool_activity_parts; DROP TABLE tool_activity_versions; DROP TABLE tool_activity_events; DROP TABLE tool_activity_sources;
      CREATE TABLE tool_activity_sources(thread_id TEXT,instance_id TEXT,session_id TEXT,epoch INTEGER,call_id TEXT,attempt_id TEXT,item_id TEXT);
      CREATE TABLE tool_activity_versions(thread_id TEXT,item_id TEXT,version TEXT,summary TEXT,byte_length INTEGER,sha256 TEXT,PRIMARY KEY(thread_id,item_id,version));
      CREATE TABLE tool_activity_blocks(digest TEXT,part INTEGER,data BLOB,PRIMARY KEY(digest,part));
      CREATE TABLE tool_activity_events(thread_id TEXT,instance_id TEXT,session_id TEXT,epoch INTEGER,attempt_id TEXT,event_id TEXT,payload TEXT);`);
    const versions = [first, last].map(({ item, body }) => {
      const bytes = Buffer.from(JSON.stringify({ item, body }));
      const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
      for (let i = 0; i < bytes.length; i += 4096)
        f.db.run("INSERT INTO tool_activity_blocks VALUES(?,?,?)", [
          hash,
          i / 4096,
          bytes.subarray(i, i + 4096),
        ]);
      f.db.run("INSERT INTO tool_activity_versions VALUES(?,?,?,?,?,?)", [
        threadId,
        id,
        item.version,
        JSON.stringify(item),
        bytes.length,
        hash,
      ]);
      return { item, bytes, hash };
    });
    for (const e of [input, end]) {
      const { at: _at, ...fact } = e;
      f.db.run("INSERT INTO tool_activity_events VALUES(?,?,?,?,?,?,?)", [
        threadId,
        e.instanceId,
        e.nativeSessionId,
        e.epoch,
        e.attemptId,
        e.eventId,
        new Bun.CryptoHasher("sha256").update(JSON.stringify(fact)).digest("hex"),
      ]);
    }
    f.db.run("INSERT INTO tool_activity_sources VALUES(?,?,?,?,?,?,?)", [
      threadId,
      input.instanceId,
      input.nativeSessionId,
      input.epoch,
      input.callId,
      input.attemptId,
      id,
    ]);
    f.db.transaction(() => f.journal.record([{ objectType: "timelineItem", value: last.item }]))();
    f.db.run("UPDATE tool_activity_versions SET byte_length=byte_length-1 WHERE version='2'");
    expect(() => ThreadJournal.open(f.db, environmentId)).toThrow(
      "Incomplete legacy activity body",
    );
    expect(f.db.query("SELECT 1 FROM tool_activity_blocks LIMIT 1").get()).toBeTruthy();
    f.db.run("UPDATE tool_activity_versions SET byte_length=byte_length+1 WHERE version='2'");
    f.db.exec("DROP TABLE list_sources; DROP TABLE list_attempts; DROP TABLE list_watermarks;");
    const reopened = ThreadJournal.open(f.db, environmentId);
    const list = reopened.readList(
      { kind: "list", projectId: null },
      "visible",
      v.parse(PrincipalIdSchema, "owner"),
      () => true,
      () => false,
    );
    expect(list.sources.get(threadId)?.summary.version).toBe(
      v.parse(ObjectVersionSchema, list.head.through),
    );
    for (const { item, bytes, hash } of versions) {
      const opened = read(reopened, threadId, id, item.version);
      if (opened.kind !== "ready") throw Error("Missing migrated version");
      expect(opened.version.reference).toMatchObject({ sha256: hash, byteLength: bytes.length });
      expect(opened.version.item).toEqual(item);
      const restored = Buffer.alloc(bytes.length);
      for (let end = bytes.length; end > 0; ) {
        const start = Math.max(0, end - 389);
        restored.set(opened.version.read(start, end - start), start);
        end = start;
      }
      expect(restored.equals(bytes)).toBe(true);
    }
    expect(reopened.recordToolActivity(end)).toBe("unchanged");
    expect(reopened.recordToolActivity({ ...end, outputText: "other" })).toBe("conflict");
  } finally {
    f.db.close(true);
  }
}, 30000);

test("a call names its tool, its subject, its outcome and its end time once known", () => {
  const f = store();
  try {
    const threadId = f.recordThread("thread");
    const row = (protocolMinor: number) => {
      const found = f.journal
        .read(
          { threadId, environmentId, canRead: () => true, timelineItems: true, protocolMinor },
          "visible",
        )
        .rows.find((entry) => entry.row.objectType === "timelineItem");
      if (found?.row.objectType !== "timelineItem" || found.row.value.kind !== "toolActivity")
        throw Error("Missing activity row");
      return found.row.value;
    };
    f.journal.recordToolActivity(event({ inputJson: null, at: 100 }));
    expect(row(TIMELINE_DETAIL_MINOR)).toMatchObject({
      status: "running",
      exitCode: null,
      changedFiles: 0,
      endedAt: null,
    });
    expect("tool" in row(TIMELINE_DETAIL_MINOR)).toBe(false);

    f.journal.recordToolActivity(
      event({ eventId: "named", inputJson: null, tool: { name: "Edit" }, at: 150 }),
    );
    expect(row(TIMELINE_DETAIL_MINOR).tool).toEqual({ name: "Edit", kind: "edit", subject: null });
    f.journal.recordToolActivity(
      event({
        eventId: "input",
        phase: "progress",
        inputJson: JSON.stringify({ file_path: "notes/outline.md", old_string: "a" }),
        tool: { name: "Write", hint: "read" },
        at: 200,
      }),
    );
    expect(row(TIMELINE_DETAIL_MINOR).tool).toEqual({
      name: "Edit",
      kind: "edit",
      subject: "notes/outline.md",
    });
    const end = event({
      eventId: "end",
      phase: "ended",
      inputJson: null,
      outputText: "failed",
      exitCode: 2,
      changes: [{ path: "notes/outline.md", change: "modified", destination: null, patch: null }],
      at: 300,
    });
    expect(f.journal.recordToolActivity(end)).toBe("stored");
    expect(f.journal.recordToolActivity({ ...end, tool: { name: "Edit" }, at: 999 })).toBe(
      "unchanged",
    );
    const current = row(TIMELINE_DETAIL_MINOR);
    expect(current).toMatchObject({
      phase: "ended",
      tool: { name: "Edit", kind: "edit", subject: "notes/outline.md" },
      status: "failed",
      exitCode: 2,
      changedFiles: 1,
      endedAt: 300,
      createdAt: 100,
      version: "4",
    });

    const older = row(TIMELINE_DETAIL_MINOR - 1);
    expect(older).toEqual(toolActivityForProtocol(current, TIMELINE_DETAIL_MINOR - 1));
    for (const field of ["tool", "status", "exitCode", "changedFiles", "endedAt"])
      expect(field in older).toBe(false);

    const sent = (protocolMinor: number) => {
      const version = f.journal.activityTransfer(threadId, current.id, "4", protocolMinor);
      if (!version) throw Error("Missing activity version");
      const bytes = Buffer.from(version.read(0, version.reference.byteLength));
      expect(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")).toBe(
        version.reference.sha256,
      );
      return v.parse(ToolActivityContentSchema, JSON.parse(bytes.toString("utf8")));
    };
    expect(sent(TIMELINE_DETAIL_MINOR).item).toEqual(current);
    expect(sent(TIMELINE_DETAIL_MINOR - 1).item).toEqual(older);
    expect(sent(TIMELINE_DETAIL_MINOR - 1).body).toEqual(sent(TIMELINE_DETAIL_MINOR).body);
  } finally {
    f.db.close();
  }
}, 30000);

test("the classifier reads a kind from the native name or the adapter's hint, and one subject", () => {
  const long = "x".repeat(300);
  const cases: [string, unknown, ToolKind | undefined, ToolKind, string | null][] = [
    ["Bash", { command: "bun test" }, undefined, "command", "bun test"],
    ["shell", { command: ["git", "status"] }, undefined, "command", "git status"],
    ["commandExecution", { command: long }, "command", "command", long.slice(0, 240)],
    ["Read", { file_path: "a.ts" }, undefined, "read", "a.ts"],
    ["MultiEdit", { paths: ["b.ts", "c.ts"] }, undefined, "edit", "b.ts"],
    ["apply_patch", { path: "d.ts" }, undefined, "edit", "d.ts"],
    ["Grep", { pattern: "needle", path: "src" }, undefined, "search", "needle"],
    ["LS", { path: "src" }, undefined, "search", "src"],
    ["WebSearch", { query: "bun sqlite" }, undefined, "webSearch", "bun sqlite"],
    ["WebFetch", { url: "https://example.test/" }, undefined, "fetch", "https://example.test/"],
    [
      "Task",
      { description: "Review the notes", prompt: "p" },
      undefined,
      "agent",
      "Review the notes",
    ],
    ["TodoWrite", { todos: [] }, undefined, "plan", null],
    ["mcp__github__create_issue", { title: "t" }, undefined, "other", null],
    ["mcp__files__read", { path: "e.ts" }, "read", "read", "e.ts"],
    ["Reading the notes", { paths: ["f.ts"] }, "read", "read", "f.ts"],
    ["Bash", { command: "ls" }, "other", "command", "ls"],
    ["Unknown tool", { command: "ls" }, undefined, "other", null],
    ["Bash", "not an object", undefined, "command", null],
    ["Read", { file_path: "\ud83d" }, undefined, "read", "�"],
  ];
  for (const [name, input, hint, kind, subject] of cases)
    expect(classifyTool(name, JSON.stringify(input), hint)).toEqual({ name, kind, subject });
  expect(classifyTool("Bash", null)).toEqual({ name: "Bash", kind: "command", subject: null });
  expect(classifyTool("Bash", "{")).toEqual({ name: "Bash", kind: "command", subject: null });
  expect(classifyTool(long, null).name).toBe(long.slice(0, 240));
}, 30000);
