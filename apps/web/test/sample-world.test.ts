import { expect, test } from "bun:test";
import {
  type ExecutorInstance,
  type ListRow,
  type MessageKey,
  Refusal,
  type ThreadState,
  inputOf,
  sayIn,
} from "@kraka/interface-core";
import type { Timers } from "../src/dev/sample-thread";
import { sampleWork } from "../src/dev/sample-world";

const now = Date.UTC(2026, 10, 20, 12);
const say = sayIn("en");

function clockwork() {
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  let time = 0;
  let serial = 0;
  const timers: Timers = {
    set: (run, ms) => {
      serial += 1;
      waiting.set(serial, { at: time + ms, run });
      return serial;
    },
    clear: (handle) => {
      waiting.delete(handle as number);
    },
  };
  const flush = (): void => {
    for (let turn = 0; turn < 500_000 && waiting.size > 0; turn += 1) {
      let next: number | null = null;
      for (const [id, entry] of waiting) {
        if (next === null || entry.at < (waiting.get(next)?.at ?? 0)) {
          next = id;
        }
      }
      const entry = next === null ? undefined : waiting.get(next);
      if (next === null || entry === undefined) {
        return;
      }
      waiting.delete(next);
      time = entry.at;
      entry.run();
    }
  };
  return { timers, flush };
}

function world() {
  const clock = clockwork();
  const { work, threads } = sampleWork({ language: "en", now, timers: clock.timers, pace: 1 });
  const rows = (): readonly ListRow[] => threads.state.get().rows;
  const row = (threadId: string): ListRow => {
    const found = rows().find((held) => held.summary.threadId === threadId);
    if (found === undefined) {
      throw new Error(`no row for ${threadId}`);
    }
    return found;
  };
  const titled = (key: MessageKey): string => {
    const found = rows().find((held) => held.summary.title === say(key));
    if (found === undefined) {
      throw new Error(`no thread titled ${key}`);
    }
    return found.summary.threadId;
  };
  const executor = (family: ExecutorInstance["family"]): ExecutorInstance => {
    const found = work.catalog.get().executors.find((held) => held.family === family);
    if (found === undefined) {
      throw new Error(`no ${family} instance`);
    }
    return found;
  };
  const after = async <T>(promise: Promise<T>): Promise<T> => {
    clock.flush();
    return promise;
  };
  return { work, threads, rows, row, titled, executor, after, flush: clock.flush };
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Refusal) {
      return error.key;
    }
    throw error;
  }
  throw new Error("expected a refusal");
}

const scenes: readonly (readonly [MessageKey, ThreadState, boolean])[] = [
  ["say.sample.migrate_the_settings_store", "approval", true],
  ["say.sample.why_is_the_cold_start_slow", "answer", true],
  ["say.sample.bump_dependencies", "plan", true],
  ["say.sample.add_rate_limiting_to_the_gateway", "quota", true],
  ["say.sample.convert_these_pngs_to_webp", "check", true],
  ["say.sample.fix_reconnect_after_sleep", "work", false],
  ["say.sample.review_the_auth_middleware", "wait", false],
  ["say.sample.refactor_the_row_projection", "unknown", true],
  ["say.sample.tune_the_connection_pool", "work", false],
  ["say.sample.port_the_scheduler_tests", "preparation", false],
  ["say.sample.design_the_conversation_sidebar", "ready", false],
];

test("list rows carry the state of their scene", () => {
  const sample = world();
  expect(sample.threads.state.get().link).toBe("current");
  for (const [title, state, needsHuman] of scenes) {
    const row = sample.row(sample.titled(title));
    expect([title, row.state, row.needsHuman]).toEqual([title, state, needsHuman]);
  }
  const approvals = sample.row(sample.titled("say.sample.migrate_the_settings_store"));
  expect([approvals.summary.openTodos, approvals.summary.activeRounds]).toEqual([2, 1]);
  const pinned = sample.row(sample.titled("say.sample.design_the_conversation_sidebar"));
  expect(pinned.summary.lifecycle.state).toMatchObject({ kind: "active" });
  expect(
    pinned.summary.lifecycle.state.kind === "active" ? pinned.summary.lifecycle.state.pinnedAt : 0,
  ).toBe(pinned.summary.createdAt);
  expect(sample.rows().every((row) => /^cnv_01KA\d{22}$/.test(row.summary.threadId))).toBe(true);
  expect(sample.threads.state.get().counts).toEqual({
    active: 18,
    pinned: 1,
    snoozed: 0,
    settled: 4,
    archived: 1,
  });
});

