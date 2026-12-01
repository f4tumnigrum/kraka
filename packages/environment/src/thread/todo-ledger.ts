import { isTerminalRoundPhase } from "@kraka/protocol";
import * as v from "valibot";
import {
  TodoRequestSchema,
  AdapterFamilySchema,
  NativeItemIdSchema,
  TodoDecisionSchema,
  PermissionItemSchema,
  ExecutorInstanceIdSchema,
  AttemptIdSchema,
  TodoReplyRecordSchema,
  type TodoRequest,
  type TodoRequestId,
  type TodoReplyContent,
  type TodoAnswer,
  type Message,
  type Round,
  type TodoState,
  type DeliveryId,
  type SecretTarget,
  type AdapterFamily,
} from "@kraka/protocol";
import { readRound, readMessage, readThread, type EnvironmentStore } from "../store/store";
import { frozenInput, nextVersion } from "./input-store";
import { transitionTodo, type TodoEvent, type AnswerEvent } from "./todo";
import type { ApprovalAuthority } from "../executor/adapter-events";
import { threadDirectory } from "../worktree/thread-directory";

export type LiveTodo = {
  instanceId: SecretTarget["instanceId"];
  family: AdapterFamily;
  epoch: number;
  attemptId: SecretTarget["attemptId"];
  approval?: ApprovalAuthority;
  available?: () => boolean;
  nativeNode?: import("@kraka/protocol").NativeItemId;
  /**
   * Identity of an external service that keeps running, with this request, across a restart of
   * the environment. Absent for every executor whose requests end with the environment's process.
   */
  service?: string;
  send: (answer: TodoAnswer, content: TodoReplyContent | null) => Promise<DeliveryId>;
};
/** What a rebind was checked against. It is kept beside the request it moved. */
export type RebindEvidence = { requestId: string; service: string };
const binding = v.object({
  family: v.optional(AdapterFamilySchema),
  epoch: v.optional(v.number()),
  nativeNode: v.optional(NativeItemIdSchema),
  instanceId: ExecutorInstanceIdSchema,
  attemptId: AttemptIdSchema,
  service: v.optional(v.string()),
  /** One registered move of this request to the epoch of a session resumed on the same service. */
  rebound: v.optional(
    v.object({
      from: v.number(),
      to: v.number(),
      requestId: v.string(),
      service: v.string(),
      at: v.number(),
    }),
  ),
  approval: v.optional(
    v.object({ permission: PermissionItemSchema, choices: v.array(TodoDecisionSchema.options[0]) }),
  ),
});
type Row = { data: string; binding: string };
export const todoTables = `CREATE TABLE IF NOT EXISTS todo_requests(id TEXT PRIMARY KEY, data TEXT NOT NULL, binding TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS todo_question_nodes(request TEXT PRIMARY KEY,node TEXT NOT NULL,questions TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS todo_replies(message TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS private_todo_receipts(command TEXT PRIMARY KEY, metadata TEXT NOT NULL, choice TEXT NOT NULL);`;

