import {
  type AuthorizationTarget,
  canonicalJson,
  type CommandId,
  CommandIdSchema,
  type CommandReceipt,
  isTerminalRoundPhase,
  type ObjectVersion,
  ObjectVersionSchema,
  type PermissionItem,
  type PrincipalId,
  type ProjectId,
  REQUEST_METHODS,
  SCHEDULE_LIMITS,
  SCHEDULE_RULE_FORMAT,
  type ScheduleDispatch,
  type ScheduledRound,
  type ScheduledTask,
  type ScheduledTaskId,
  ScheduledTaskIdSchema,
  ScheduledTaskSchema,
  type ScheduledTrigger,
  ScheduledTriggerSchema,
  type ScheduleFailure,
  type ScheduleRule,
  ScheduleRuleSchema,
  type ScheduleSelection,
  type ScheduleTriggerKey,
  type SignedRequest,
  type SyncPosition,
  SyncPositionSchema,
  type ThreadId,
  ThreadSchema,
  WorktreeIdSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import { type FirstSendContext, type LocalActor, recordCommand } from "../store/command-receipts";
import { acceptFirstInput } from "../thread/first-send";
import {
  type FirstSendStore,
  readProject,
  readReceipt,
  readRound,
  readThread,
} from "../store/first-send-store";
import { applyInputCommand } from "../thread/input-command";
import {
  dueAfter,
  firstDue,
  lateness,
  resolveRule,
  type StoredRule,
  zoneOffsetMs,
} from "./schedule-rule";

export const scheduledTaskTables = `
CREATE TABLE IF NOT EXISTS scheduled_tasks(id TEXT PRIMARY KEY,project TEXT NOT NULL,state TEXT NOT NULL,format INTEGER NOT NULL,rule TEXT NOT NULL,changed TEXT NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scheduled_triggers(task TEXT NOT NULL,key TEXT NOT NULL,round TEXT,open INTEGER NOT NULL,changed TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(task,key));
CREATE INDEX IF NOT EXISTS scheduled_triggers_open ON scheduled_triggers(task) WHERE open=1;
CREATE INDEX IF NOT EXISTS scheduled_tasks_changed ON scheduled_tasks(CAST(changed AS INTEGER));
CREATE INDEX IF NOT EXISTS scheduled_triggers_changed ON scheduled_triggers(CAST(changed AS INTEGER));
CREATE TABLE IF NOT EXISTS scheduled_due(task TEXT PRIMARY KEY,revision TEXT NOT NULL,due INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS scheduled_due_time ON scheduled_due(due,task);
`;

export interface ScheduleClock {
  /** UTC Unix milliseconds of the environment wall clock. */
  wall(): number;
  /** A clock that never goes back. It measures waits inside this process. */
  monotonic(): number;
  /** The host IANA zone, frozen into a local rule when it is saved. */
  zone(): string;
  /** Calls back on the monotonic clock until the returned function runs. */
  every(ms: number, tick: () => void): () => void;
}
export const systemScheduleClock: ScheduleClock = {
  wall: Date.now,
  monotonic: () => performance.now(),
  zone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  every(ms, tick) {
    const timer = setInterval(tick, ms);
    timer.unref();
    return () => clearInterval(timer);
  },
};
export type ScheduleAuthorization = (
  principal: PrincipalId,
  permission: PermissionItem,
  target: AuthorizationTarget,
) => boolean;
type Selected = { resolved: ScheduleSelection; selected(roundId: string): void };
/** The writer supplies the executor registry. The choice runs inside the dispatch transaction. */
export interface ScheduleExecutorDriver {
  /** Probes outside the write transaction so that the choice below sees a current instance. */
  prepare(projectId: ProjectId, selection: ScheduleSelection, owner: PrincipalId): Promise<void>;
  /** Null when this selection cannot start a thread in the project. */
  choose(projectId: ProjectId, selection: ScheduleSelection, owner: PrincipalId): Selected | null;
  /** The effective choice of a thread that already has rounds. */
  forThread(threadId: ThreadId, selection: ScheduleSelection): ScheduleSelection;
}
type Slot = { taskId: ScheduledTaskId; scheduleRevision: ObjectVersion; dueAt: number };
/** Private observation points of the fixture writer. Product writers leave them unset. */
export interface ScheduleHooks {
  beforeCommit?(slot: Slot): void;
  afterCommit?(slot: Slot, trigger: ScheduledTrigger): void;
  /** Called after every due row of one pass committed or recorded its reason. */
  scanned?(report: Extract<ScanReport, { kind: "finished" }>): void;
}
export type DueOutcome =
  | {
      kind: "skipped";
      reason:
        | "missing"
        | "deleted"
        | "paused"
        | "revisionChanged"
        | "notDue"
        | "ruleUnavailable"
        | "consumed"
        | "busy";
    }
  | { kind: "recorded"; trigger: ScheduledTrigger; task: ScheduledTask; worktreeId?: string };
export type ScanReport =
  | { kind: "skipped" }
  | {
      kind: "finished";
      at: number;
      results: { taskId: string; dueAt: number; outcome: string }[];
    };

/** Fills the choices a request left out from the saved task, or with no preference. */
export const selectionOf = (
  input: Create["selection"],
  old?: ScheduleSelection,
): ScheduleSelection => ({
  instanceId: input?.instanceId === undefined ? (old?.instanceId ?? null) : input.instanceId,
  model: input?.model === undefined ? (old?.model ?? null) : input.model,
  workspace: input?.workspace ?? old?.workspace ?? "projectRoot",
  mode: input?.mode === undefined ? (old?.mode ?? null) : input.mode,
});
type Create = Extract<SignedRequest, { method: "schedule.create" }>["payload"];
type Edit = Extract<SignedRequest, { method: "schedule.edit" }>["payload"];
type Resume = Extract<SignedRequest, { method: "schedule.resume" }>["payload"];
type Versioned = Extract<SignedRequest, { method: "schedule.pause" }>["payload"];
type SendInput = Extract<SignedRequest, { method: "input.send" }>;
type Row = {
  id: string;
  format: number;
  rule: string;
  changed: string;
  data: string;
};
/** A stored task and the rule it can schedule from. A row this reader cannot interpret keeps its bytes. */
type Stored = { task: ScheduledTask; rule: StoredRule | null };
const next = (version: string) => v.parse(ObjectVersionSchema, String(BigInt(version) + 1n));
const sameKey = (a: ScheduleTriggerKey | null, b: ScheduleTriggerKey) =>
  !!a && canonicalJson(a) === canonicalJson(b);

/** Thread for a bound continuation, otherwise the project that a dispatch starts a thread in. */
export function scheduleTarget(task: Pick<ScheduledTask, "target" | "projectId">) {
  return task.target.kind === "continueThread" && task.target.threadId
    ? ({ kind: "thread", threadId: task.target.threadId } as const)
    : ({ kind: "project", projectId: task.projectId } as const);
}

function observeRound(store: FirstSendStore, roundId: string): ScheduledRound | null {
  const round = readRound(store.db, roundId);
  if (!round) return null;
  const phase = round.attempt.phase;
  let state: ScheduledRound["state"];
  switch (phase.kind) {
    case "filed":
    case "armed":
    case "handed":
    case "recovering":
    case "received":
      state = "queued";
      break;
    case "working":
    case "closing":
      state = "working";
      break;
    case "finished":
    case "handled":
      state = "succeeded";
      break;
    case "endedEarly":
      state =
        phase.reason === "failed" ? "failed" : phase.reason === "stopped" ? "stopped" : "unknown";
      break;
    case "interrupted":
      state = "failed";
      break;
    case "notDelivered":
      state = "notDelivered";
      break;
    case "uncertain":
    case "unobserved":
      state = "unknown";
      break;
  }
  const root =
    "root" in phase
      ? phase.root
      : phase.kind === "unobserved" && "root" in phase.seen
        ? phase.seen.root
        : null;
  return {
    state,
    place: round.place,
    held: (phase.kind === "filed" || phase.kind === "recovering") && phase.gate === "held",
    attemptId: round.attempt.attemptId,
    deliveryId: round.attempt.deliveryId,
    startedAt: root?.beganAt ?? null,
    endedAt: "endedAt" in phase ? phase.endedAt : null,
  };
}
const settled = (round: ScheduledRound | null) =>
  !round || (round.state !== "queued" && round.state !== "working" && round.state !== "unknown");

export class ScheduledTasks {
  clock: ScheduleClock = systemScheduleClock;
  driver: ScheduleExecutorDriver | null = null;
  authorize: ScheduleAuthorization = () => false;
  hooks: ScheduleHooks = {};
  /** Runs after a dispatch commits. The writer starts the thread pump or the worktree preparation. */
  dispatched:
    | ((outcome: Extract<DueOutcome, { kind: "recorded" }>, commandId: CommandId) => void)
    | null = null;
  private readonly claims = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private hint: { due: number | null; readAt: number } | null = null;
  /** Triggers whose round is still being followed. Zero lets every journal wake return at once. */
  private open: number;
  private scanning = false;
  private following = false;
  constructor(readonly store: FirstSendStore) {
    this.open = this.countOpen();
    store.sync.subscribe(() => this.follow());
  }
  private countOpen() {
    return (
      this.db
        .query<{ n: number }, []>("SELECT COUNT(*) n FROM scheduled_triggers WHERE open=1")
        .get()?.n ?? 0
    );
  }
  private get db() {
    return this.store.db;
  }
  /** Fires after a task or trigger change commits. */
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private published() {
    this.hint = null;
    for (const listener of this.listeners) listener();
  }
  /** Invalidates the due hint. The next scan reads the durable index. */
  wake() {
    this.hint = null;
  }
  position() {
    return v.parse(SyncPositionSchema, String(BigInt(this.store.sync.nextPosition()) - 1n));
  }
  private stamp() {
    return v.parse(SyncPositionSchema, this.store.sync.advanceClock());
  }

  private decode(row: Row): Stored {
    const parsed =
      row.format === SCHEDULE_RULE_FORMAT
        ? v.safeParse(ScheduleRuleSchema, JSON.parse(row.rule))
        : null;
    let rule: StoredRule | null =
      parsed?.success && parsed.output.kind !== "unavailable" ? parsed.output : null;
    let view: ScheduleRule = rule ?? {
      kind: "unavailable",
      format: row.format,
      reason: "unrecognizedFormat",
    };
    if (rule?.kind === "calendar" && zoneOffsetMs(rule.zone, this.clock.wall()) === null) {
      view = { kind: "unavailable", format: row.format, reason: "unresolvedZone" };
      rule = null;
    }
    const body: Record<string, unknown> = JSON.parse(row.data);
    const task = v.parse(ScheduledTaskSchema, {
      ...body,
      rule: view,
      changed: row.changed,
      ...(rule ? {} : { nextDueAt: null }),
    });
    return { task, rule };
  }
  private row(id: string) {
    return this.db
      .query<Row, [string]>("SELECT id,format,rule,changed,data FROM scheduled_tasks WHERE id=?")
      .get(id);
  }
  read(id: string): Stored | null {
    const row = this.row(id);
    return row ? this.decode(row) : null;
  }
  /** Saves the body and its due row together. An uninterpreted rule column is left as it was. */
  private save(task: ScheduledTask, write: { rule?: StoredRule; fresh?: boolean } = {}) {
    const changed = this.stamp();
    const { rule: view, changed: _old, ...body } = task;
    const data = JSON.stringify(body);
    const rule = write.rule ? JSON.stringify(write.rule) : null;
    if (write.fresh)
      this.db.run("INSERT INTO scheduled_tasks VALUES(?,?,?,?,?,?,?)", [
        task.id,
        task.projectId,
        task.state,
        SCHEDULE_RULE_FORMAT,
        rule,
        changed,
        data,
      ]);
    else if (rule)
      this.db.run(
        "UPDATE scheduled_tasks SET state=?,format=?,rule=?,changed=?,data=? WHERE id=?",
        [task.state, SCHEDULE_RULE_FORMAT, rule, changed, data, task.id],
      );
    else
      this.db.run("UPDATE scheduled_tasks SET state=?,changed=?,data=? WHERE id=?", [
        task.state,
        changed,
        data,
        task.id,
      ]);
    this.db.run("DELETE FROM scheduled_due WHERE task=?", [task.id]);
    if (
      view.kind !== "unavailable" &&
      task.enabled &&
      task.state === "active" &&
      task.nextDueAt !== null
    )
      this.db.run("INSERT INTO scheduled_due VALUES(?,?,?)", [
        task.id,
        task.scheduleRevision,
        task.nextDueAt,
      ]);
    return { ...task, changed };
  }
  private keyText(key: ScheduleTriggerKey) {
    return key.kind === "scheduled"
      ? `scheduled:${this.store.writer.environmentId}:${key.scheduleRevision}:${key.dueAt}`
      : `manual:${key.commandId}`;
  }
  readTrigger(taskId: string, key: ScheduleTriggerKey): ScheduledTrigger | null {
    const row = this.db
      .query<{ data: string; changed: string }, [string, string]>(
        "SELECT data,changed FROM scheduled_triggers WHERE task=? AND key=?",
      )
      .get(taskId, this.keyText(key));
    return row
      ? v.parse(ScheduledTriggerSchema, { ...JSON.parse(row.data), changed: row.changed })
      : null;
  }
  private saveTrigger(trigger: Omit<ScheduledTrigger, "changed">, fresh: boolean) {
    const changed = this.stamp();
    const open = Number(trigger.dispatch.kind === "queued" && !settled(trigger.round));
    const round = trigger.dispatch.kind === "queued" ? trigger.dispatch.roundId : null;
    const key = this.keyText(trigger.key);
    const data = JSON.stringify(trigger);
    if (fresh)
      this.db.run("INSERT INTO scheduled_triggers VALUES(?,?,?,?,?,?)", [
        trigger.taskId,
        key,
        round,
        open,
        changed,
        data,
      ]);
    else
      this.db.run("UPDATE scheduled_triggers SET open=?,changed=?,data=? WHERE task=? AND key=?", [
        open,
        changed,
        data,
        trigger.taskId,
        key,
      ]);
    this.open = this.countOpen();
    return v.parse(ScheduledTriggerSchema, { ...trigger, changed });
  }

  /** Rows a reader may see, from one committed view. `after` selects only later changes. */
  page(
    filter: {
      projectId: ProjectId | null;
      inactive?: boolean | undefined;
      after?: SyncPosition | undefined;
    },
    visible: (task: ScheduledTask) => boolean,
  ) {
    return this.db.transaction(() => {
      const position = this.position();
      const { after } = filter;
      const tasks: ScheduledTask[] = [];
      const triggers: ScheduledTrigger[] = [];
      const seen = new Map<string, ScheduledTask | null>();
      /** The task when this reader may see it. A damaged row stays in the table and out of every page. */
      const admit = (id: string) => {
        let task = seen.get(id);
        if (task !== undefined) return task;
        try {
          task = this.read(id)?.task ?? null;
        } catch {
          task = null;
        }
        if (
          task &&
          !((filter.projectId === null || task.projectId === filter.projectId) && visible(task))
        )
          task = null;
        seen.set(id, task);
        return task;
      };
      if (after === undefined) {
        // A first page shows the listed tasks and each one's latest trigger.
        const rows = this.db
          .query<{ id: string }, []>(
            `SELECT id FROM scheduled_tasks ${filter.inactive ? "" : "WHERE state='active'"} ORDER BY rowid`,
          )
          .all();
        for (const { id } of rows) {
          const task = admit(id);
          if (!task) continue;
          tasks.push(task);
          const latest = task.lastTrigger && this.readTrigger(id, task.lastTrigger);
          if (latest) triggers.push(latest);
        }
        return { position, tasks, triggers };
      }
      // A later page carries every row changed after the reader's position, deleted tasks included.
      for (const { id } of this.db
        .query<{ id: string }, [string]>(
          "SELECT id FROM scheduled_tasks WHERE CAST(changed AS INTEGER)>CAST(? AS INTEGER) ORDER BY CAST(changed AS INTEGER)",
        )
        .all(after)) {
        const task = admit(id);
        if (task) tasks.push(task);
      }
      for (const row of this.db
        .query<{ task: string; data: string; changed: string }, [string]>(
          "SELECT task,data,changed FROM scheduled_triggers WHERE CAST(changed AS INTEGER)>CAST(? AS INTEGER) ORDER BY CAST(changed AS INTEGER)",
        )
        .all(after))
        if (admit(row.task))
          triggers.push(
            v.parse(ScheduledTriggerSchema, { ...JSON.parse(row.data), changed: row.changed }),
          );
      return { position, tasks, triggers };
    })();
  }

  /**
   * Records a command about a saved task. The right is checked on the task's real target, which
   * moves when the first dispatch binds a thread. The receipt is keyed on the project, which never
   * moves, so the same command repeated after that still returns its first receipt.
   */
  private command(
    context: FirstSendContext,
    operation: Parameters<typeof recordCommand>[1],
    payload: unknown,
    task: ScheduledTask,
    apply: () => ReturnType<Parameters<typeof recordCommand>[4]>,
  ): CommandReceipt {
    const { actor, commandId } = context;
    const target = scheduleTarget(task);
    if (!actor.allows(operation.permission, target))
      return {
        kind: "rejected",
        commandId,
        failure: { kind: "missingPermission", permission: operation.permission, target },
      };
    return recordCommand(
      { ...context, actor: { ...actor, allows: () => true } },
      operation,
      payload,
      { kind: "project", projectId: task.projectId },
      apply,
    );
  }
  private refuse(commandId: CommandId, failure: ScheduleFailure | { kind: "notFound" }) {
    return { kind: "rejected", commandId, failure } satisfies CommandReceipt;
  }
  private taskResult(task: ScheduledTask) {
    return { kind: "scheduledTask", task, position: this.position() } as const;
  }
  private bound(projectId: ProjectId, threadId: ThreadId | null) {
    if (threadId === null) return true;
    const thread = readThread(this.db, threadId);
    return !!thread && thread.projectId === projectId;
  }
  private resolved(task: Pick<ScheduledTask, "projectId" | "target" | "selection" | "creator">) {
    const { target, selection } = task;
    if (!this.driver) return null;
    if (target.kind === "continueThread" && target.threadId)
      return selection.workspace === "isolated"
        ? null
        : this.driver.forThread(target.threadId, selection);
    return this.driver.choose(task.projectId, selection, task.creator)?.resolved ?? null;
  }

  create(context: FirstSendContext, payload: Create): CommandReceipt {
    const { actor, commandId } = context;
    let created = false;
    const receipt = recordCommand(
      context,
      REQUEST_METHODS.createSchedule,
      payload,
      scheduleTarget(payload),
      () => {
        const project = readProject(this.db, payload.projectId);
        if (!project || project.environmentId !== this.store.writer.environmentId)
          return this.refuse(commandId, { kind: "notFound" });
        const refused = (reason: Extract<ScheduleFailure, { kind: "scheduleRefused" }>["reason"]) =>
          this.refuse(commandId, { kind: "scheduleRefused", reason });
        const { target } = payload;
        if (target.kind === "continueThread" && !this.bound(payload.projectId, target.threadId))
          return refused("targetUnavailable");
        const now = this.clock.wall();
        const rule = resolveRule(payload.rule, now, this.clock.zone());
        if (rule.kind === "refused") return refused(rule.reason);
        const selection = selectionOf(payload.selection);
        const draft = { projectId: payload.projectId, target, selection, creator: actor.id };
        const resolved = this.resolved(draft);
        if (
          !resolved ||
          (selection.workspace === "isolated" &&
            !actor.allows("workspace.change", { kind: "project", projectId: payload.projectId }))
        )
          return refused("selectionUnavailable");
        const task = this.save(
          v.parse(ScheduledTaskSchema, {
            ...draft,
            id: crypto.randomUUID(),
            title: payload.title,
            prompt: payload.prompt,
            enabled: payload.enabled,
            rule: rule.rule,
            resolved,
            version: "1",
            scheduleRevision: "1",
            nextDueAt: payload.enabled ? firstDue(rule.rule, now) : null,
            dispatchCount: 0,
            lastTrigger: null,
            lastResult: null,
            state: "active",
            createdAt: now,
            changed: "0",
          }),
          { rule: rule.rule, fresh: true },
        );
        created = true;
        return this.taskResult(task);
      },
    );
    if (created) this.published();
    return receipt;
  }

  /** Reads the task for a management command, or answers without a receipt when it cannot apply. */
  private manage<P extends { taskId: ScheduledTaskId }>(
    context: FirstSendContext,
    operation: (typeof REQUEST_METHODS)[
      | "editSchedule"
      | "pauseSchedule"
      | "resumeSchedule"
      | "deleteSchedule"],
    payload: P & { expectedVersion: ObjectVersion },
    change: (stored: Stored, now: number) => Stored | ScheduleFailure,
  ): CommandReceipt {
    const { commandId } = context;
    const current = this.read(payload.taskId);
    if (!current) return this.refuse(commandId, { kind: "notFound" });
    let saved = false;
    const receipt = this.command(context, operation, payload, current.task, () => {
      const stored = this.read(payload.taskId);
      if (!stored || stored.task.state === "deleted")
        return this.refuse(commandId, { kind: "notFound" });
      if (stored.task.version !== payload.expectedVersion)
        return this.refuse(commandId, {
          kind: "scheduleConflict",
          taskId: stored.task.id,
          current: stored.task,
        });
      const changed = change(stored, this.clock.wall());
      if ("kind" in changed) return this.refuse(commandId, changed);
      if (Bun.deepEquals(changed.task, stored.task)) return this.taskResult(stored.task);
      saved = true;
      return this.taskResult(
        this.save(
          { ...changed.task, version: next(stored.task.version) },
          changed.rule && !Bun.deepEquals(changed.rule, stored.rule) ? { rule: changed.rule } : {},
        ),
      );
    });
    if (saved) this.published();
    return receipt;
  }
  /** Applies a new rule or target. Either one starts a new schedule revision and a new slot. */
  private reschedule(
    stored: Stored,
    now: number,
    input: Pick<Edit, "rule" | "target">,
    actor: LocalActor,
  ): Stored | ScheduleFailure {
    let { task, rule } = stored;
    let moved = false;
    if (input.rule) {
      const resolved = resolveRule(input.rule, now, this.clock.zone());
      if (resolved.kind === "refused") return { kind: "scheduleRefused", reason: resolved.reason };
      if (!rule || canonicalJson(resolved.rule) !== canonicalJson(rule)) {
        rule = resolved.rule;
        task = { ...task, rule };
        moved = true;
      }
    }
    if (input.target && canonicalJson(input.target) !== canonicalJson(task.target)) {
      const { target } = input;
      if (
        (target.kind === "continueThread" && !this.bound(task.projectId, target.threadId)) ||
        !actor.allows("thread.send", scheduleTarget({ ...task, target }))
      )
        return { kind: "scheduleRefused", reason: "targetUnavailable" };
      task = { ...task, target };
      moved = true;
    }
    if (!moved) return { task, rule };
    return {
      rule,
      task: {
        ...task,
        scheduleRevision: next(task.scheduleRevision),
        nextDueAt: rule && task.enabled ? firstDue(rule, now) : null,
        // A new rule or target puts a finished one-time task back on the active list.
        state: task.state === "retired" ? "active" : task.state,
      },
    };
  }
  edit(context: FirstSendContext, payload: Edit) {
    return this.manage(context, REQUEST_METHODS.editSchedule, payload, (stored, now) => {
      const moved = this.reschedule(stored, now, payload, context.actor);
      if ("kind" in moved) return moved;
      const task = {
        ...moved.task,
        title: payload.title ?? moved.task.title,
        prompt: payload.prompt ?? moved.task.prompt,
        selection: selectionOf(payload.selection, moved.task.selection),
      };
      // A title or rule edit keeps the saved choice even while its executor is unavailable.
      if (payload.selection === undefined && Bun.deepEquals(task.target, stored.task.target))
        return { rule: moved.rule, task };
      const resolved = this.resolved(task);
      if (!resolved) return { kind: "scheduleRefused", reason: "selectionUnavailable" };
      return { rule: moved.rule, task: { ...task, resolved } };
    });
  }
  pause(context: FirstSendContext, payload: Versioned) {
    return this.manage(context, REQUEST_METHODS.pauseSchedule, payload, ({ task, rule }) => ({
      rule,
      task: { ...task, enabled: false, nextDueAt: null },
    }));
  }
  resume(context: FirstSendContext, payload: Resume) {
    return this.manage(context, REQUEST_METHODS.resumeSchedule, payload, (stored, now) => {
      const moved = this.reschedule(stored, now, payload, context.actor);
      if ("kind" in moved) return moved;
      const { task, rule } = moved;
      if (!rule) return { kind: "scheduleRefused", reason: "ruleUnavailable" };
      const due = firstDue(rule, now);
      // A one-time task resumes only towards an instant that is still ahead.
      if (due === null) return { kind: "scheduleRefused", reason: "instantNotFuture" };
      return { rule, task: { ...task, enabled: true, nextDueAt: due } };
    });
  }
  remove(context: FirstSendContext, payload: Versioned) {
    return this.manage(context, REQUEST_METHODS.deleteSchedule, payload, ({ task, rule }) => ({
      rule,
      task: { ...task, state: "deleted", nextDueAt: null },
    }));
  }

  /** Files one input for the task and records its first receipt under a dispatch command of its own. */
  private file(
    task: ScheduledTask,
    actor: LocalActor,
    source: "timer" | "manual",
  ): {
    dispatch: ScheduleDispatch;
    resolved: ScheduleSelection | null;
    commandId: CommandId;
    worktreeId?: string;
  } {
    const commandId = v.parse(CommandIdSchema, crypto.randomUUID());
    const content = { text: task.prompt, references: [], attachments: [] };
    const failed = (reason: string) => ({
      dispatch: { kind: "failed", commandId, reason } satisfies ScheduleDispatch,
      resolved: task.resolved,
      commandId,
    });
    const { target } = task;
    let receipt: CommandReceipt;
    let resolved: ScheduleSelection;
    let worktreeId: string | undefined;
    const threadId = target.kind === "continueThread" ? target.threadId : null;
    if (threadId) {
      if (!this.driver) return failed("unsupported");
      resolved = this.driver.forThread(threadId, task.selection);
      // A timer has no connection. The input transaction reads only these three fields.
      const command: Pick<SendInput, "method" | "commandId" | "payload"> = {
        method: "input.send",
        commandId,
        payload: { threadId, content },
      };
      receipt = applyInputCommand({
        actor,
        transaction: this.store,
        command: command as SendInput,
      });
    } else {
      const chosen = this.driver?.choose(task.projectId, task.selection, task.creator);
      if (!chosen) return failed("selectionUnavailable");
      resolved = chosen.resolved;
      const isolated = task.selection.workspace === "isolated";
      if (isolated) worktreeId = crypto.randomUUID();
      receipt = acceptFirstInput({
        verifiedActor: actor,
        commandId,
        transaction: this.store,
        threadStart: {
          projectId: task.projectId,
          worktreeId: worktreeId ? v.parse(WorktreeIdSchema, worktreeId) : null,
          ...(resolved.instanceId ? { instanceId: resolved.instanceId } : {}),
          ...(resolved.model ? { model: resolved.model } : {}),
          ...(resolved.mode ? { requestedMode: resolved.mode } : {}),
          content,
        },
        selected: chosen.selected,
      });
    }
    if (receipt.kind !== "accepted")
      return failed(receipt.kind === "rejected" ? receipt.failure.kind : "internalError");
    const result = receipt.result;
    if (result.kind !== "threadStarted" && result.kind !== "inputScheduled")
      return failed("invalidState");
    const created = result.kind === "threadStarted" ? result.threadId : null;
    const thread = created ?? threadId;
    if (!thread) return failed("invalidState");
    if (created) {
      // A started thread is named after its first input. A scheduled one carries the task title.
      const row = readThread(this.db, created);
      if (!row) throw Error("Scheduled thread is missing");
      const titled = v.parse(ThreadSchema, { ...row, title: task.title });
      this.db.run("UPDATE threads SET data=? WHERE id=?", [JSON.stringify(titled), created]);
      this.store.sync.record([{ objectType: "thread", value: titled }]);
    }
    if (source === "timer")
      this.db.run("UPDATE rounds SET source='automation' WHERE id=?", [result.roundId]);
    return {
      dispatch: {
        kind: "queued",
        commandId,
        threadId: thread,
        messageId: result.messageId,
        roundId: result.roundId,
        attemptId: result.attemptId,
        deliveryId: result.deliveryId,
        createdThread: created !== null,
      } satisfies ScheduleDispatch,
      resolved,
      commandId,
      ...(worktreeId ? { worktreeId } : {}),
    };
  }
  /** The first dispatch of an unbound continuation binds the thread it created. This edits the definition. */
  private bind(task: ScheduledTask, dispatch: ScheduleDispatch): Partial<ScheduledTask> {
    return dispatch.kind === "queued" &&
      dispatch.createdThread &&
      task.target.kind === "continueThread"
      ? {
          target: { kind: "continueThread", threadId: dispatch.threadId },
          version: next(task.version),
        }
      : {};
  }
  /** The task's own input in this thread that no executor has started yet. */
  private waiting(taskId: string, threadId: ThreadId) {
    for (const row of this.db
      .query<{ data: string }, [string]>(
        "SELECT data FROM scheduled_triggers WHERE task=? AND open=1 ORDER BY rowid",
      )
      .all(taskId)) {
      const { dispatch } = v.parse(
        v.omit(ScheduledTriggerSchema, ["changed"]),
        JSON.parse(row.data),
      );
      if (dispatch.kind !== "queued" || dispatch.threadId !== threadId) continue;
      const round = observeRound(this.store, dispatch.roundId);
      if (round?.state === "queued" || round?.state === "unknown") return dispatch;
    }
    return null;
  }

  /** One transaction decides a due slot: skip it, or record its trigger with the queue row and the next time. */
  dispatchDue(input: {
    taskId: ScheduledTaskId;
    expectedRevision: ObjectVersion;
    dueAt: number;
    wallNow: number;
    authorization: ScheduleAuthorization;
  }): DueOutcome {
    const { taskId, expectedRevision, dueAt, wallNow, authorization } = input;
    const slot = { taskId, scheduleRevision: expectedRevision, dueAt };
    const skipped = (reason: Extract<DueOutcome, { kind: "skipped" }>["reason"]) =>
      ({ kind: "skipped", reason }) as const;
    const outcome = this.db
      .transaction((): DueOutcome => {
        const stored = this.read(taskId);
        if (!stored) return skipped("missing");
        const { task, rule } = stored;
        if (task.state !== "active") return skipped("deleted");
        if (!task.enabled) return skipped("paused");
        if (task.scheduleRevision !== expectedRevision) return skipped("revisionChanged");
        if (!rule) return skipped("ruleUnavailable");
        if (task.nextDueAt !== dueAt || wallNow < dueAt) return skipped("notDue");
        const key = { kind: "scheduled", scheduleRevision: expectedRevision, dueAt } as const;
        const nextDueAt = dueAfter(rule, Math.max(wallNow, dueAt));
        if (this.readTrigger(taskId, key)) {
          // The slot was consumed before, for example ahead of a wall clock that then went back.
          this.save({ ...task, nextDueAt });
          return skipped("consumed");
        }
        const record = (
          dispatch: ScheduleDispatch,
          changes: Partial<ScheduledTask> = {},
          selection: ScheduleSelection | null = null,
        ) => {
          const round =
            dispatch.kind === "queued" ? observeRound(this.store, dispatch.roundId) : null;
          const trigger = this.saveTrigger(
            {
              taskId,
              key,
              source: "timer",
              creator: task.creator,
              actor: null,
              dueAt,
              recordedAt: wallNow,
              dispatch,
              selection,
              round,
            },
            true,
          );
          const saved = this.save({ ...task, nextDueAt, ...changes });
          return { trigger, task: saved };
        };
        const late = lateness(rule, dueAt, wallNow);
        if (late.kind === "missed")
          return { kind: "recorded", ...record({ kind: "missed", lateByMs: late.lateByMs }) };
        const allowed =
          authorization(task.creator, "thread.send", scheduleTarget(task)) &&
          (task.selection.workspace !== "isolated" ||
            authorization(task.creator, "workspace.change", {
              kind: "project",
              projectId: task.projectId,
            }));
        if (!allowed) return { kind: "recorded", ...record({ kind: "unauthorized" }) };
        const threadId = task.target.kind === "continueThread" ? task.target.threadId : null;
        const pending = threadId && rule.kind !== "once" ? this.waiting(taskId, threadId) : null;
        if (pending)
          return {
            kind: "recorded",
            ...record({
              kind: "coalesced",
              threadId: pending.threadId,
              messageId: pending.messageId,
              roundId: pending.roundId,
            }),
          };
        const filed = this.file(
          task,
          {
            id: task.creator,
            environmentId: this.store.writer.environmentId,
            allows: (permission, target) => authorization(task.creator, permission, target),
          },
          "timer",
        );
        const { dispatch } = filed;
        const recorded = record(
          dispatch,
          {
            dispatchCount: task.dispatchCount + 1,
            lastTrigger: key,
            lastResult: dispatch.kind === "queued" ? "queued" : "failed",
            resolved: filed.resolved,
            ...this.bind(task, dispatch),
          },
          filed.resolved,
        );
        this.hooks.beforeCommit?.(slot);
        return {
          kind: "recorded",
          ...recorded,
          ...(filed.worktreeId ? { worktreeId: filed.worktreeId } : {}),
        };
      })
      .immediate();
    if (outcome.kind === "recorded" && outcome.trigger.dispatch.kind === "queued")
      this.hooks.afterCommit?.(slot, outcome.trigger);
    if (outcome.kind === "recorded" || outcome.reason === "consumed") this.published();
    if (outcome.kind === "recorded" && outcome.trigger.dispatch.kind === "queued")
      this.dispatched?.(outcome, outcome.trigger.dispatch.commandId);
    return outcome;
  }

  /** A person's explicit run. It works while paused and never consumes or moves the scheduled slot. */
  runNow(input: {
    actor: LocalActor;
    taskId: ScheduledTaskId;
    commandId: CommandId;
    now: number;
    /** Set by the caller that already holds this task's dispatch claim. */
    claimed?: boolean;
  }): CommandReceipt {
    const { actor, taskId, commandId, now } = input;
    const current = this.read(taskId);
    if (!current || current.task.state === "deleted")
      return this.refuse(commandId, { kind: "notFound" });
    // A busy task answers without a receipt, unless this command already has one.
    if (!input.claimed && this.claims.has(taskId) && !readReceipt(this.db, actor.id, commandId))
      return this.refuse(commandId, { kind: "scheduleBusy", taskId });
    let filed: Extract<DueOutcome, { kind: "recorded" }> | undefined;
    const receipt = this.command(
      { actor, commandId, transaction: this.store },
      REQUEST_METHODS.runScheduleNow,
      { taskId },
      current.task,
      () => {
        const stored = this.read(taskId);
        if (!stored || stored.task.state === "deleted")
          return this.refuse(commandId, { kind: "notFound" });
        const { task } = stored;
        const key = { kind: "manual", commandId } as const;
        const result = this.file(task, actor, "manual");
        const { dispatch } = result;
        const trigger = this.saveTrigger(
          {
            taskId,
            key,
            source: "manual",
            creator: task.creator,
            actor: actor.id,
            dueAt: now,
            recordedAt: now,
            dispatch,
            selection: result.resolved,
            round: dispatch.kind === "queued" ? observeRound(this.store, dispatch.roundId) : null,
          },
          true,
        );
        const saved = this.save({
          ...task,
          dispatchCount: task.dispatchCount + 1,
          lastTrigger: key,
          lastResult: dispatch.kind === "queued" ? "queued" : "failed",
          resolved: result.resolved,
          ...this.bind(task, dispatch),
        });
        filed = {
          kind: "recorded",
          trigger,
          task: saved,
          ...(result.worktreeId ? { worktreeId: result.worktreeId } : {}),
        };
        return { kind: "scheduledTrigger", trigger, task: saved, position: this.position() };
      },
    );
    if (filed) {
      this.published();
      if (filed.trigger.dispatch.kind === "queued")
        this.dispatched?.(filed, filed.trigger.dispatch.commandId);
    }
    return receipt;
  }

  /** Copies each open trigger's round outcome from the queue. A late result reaches only its own trigger. */
  follow(wallNow = this.clock.wall()) {
    // A wake can arrive after the store closed. With nothing open it never touches the database.
    if (this.following || this.stopped || !this.open) return;
    if (this.db.inTransaction) {
      queueMicrotask(() => this.follow());
      return;
    }

    this.following = true;
    let changed = false;
    try {
      const rows = this.db
        .query<{ data: string }, []>("SELECT data FROM scheduled_triggers WHERE open=1")
        .all();
      for (const row of rows) {
        const trigger = v.parse(v.omit(ScheduledTriggerSchema, ["changed"]), JSON.parse(row.data));
        if (trigger.dispatch.kind !== "queued") continue;
        let stored: Stored | null;
        let round: ScheduledRound | null;
        try {
          stored = this.read(trigger.taskId);
          round = observeRound(this.store, trigger.dispatch.roundId);
        } catch {
          // A damaged task or round keeps its rows. Its trigger is no longer followed.
          this.db.run("UPDATE scheduled_triggers SET open=0 WHERE task=? AND key=?", [
            trigger.taskId,
            this.keyText(trigger.key),
          ]);
          this.open = this.countOpen();
          continue;
        }
        const scheduledOnce = trigger.key.kind === "scheduled" && stored?.task.rule.kind === "once";
        if (
          round &&
          !settled(round) &&
          scheduledOnce &&
          wallNow - trigger.recordedAt > SCHEDULE_LIMITS.observeRoundMs
        )
          round = { ...round, state: "unconfirmed" };
        if (Bun.deepEquals(round, trigger.round)) continue;
        this.db
          .transaction(() => {
            this.saveTrigger({ ...trigger, round }, false);
            if (!stored || !round) return;
            const { task } = stored;
            const current =
              sameKey(task.lastTrigger, trigger.key) &&
              (trigger.key.kind === "manual" ||
                trigger.key.scheduleRevision === task.scheduleRevision);
            if (!current) return;
            // Only the scheduled round of the current one-time rule retires its task.
            const retire =
              round.state === "succeeded" &&
              scheduledOnce &&
              task.state === "active" &&
              task.nextDueAt === null;
            if (task.lastResult !== round.state || retire)
              this.save({
                ...task,
                lastResult: round.state,
                ...(retire ? { state: "retired", version: next(task.version) } : {}),
              });
          })
          .immediate();
        changed = true;
      }
    } finally {
      this.following = false;
    }
    if (changed) this.published();
  }

  /** Probes outside the write transaction. A failed probe leaves the choice to refuse inside it. */
  private async probe(taskId: string) {
    try {
      const task = this.read(taskId)?.task;
      if (task) await this.driver?.prepare(task.projectId, task.selection, task.creator);
    } catch {
      // The dispatch transaction records the unavailable selection as a failed attempt.
    }
  }
  /** Claims one due row, probes its executor outside the transaction and decides the slot. */
  private async due(row: Slot): Promise<DueOutcome> {
    if (this.claims.has(row.taskId)) return { kind: "skipped", reason: "busy" };
    this.claims.add(row.taskId);
    try {
      await this.probe(row.taskId);
      return this.dispatchDue({
        taskId: row.taskId,
        expectedRevision: row.scheduleRevision,
        dueAt: row.dueAt,
        wallNow: this.clock.wall(),
        authorization: this.authorize,
      });
    } finally {
      this.claims.delete(row.taskId);
    }
  }
  /** A person's run: holds the task's single dispatch claim while its executor is probed. */
  async run(input: { actor: LocalActor; taskId: ScheduledTaskId; commandId: CommandId }) {
    const { taskId } = input;
    const now = () => this.clock.wall();
    // A busy task answers without a receipt, or with the first receipt of a repeated command.
    if (this.claims.has(taskId)) return this.runNow({ ...input, now: now() });
    this.claims.add(taskId);
    try {
      await this.probe(taskId);
      return this.runNow({ ...input, now: now(), claimed: true });
    } finally {
      this.claims.delete(taskId);
    }
  }
  private stopTimer: (() => void) | null = null;
  private stopped = false;
  private readonly passes = new Set<Promise<void>>();
  /** One timer tick or the check after recovery. A failed pass is reported and the next tick runs. */
  tick() {
    if (this.stopped) return Promise.resolve();
    const pass = this.scan().then(
      (report) => {
        if (report.kind === "finished") this.hooks.scanned?.(report);
      },
      (error) => console.error("Scheduled task scan failed", error),
    );
    this.passes.add(pass);
    void pass.finally(() => this.passes.delete(pass));
    return pass;
  }
  /** Starts the periodic check. The writer calls it once it is ready. */
  start() {
    if (this.stopped || this.stopTimer) return;
    this.stopTimer = this.clock.every(SCHEDULE_LIMITS.scanIntervalMs, () => void this.tick());
  }
  /** Stops the timer. The returned passes are still deciding slots they already claimed. */
  stop() {
    this.stopped = true;
    this.stopTimer?.();
    this.stopTimer = null;
    return [...this.passes];
  }
  /** One pass over the due index in UTC time then task order. A tick that finds a pass running is skipped. */
  async scan(): Promise<ScanReport> {
    if (this.scanning) return { kind: "skipped" };
    this.scanning = true;
    try {
      const at = this.clock.wall(),
        readAt = this.clock.monotonic();
      this.follow(at);
      const hint = this.hint;
      if (
        hint &&
        readAt - hint.readAt <= SCHEDULE_LIMITS.dueHintMs &&
        (hint.due === null || hint.due > at)
      )
        return { kind: "finished", at, results: [] };
      const due = this.db
        .query<{ task: string; revision: string; due: number }, [number]>(
          "SELECT task,revision,due FROM scheduled_due WHERE due<=? ORDER BY due,task",
        )
        .all(at);
      const results: Extract<ScanReport, { kind: "finished" }>["results"] = [];
      for (const row of due) {
        let outcome: string;
        try {
          const decided = await this.due({
            taskId: v.parse(ScheduledTaskIdSchema, row.task),
            scheduleRevision: v.parse(ObjectVersionSchema, row.revision),
            dueAt: row.due,
          });
          outcome = decided.kind === "skipped" ? decided.reason : decided.trigger.dispatch.kind;
        } catch (error) {
          // One unreadable task keeps its row and its reason. The others still run.
          outcome = "error: " + (error instanceof Error ? error.message : String(error));
        }
        results.push({ taskId: row.task, dueAt: row.due, outcome });
      }
      const earliest = this.db
        .query<{ due: number | null }, []>("SELECT MIN(due) due FROM scheduled_due")
        .get();
      this.hint = { due: earliest?.due ?? null, readAt };
      return { kind: "finished", at, results };
    } finally {
      this.scanning = false;
    }
  }
}

/** Decides one due slot through the writer that owns this store. */
export function dispatchDue(input: {
  taskId: ScheduledTaskId;
  expectedRevision: ObjectVersion;
  dueAt: number;
  wallNow: number;
  authorization: ScheduleAuthorization;
  store: FirstSendStore;
}) {
  const { store, ...slot } = input;
  return store.services.scheduledTasks.dispatchDue(slot);
}
/** Runs a task once for a person, keyed by the task and the person's command. */
export function runNow(input: {
  actor: LocalActor;
  taskId: ScheduledTaskId;
  commandId: CommandId;
  now: number;
  store: FirstSendStore;
}) {
  const { store, ...run } = input;
  return store.services.scheduledTasks.runNow(run);
}