test("opening a thread builds the timeline its row announced", () => {
  const sample = world();
  const before = sample.rows();
  for (const row of before) {
    const snapshot = sample.work.openThread(row.summary.threadId).state.get();
    const next = sample.row(row.summary.threadId);
    expect([next.summary.title, next.state, next.summary]).toEqual([
      row.summary.title,
      row.state,
      row.summary,
    ]);
    expect(snapshot.ready).toBe(true);
    expect(snapshot.facts?.projectId).toBe(row.summary.projectId);
    expect(snapshot.requests.filter((request) => request.state === "open")).toHaveLength(
      row.summary.openTodos,
    );
  }
  const held = sample.work
    .openThread(sample.titled("say.sample.refactor_the_row_projection"))
    .state.get();
  expect(held.rounds.slice(-3).map((round) => round.state)).toEqual([
    "interrupted",
    "held",
    "held",
  ]);
  expect(held.rounds.length).toBeGreaterThan(400);
  const limited = sample.work
    .openThread(sample.titled("say.sample.add_rate_limiting_to_the_gateway"))
    .state.get();
  expect(limited.rounds.at(-1)?.limit).not.toBeNull();
  const reviewed = sample.work
    .openThread(sample.titled("say.sample.convert_these_pngs_to_webp"))
    .state.get();
  expect(reviewed.review).toBe(reviewed.rounds.at(-1)?.id ?? null);
});

test("pinning, settling and archiving move a thread between counts", async () => {
  const sample = world();
  const id = sample.titled("say.sample.summarize_the_week_s_notes");
  const counts = () => sample.threads.state.get().counts;
  const stale = sample.row(id).summary;
  await sample.threads.change(stale, { kind: "pin", position: "1024" });
  expect(counts()).toMatchObject({ active: 18, pinned: 2 });
  expect(sample.row(id).summary.lifecycle.state).toMatchObject({ pinPosition: "1024" });
  expect(await refusal(sample.threads.change(stale, { kind: "settle" }))).toBe(
    "local.threads.conflict",
  );
  await sample.threads.change(sample.row(id).summary, { kind: "settle" });
  expect(counts()).toMatchObject({ active: 17, pinned: 1, settled: 5 });
  expect(sample.row(id).summary.lifecycle.state.kind).toBe("settled");
  expect(await refusal(sample.threads.change(sample.row(id).summary, { kind: "unpin" }))).toBe(
    "local.threads.invalid",
  );
  const settled = sample.row(id).summary;
  await sample.threads.change(settled, { kind: "archive" });
  expect(counts()).toMatchObject({ active: 17, settled: 4, archived: 2 });
  expect(sample.rows().some((row) => row.summary.threadId === id)).toBe(false);
  const archived = await sample.threads.readArchived();
  expect(archived.map((thread) => thread.threadId)).toContain(id);
  const busy = sample.row(sample.titled("say.sample.migrate_the_settings_store")).summary;
  expect(
    await refusal(sample.threads.change(busy, { kind: "snooze", until: now + 3_600_000 })),
  ).toBe("local.threads.invalid");
  const quiet = sample.row(sample.titled("say.sample.draft_the_release_notes")).summary;
  await sample.threads.change(quiet, { kind: "snooze", until: now + 3_600_000 });
  expect(counts().snoozed).toBe(1);
});