export class TodoLedger {
  private live = new Map<TodoRequestId, LiveTodo>();
  /** Open requests kept at startup until the recovery of their round rebinds or expires them. */
  private readonly waiting = new Set<TodoRequestId>();
  constructor(private store: EnvironmentStore) {}
  recover() {
    const db = this.store.db;
    db.transaction(() => {
      for (const row of db
        .query<Row, []>(
          "SELECT data,binding FROM todo_requests WHERE json_extract(data,'$.state.route.kind')='live' AND (json_extract(data,'$.state.kind')='open' OR json_extract(data,'$.state.arrival.kind') IN ('recorded','armed','handed'))",
        )
        .all()) {
        const todo = v.parse(TodoRequestSchema, JSON.parse(row.data));
        if (this.mayOutlive(todo, v.parse(binding, JSON.parse(row.binding))))
          this.waiting.add(todo.id);
        else this.lost(todo);
      }
    })();
  }
  /**
   * Only an unanswered request that its executor recorded on a running external service, in a
   * round that had started its native root, waits for that round's recovery. Every other live
   * request ends with the process that held its callback.
   */
  private mayOutlive(todo: TodoRequest, saved: v.InferOutput<typeof binding>) {
    if (todo.state.kind !== "open" || !saved.service) return false;
    const phase = readRound(this.store.db, todo.roundId)?.attempt.phase;
    return (
      phase?.kind === "working" || (phase?.kind === "unobserved" && phase.seen.kind === "root")
    );
  }
  /** The waiting requests of one round, with what each was bound to before the restart. */
  held(roundId: Round["id"]) {
    return [...this.waiting].flatMap((id) => {
      const row = this.get(id);
      return row && row.todo.roundId === roundId && row.todo.state.kind === "open" ? [row] : [];
    });
  }
  /** Expires waiting requests the way a lost session always has. Without IDs, all of one round. */
  expireHeld(roundId: Round["id"], only?: readonly TodoRequestId[]) {
    const expired = this.held(roundId).filter((row) => !only || only.includes(row.todo.id));
    if (!expired.length) return;
    this.store.db.transaction(() => {
      for (const { todo } of expired) {
        this.waiting.delete(todo.id);
        this.lost(todo);
      }
    })();
    this.store.sync.notify();
  }
  /**
   * Moves one waiting request to the epoch of the session resumed on the same running service.
   * The instance, family, attempt, native session, request ID and service identity must all be
   * the ones recorded before the restart. Only the epoch differs, and the move is recorded.
   */
  rebind(id: TodoRequestId, native: LiveTodo, evidence: RebindEvidence) {
    const moved = this.store.db.transaction(() => {
      const row = this.get(id);
      if (!row || !this.waiting.has(id)) return null;
      const { todo, binding: saved } = row;
      if (todo.state.kind !== "open" || todo.state.route.kind !== "live") return null;
      const round = readRound(this.store.db, todo.roundId);
      const frozen = round && frozenInput(this.store, round.attempt.deliveryId);
      if (
        !round ||
        !frozen ||
        round.attempt.attemptId !== native.attemptId ||
        isTerminalRoundPhase(round.attempt.phase) ||
        round.attempt.phase.kind === "closing" ||
        saved.attemptId !== native.attemptId ||
        saved.instanceId !== native.instanceId ||
        saved.family !== native.family ||
        frozen.target.instanceId !== native.instanceId ||
        frozen.target.family !== native.family ||
        frozen.target.nativeSessionId !== todo.state.route.sessionId ||
        todo.state.route.requestId !== evidence.requestId ||
        !saved.service ||
        saved.service !== evidence.service ||
        native.service !== evidence.service ||
        native.epoch <= frozen.target.epoch
      )
        return null;
      const next = v.parse(binding, {
        ...saved,
        epoch: native.epoch,
        rebound: {
          from: frozen.target.epoch,
          to: native.epoch,
          requestId: evidence.requestId,
          service: evidence.service,
          at: Date.now(),
        },
      });
      this.store.db.run("UPDATE todo_requests SET binding=? WHERE id=?", [
        JSON.stringify(next),
        id,
      ]);
      return todo;
    })();
    if (!moved || moved.state.kind !== "open" || moved.state.route.kind !== "live") return null;
    const route = moved.state.route;
    this.waiting.delete(id);
    this.live.set(id, native);
    return this.handle(id, native, route.sessionId);
  }
  /** True when a rebind of this attempt registered exactly this epoch over the frozen one. */
  private rebound(attemptId: LiveTodo["attemptId"], from: number, to: number) {
    return !!this.store.db
      .query(
        "SELECT 1 FROM todo_requests WHERE json_extract(binding,'$.attemptId')=? AND json_extract(binding,'$.rebound.from')=? AND json_extract(binding,'$.rebound.to')=?",
      )
      .get(attemptId, from, to);
  }
  private handle(id: TodoRequestId, native: LiveTodo, sessionId: string) {
    return {
      evidence: (event: AnswerEvent) => this.observe(id, { kind: "delivery", event }),
      /**
       * Drops the callback of a request recorded on a running external service and leaves the
       * request as it is. The next start decides whether it is rebound or expires.
       */
      detach: () => {
        if (!native.service || this.live.get(id) !== native) return false;
        this.live.delete(id);
        return true;
      },
      close: (resolved = false) => {
        if (this.live.get(id) !== native) return;
        this.live.delete(id);
        const current = this.get(id)?.todo;
        if (
          current &&
          current.state.kind !== "expired" &&
          current.state.route.kind === "live" &&
          current.state.route.sessionId === sessionId
        )
          this.store.db.transaction(() => this.lost(current, resolved))();
        this.store.sync.notify();
      },
    };
  }
  get(id: TodoRequestId) {
    const row = this.store.db
      .query<Row, [string]>("SELECT data,binding FROM todo_requests WHERE id=?")
      .get(id);
    return (
      row && {
        todo: v.parse(TodoRequestSchema, JSON.parse(row.data)),
        binding: v.parse(binding, JSON.parse(row.binding)),
      }
    );
  }
  reply(message: Message["id"]) {
    const row = this.store.db
      .query<{ data: string }, [string]>("SELECT data FROM todo_replies WHERE message=?")
      .get(message);
    return row && v.parse(TodoReplyRecordSchema, JSON.parse(row.data));
  }
  private bound(todo: TodoRequest, native: LiveTodo) {
    if (todo.state.kind === "expired" || todo.state.route.kind !== "live") return false;
    const round = readRound(this.store.db, todo.roundId);
    if (
      !round ||
      round.threadId !== todo.threadId ||
      round.attempt.attemptId !== native.attemptId ||
      round.attempt.phase.kind === "closing" ||
      isTerminalRoundPhase(round.attempt.phase)
    )
      return false;
    const frozen = frozenInput(this.store, round.attempt.deliveryId);
    return (
      frozen?.target.instanceId === native.instanceId &&
      frozen.target.family === native.family &&
      (frozen.target.epoch === native.epoch ||
        this.rebound(native.attemptId, frozen.target.epoch, native.epoch)) &&
      frozen.target.nativeSessionId === todo.state.route.sessionId
    );
  }
  isLive(todo: TodoRequest) {
    const native = this.live.get(todo.id);
    return !!native && (native.available?.() ?? true) && this.bound(todo, native);
  }
  open(todo: TodoRequest, native: LiveTodo, questions: Message[] = []) {
    const metadata = v.parse(binding, native);
    if (
      !this.bound(todo, native) ||
      !readThread(this.store.db, todo.threadId) ||
      todo.state.kind !== "open" ||
      todo.state.route.kind !== "live" ||
      todo.state.route.subject !== todo.body.kind
    )
      throw Error("Unbound todo request");
    const route = todo.state.route;
    this.store.db.transaction(() => {
      this.store.db.run("INSERT INTO todo_requests VALUES(?,?,?)", [
        todo.id,
        JSON.stringify(todo),
        JSON.stringify(metadata),
      ]);
      for (const question of questions)
        this.store.db.run("INSERT INTO messages VALUES(?,?)", [
          question.id,
          JSON.stringify(question),
        ]);
      if (questions.length && route.fallback.kind === "asMessage")
        this.store.db.run("INSERT INTO todo_question_nodes VALUES(?,?,?)", [
          todo.id,
          route.fallback.nodeId,
          JSON.stringify(questions.map((q) => q.id)),
        ]);
      this.store.sync.record([
        ...questions.map((value) => ({ objectType: "message" as const, value })),
        { objectType: "todoRequest", value: todo },
      ]);
    })();
    this.live.set(todo.id, native);
    this.store.sync.notify();
    return this.handle(todo.id, native, route.sessionId);
  }
  private lost(todo: TodoRequest, resolved = false) {
    if (todo.state.kind === "expired" || todo.state.route.kind !== "live") return;
    const route = todo.state.route;
    const fallback = route.fallback;
    const thread = readThread(this.store.db, todo.threadId);
    const node = this.store.db
      .query<{ node: string; questions: string }, [string]>(
        "SELECT node,questions FROM todo_question_nodes WHERE request=?",
      )
      .get(todo.id);
    const original = this.get(todo.id)?.binding.nativeNode;
    const eligible =
      !resolved &&
      thread &&
      (!original ||
        (threadDirectory(this.store, thread) &&
          node &&
          fallback.kind === "asMessage" &&
          node.node === original &&
          node.node === fallback.nodeId &&
          Bun.deepEquals(JSON.parse(node.questions), fallback.questions)));
    const questions =
      eligible && fallback.kind === "asMessage"
        ? fallback.questions.flatMap((id) => {
            const m = readMessage(this.store.db, id);
            return m?.threadId === todo.threadId && (!original || m.roundId === todo.roundId)
              ? [m]
              : [];
          })
        : [];
    this.apply(todo, {
      kind: "sessionLost",
      sessionId: route.sessionId,
      reason: resolved ? "native request resolved" : "native session closed: not resumable",
      messageFallback:
        fallback.kind === "asMessage" ? { nodeId: fallback.nodeId, questions } : null,
    });
  }
  save(
    todo: TodoRequest,
    state: TodoState,
    rows: (
      | { objectType: "message"; value: Message }
      | { objectType: "round"; value: Round }
    )[] = [],
  ) {
    const updated = { ...todo, state, version: nextVersion(todo.version) };
    const changed = this.store.db.run(
      "UPDATE todo_requests SET data=? WHERE id=? AND json_extract(data,'$.version')=? AND json_extract(data,'$.state.kind')=?",
      [JSON.stringify(updated), todo.id, todo.version, todo.state.kind],
    );
    if (changed.changes !== 1) throw Error("Todo changed during write");
    this.store.sync.record([{ objectType: "todoRequest", value: updated }, ...rows]);
  }
  private apply(todo: TodoRequest, event: TodoEvent) {
    const result = transitionTodo(todo.state, event);
    if (result.kind === "ok" && !Bun.deepEquals(result.value, todo.state))
      this.save(todo, result.value);
    return result.kind === "ok";
  }
  observe(id: TodoRequestId, event: Extract<TodoEvent, { kind: "delivery" }>) {
    const applied = this.store.db.transaction(() => {
      const todo = this.get(id)?.todo;
      return (
        !!todo && (event.event.kind !== "redeliver" || this.isLive(todo)) && this.apply(todo, event)
      );
    })();
    this.store.sync.notify();
    if (applied && event.event.kind === "redeliver") void this.dispatch(id);
    return applied;
  }
  async dispatch(id: TodoRequestId) {
    const native = this.live.get(id);
    const todo = this.get(id)?.todo;
    if (!native || todo?.state.kind !== "answered" || todo.state.arrival.kind !== "recorded")
      return;
    const { answer } = todo.state;
    const ticket = { attemptId: answer.attemptId, deliveryId: answer.deliveryId };
    const content =
      answer.content.kind === "message" ? this.reply(answer.content.messageId)?.content : null;
    if (content === undefined) throw Error("Missing recorded reply");
    const report = (event: AnswerEvent) => this.observe(id, { kind: "delivery", event });
    if (!report({ kind: "claim", ...ticket })) return;
    try {
      const written = await native.send(answer, content);
      if (written !== answer.deliveryId) throw Error("Unconfirmed write");
      report({ kind: "written", ...ticket, at: Date.now() });
    } catch {
      report({ kind: "unknown", ...ticket });
    }
  }
  secretTarget(todo: TodoRequest): SecretTarget | null {
    if (
      todo.body.kind !== "secret" ||
      !todo.body.purpose ||
      todo.state.kind === "expired" ||
      todo.state.route.kind !== "live" ||
      !this.isLive(todo)
    )
      return null;
    const thread = readThread(this.store.db, todo.threadId),
      meta = this.get(todo.id)?.binding;
    if (!thread || !meta) return null;
    return {
      environmentId: this.store.writer.environmentId,
      projectId: thread.projectId,
      threadId: thread.id,
      todoRequestId: todo.id,
      version: todo.version,
      attemptId: meta.attemptId,
      instanceId: meta.instanceId,
      sessionId: todo.state.route.sessionId,
      requestId: todo.state.route.requestId,
      purpose: todo.body.purpose,
    };
  }
}