test("renaming and removing a thread change the list", async () => {
  const sample = world();
  const id = sample.titled("say.sample.draft_the_release_notes");
  await sample.threads.rename(sample.row(id).summary, "  Release notes for 0.2  ");
  expect(sample.row(id).summary.title).toBe("Release notes for 0.2");
  expect(await refusal(sample.threads.rename(sample.row(id).summary, "  "))).toBe(
    "err.proto.invalid_params",
  );
  const found = await sample.threads.search("release notes");
  expect(found.threads.map((thread) => thread.threadId)).toEqual([id]);
  const removed = sample.row(id).summary;
  await sample.threads.remove(removed);
  expect(sample.rows().some((row) => row.summary.threadId === id)).toBe(false);
  expect(await refusal(sample.threads.remove(removed))).toBe("local.threads.invalid");
});

test("sending in an idle thread works, then waits for review", async () => {
  const sample = world();
  const id = sample.titled("say.sample.design_the_conversation_sidebar");
  const session = sample.work.openThread(id);
  const rounds = session.state.get().rounds.length;
  await session.send({
    text: "Look at this",
    mentions: ["src/client/pool.rs"],
    attachments: [
      { id: "a1", name: "shot.png", media: "image/png", bytes: 3, data: "AAAA" },
      { id: "a2", name: "notes.txt", media: "text/plain", bytes: 3, data: "AAAA" },
    ],
  });
  expect(sample.row(id)).toMatchObject({ state: "work", needsHuman: false });
  expect(sample.row(id).summary.activeRounds).toBe(1);
  const started = session.state.get();
  expect(started.rounds).toHaveLength(rounds + 1);
  expect(started.rounds.at(-1)?.state).toBe("working");
  const sent = started.messages.find((message) => message.id === started.rounds.at(-1)?.messageId);
  expect(sent?.mentions).toEqual([
    { kind: "file", label: "src/client/pool.rs", target: "src/client/pool.rs", available: true },
  ]);
  expect(
    sent?.attachments.map((attachment) => [
      attachment.kind,
      attachment.name,
      attachment.bytes,
      attachment.url,
    ]),
  ).toEqual([
    ["image", "shot.png", 3, "data:image/png;base64,AAAA"],
    ["file", "notes.txt", 3, null],
  ]);
  sample.flush();
  expect(sample.row(id)).toMatchObject({ state: "check", needsHuman: true });
  expect(sample.row(id).summary.activeRounds).toBe(0);
  const ended = session.state.get();
  expect(ended.rounds.at(-1)?.state).toBe("finished");
  expect(ended.review).toBe(ended.rounds.at(-1)?.id ?? null);
  await session.markReviewed();
  expect(sample.row(id).state).toBe("ready");
  expect(session.state.get().review).toBeNull();
  expect(await refusal(session.send(inputOf("  ")))).toBe("err.proto.invalid_params");
});

test("sending while a round runs queues the next one", async () => {
  const sample = world();
  const id = sample.titled("say.sample.fix_reconnect_after_sleep");
  const session = sample.work.openThread(id);
  const rounds = session.state.get().rounds.length;
  expect(session.state.get().rounds.at(-1)?.state).toBe("working");
  await session.send(inputOf("Then update the changelog"));
  const queued = session.state.get();
  expect(queued.rounds).toHaveLength(rounds + 1);
  expect(queued.rounds.slice(-2).map((round) => round.state)).toEqual(["working", "queued"]);
  expect(sample.row(id).state).toBe("work");
  sample.flush();
  expect(
    session.state
      .get()
      .rounds.slice(-2)
      .map((round) => round.state),
  ).toEqual(["finished", "finished"]);
  expect(sample.row(id).state).toBe("check");
});

test("stopping a round holds what was queued behind it", async () => {
  const sample = world();
  const id = sample.titled("say.sample.fix_reconnect_after_sleep");
  const session = sample.work.openThread(id);
  await session.send(inputOf("Then update the changelog"));
  await session.stop();
  expect(session.state.get().rounds.at(-2)?.state).toBe("stopping");
  sample.flush();
  expect(
    session.state
      .get()
      .rounds.slice(-2)
      .map((round) => round.state),
  ).toEqual(["stopped", "held"]);
  expect(sample.row(id).state).toBe("preparation");
  expect(await refusal(session.stop())).toBe("err.turn.not_running");
  await session.releaseQueue();
  expect(sample.row(id).state).toBe("work");
  sample.flush();
  expect(sample.row(id).state).toBe("check");
  expect(await refusal(session.releaseQueue())).toBe("err.queue.not_held");
});

test("deciding the approvals of a thread and of its subagent", async () => {
  const sample = world();
  const id = sample.titled("say.sample.migrate_the_settings_store");
  const session = sample.work.openThread(id);
  const open = () => session.state.get().requests.filter((request) => request.state === "open");
  expect(open().map((request) => request.threadId === null)).toEqual([true, false]);
  const own = open().find((request) => request.threadId === null);
  const child = open().find((request) => request.threadId !== null);
  await session.decide(own?.id ?? "", { key: "once", decision: "allow", scope: "once" });
  expect(sample.row(id)).toMatchObject({ state: "approval", summary: { openTodos: 1 } });
  const answered = session.state.get().requests.find((request) => request.id === own?.id);
  expect(answered?.reply).toEqual({ kind: "approval", decision: "allow", scope: "once" });
  await session.decide(child?.id ?? "", { key: "once", decision: "allow", scope: "once" });
  expect(sample.row(id)).toMatchObject({ state: "work", summary: { openTodos: 0 } });
  expect(session.state.get().children.map((held) => held.state)).toEqual(["working"]);
  sample.flush();
  expect(sample.row(id).state).toBe("check");
});

test("answering a question resumes the round", async () => {
  const sample = world();
  const id = sample.titled("say.sample.why_is_the_cold_start_slow");
  const session = sample.work.openThread(id);
  const [request] = session.state.get().requests.filter((held) => held.state === "open");
  await session.answer(request?.id ?? "", [{ key: "target", answer: "Cold start" }]);
  expect(sample.row(id).state).toBe("work");
  sample.flush();
  expect(sample.row(id).state).toBe("check");
});

test("a started thread appears in the list and plays its first round", async () => {
  const sample = world();
  const [project] = sample.work.catalog.get().projects;
  const codex = sample.executor("codex");
  const start = {
    projectId: project?.id ?? "",
    checkout: "new",
    base: null,
    executor: { instanceId: codex.id, model: null },
    mode: "edits",
    input: inputOf(`Write the changelog for the next release ${"and more ".repeat(10)}`),
  } as const;
  const id = await sample.work.startThread(start);
  const row = sample.row(id);
  expect(row.state).toBe("work");
  expect(row.summary.title).toBe(start.input.text.slice(0, 60));
  expect(row.summary.branch).toBe("kraka/task-1");
  expect(row.summary.executor).toEqual({ instanceId: codex.id, model: null });
  expect(row.summary.projectId).toBe(start.projectId);
  const session = sample.work.openThread(id);
  expect(session.state.get().facts).toEqual({
    projectId: start.projectId,
    worktreeId: null,
    mode: "edits",
    modeChange: true,
    executor: start.executor,
  });
  expect(session.state.get().rounds.map((round) => round.state)).toEqual(["working"]);
  sample.flush();
  expect(sample.row(id).state).toBe("check");
  const pi = sample.executor("pi");
  expect(
    await refusal(
      sample.work.startThread({ ...start, executor: { instanceId: pi.id, model: null } }),
    ),
  ).toBe("err.binding.executor_unavailable/not_logged_in");
  expect(await refusal(sample.work.startThread({ ...start, projectId: "prj_none" }))).toBe(
    "err.project.not_active",
  );
  const forked = await session.fork(session.state.get().rounds[0]?.id ?? "");
  expect(sample.row(forked).summary.title).toBe(row.summary.title);
  expect(sample.work.openThread(forked).state.get().facts?.executor).toEqual(start.executor);
});

test("a thread's mode changes within its executor's ceiling and lowering is always allowed", async () => {
  const sample = world();
  const [project] = sample.work.catalog.get().projects;
  const opencode = sample.executor("opencode");
  const id = await sample.work.startThread({
    projectId: project?.id ?? "",
    checkout: "current",
    base: null,
    executor: { instanceId: opencode.id, model: null },
    mode: "ask",
    input: inputOf("Tidy the readme"),
  });
  const session = sample.work.openThread(id);
  expect(session.state.get().facts).toMatchObject({ mode: "ask", modeChange: true });
  await session.setMode("edits");
  expect(session.state.get().facts?.mode).toBe("edits");
  expect(await refusal(session.setMode("open"))).toBe("err.mode.executor");
  expect(session.state.get().facts?.mode).toBe("edits");
  await session.setMode("ask");
  expect(session.state.get().facts?.mode).toBe("ask");
});

test("switch previews tell a model change from a handoff and a refusal", async () => {
  const sample = world();
  const id = sample.titled("say.sample.design_the_conversation_sidebar");
  const session = sample.work.openThread(id);
  const claude = sample.executor("claude-code");
  const codex = sample.executor("codex");
  const pi = sample.executor("pi");
  const opencode = sample.executor("opencode");
  const current = session.state.get().facts?.executor ?? null;
  expect(current?.instanceId).toBe(claude.id);
  const sonnet = { instanceId: claude.id, model: { id: "claude-sonnet-5-5", options: {} } };
  const model = await sample.after(session.previewSwitch(sonnet));
  expect(model).toMatchObject({ kind: "changeModel", effectiveAt: "now", refusal: null });
  const handoff = await sample.after(
    session.previewSwitch({ instanceId: codex.id, model: { id: "gpt-5.5", options: {} } }),
  );
  expect(handoff).toMatchObject({
    kind: "createWithHandoff",
    coverage: "complete",
    omitted: 0,
    carried: session.state.get().messages.length,
    refusal: null,
  });
  expect(handoff.historyTokens).toBeGreaterThan(0);
  expect(handoff.windowTokens).toBeGreaterThan(handoff.historyTokens ?? 0);
  for (const pick of [
    { instanceId: pi.id, model: null },
    { instanceId: "exe_unknown", model: null },
    { instanceId: opencode.id, model: { id: "local/qwen3-coder-30b", options: {} } },
  ]) {
    const refused = await sample.after(session.previewSwitch(pick));
    expect(refused).toMatchObject({ kind: "reject", refusal: "targetUnavailable" });
    expect(await refusal(session.switchSession(refused.id))).toBe(
      "err.binding.executor_unavailable",
    );
  }
  const same = current === null ? null : await sample.after(session.previewSwitch(current));
  expect(same?.kind).toBe("reuseSession");
  expect(sample.row(id).summary.executor).toEqual({
    instanceId: claude.id,
    model: current?.model?.id ?? null,
  });
  expect(sample.row(id).summary.branch).toBeNull();
  await session.switchSession(handoff.id);
  expect(session.state.get().facts?.executor).toEqual(handoff.executor);
  expect(sample.row(id).summary.executor).toEqual({ instanceId: codex.id, model: "gpt-5.5" });
  expect(session.state.get().marks.map((mark) => [mark.kind, mark.detail])).toEqual([
    ["switched", "Codex · GPT-5.5"],
  ]);
  expect(await refusal(session.switchSession(handoff.id))).toBe("err.handoff.preview_stale");
  expect(await refusal(session.switchSession(model.id))).toBe("err.handoff.preview_stale");
  expect(await refusal(session.switchSession("missing"))).toBe("err.handoff.preview_stale");
  await session.send(inputOf("Carry on"));
  const running = session.previewSwitch({
    instanceId: codex.id,
    model: { id: "gpt-5.5-mini", options: { effort: "low" } },
  });
  expect(await sample.after(running)).toMatchObject({
    kind: "changeModel",
    effectiveAt: "nextTurn",
    executor: { model: { id: "gpt-5.5-mini", options: { effort: "low" } } },
  });
});

test("the catalog names projects and executors the interface can gate on", async () => {
  const sample = world();
  const catalog = sample.work.catalog.get();
  expect(catalog.projects.map((project) => project.name)).toEqual([
    "atlas",
    "Harbor API",
    "field-notes",
    "tidepool",
    "scratch",
  ]);
  expect(catalog.executors.map((executor) => executor.family)).toEqual([
    "claude-code",
    "codex",
    "opencode",
    "pi",
    "acp",
  ]);
  expect(catalog.executors.filter((executor) => executor.signedIn === "no")).toHaveLength(1);
  expect(
    catalog.executors.every(
      (executor) => executor.models.filter((model) => model.isDefault).length === 1,
    ),
  ).toBe(true);
  expect(sample.executor("codex").capabilities).toContain("forkAtRound");
  expect(sample.executor("acp").capabilities).not.toContain("forkAtRound");
  expect(sample.work.connection.get()).toMatchObject({ link: "connected", local: true });
  expect(sample.work.connection.get().permissions).toHaveLength(9);
  const added = await sample.after(sample.work.projects.add("/srv/example/lantern/", true));
  expect(sample.work.catalog.get().projects.at(-1)).toEqual({
    id: added.projectId,
    name: "lantern",
    root: "/srv/example/lantern",
    repository: false,
    scratch: false,
  });
  const scratch = sample.work.catalog.get().projects.find((project) => project.scratch);
  expect(scratch?.root).toBeNull();
  expect(await sample.work.openScratch()).toBe(scratch?.id ?? "");
  expect(await refusal(sample.after(sample.work.projects.add("lantern", false)))).toBe(
    "why.addp.invalid",
  );
});

test("files list by directory and search finds a nested file", async () => {
  const sample = world();
  const [project] = sample.work.catalog.get().projects;
  const target = { projectId: project?.id ?? "", worktreeId: null };
  const hits = await sample.after(sample.work.searchFiles(target, "middle"));
  expect(hits).toEqual([{ path: "src/server/middleware.rs", kind: "file" }]);
  const top = await sample.after(sample.work.listFiles(target, ""));
  expect(top.map((entry) => entry.name)).toEqual([
    ".github",
    "Cargo.toml",
    "README.md",
    "docs",
    "package.json",
    "src",
    "tests",
  ]);
  expect(top.find((entry) => entry.name === "src")?.kind).toBe("directory");
  const nested = await sample.after(sample.work.listFiles(target, "src/server"));
  expect(nested.map((entry) => entry.name)).toEqual(["auth.rs", "middleware.rs", "routes.rs"]);
  expect(await refusal(sample.work.listFiles(target, "src/missing"))).toBe("err.fs.not_found");
  expect(
    await refusal(sample.work.searchFiles({ projectId: "prj_none", worktreeId: null }, "a")),
  ).toBe("err.fs.not_found");
});

test("a thread on its own worktree lists its branch, and a thread without a project lists none", () => {
  const sample = world();
  const settings = sample.row(sample.titled("say.sample.migrate_the_settings_store"));
  expect(settings.summary.branch).toBe("kraka/settings-store");
  const scratch = sample.work.catalog.get().projects.find((project) => project.scratch);
  const unfiled = sample.row(sample.titled("say.sample.convert_these_pngs_to_webp"));
  expect(unfiled.summary.projectId).toBe(scratch?.id ?? "");
  expect(unfiled.summary.branch).toBeNull();
  const unbound = sample.row(sample.titled("say.sample.explain_the_retry_budget"));
  expect(unbound.summary.executor).toBeNull();
});

test("queued messages can be reordered, and a stale order is refused", async () => {
  const sample = world();
  const id = sample.titled("say.sample.fix_reconnect_after_sleep");
  const session = sample.work.openThread(id);
  await session.send(inputOf("First"));
  await session.send(inputOf("Second"));
  await session.send(inputOf("Third"));
  const queued = () =>
    session.state
      .get()
      .rounds.filter((round) => round.state === "queued")
      .sort((first, second) => first.place - second.place);
  const textOf = (messageId: string) =>
    session.state.get().messages.find((message) => message.id === messageId)?.text;
  const [first, second, third] = queued().map((round) => round.id);
  expect(queued().map((round) => textOf(round.messageId))).toEqual(["First", "Second", "Third"]);
  await session.reorderQueue([third ?? "", first ?? "", second ?? ""]);
  expect(queued().map((round) => textOf(round.messageId))).toEqual(["Third", "First", "Second"]);
  expect(await refusal(session.reorderQueue([first ?? "", second ?? ""]))).toBe(
    "err.queue.changed",
  );
  expect(await refusal(session.reorderQueue([first ?? "", first ?? "", second ?? ""]))).toBe(
    "err.queue.changed",
  );
});
