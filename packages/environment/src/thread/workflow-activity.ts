import * as v from "valibot";
import {
  DeliveryIdSchema,
  NativeTaskActivitySchema,
  ObjectVersionSchema,
  REQUEST_METHODS,
  WorkflowActivitySchema,
  type AttemptId,
  type CapabilitySupport,
  type CommandReceipt,
  type DeliveryId,
  type NativeRootTurnId,
  type NativeTaskActivity,
  type RoundId,
  type ThreadId,
  type WorkflowActivity,
  type WorkflowActivityResult,
  type WorkflowStop,
  type WorkflowTarget,
} from "@kraka/protocol";
import type { AdapterCallResult } from "../executor/adapter-contract";
import type { AdapterEventPayload } from "../executor/adapter-events";
import { recordCommand, type CommandContext } from "../store/command-receipts";
import type { EnvironmentStore } from "../store/store";

export const workflowStopDeliveryMs = 15000;
export type ChildObservation = Extract<AdapterEventPayload, { kind: "childChanged" }>;
type Settled = "completed" | "failed" | "stopped";
const settled = (state: ChildObservation["state"]): Settled | null =>
  state === "completed" || state === "failed" || state === "stopped" ? state : null;
const next = (version: WorkflowActivity["version"]) =>
  v.parse(ObjectVersionSchema, (BigInt(version) + 1n).toString());

/** The first native outcome of a run stands. A later, different outcome cannot replace it. */
export function observeCoordinator(
  current: WorkflowActivity | null,
  target: Pick<WorkflowActivity, "threadId" | "roundId" | "attemptId">,
  observation: ChildObservation,
): WorkflowActivity | null {
  if (observation.workflow?.role !== "coordinator" || !observation.run) return null;
  const outcome = settled(observation.state);
  if (!current)
    return v.parse(WorkflowActivitySchema, {
      ...target,
      coordinatorId: observation.childId,
      run: observation.run,
      name: observation.workflow.name,
      version: "1",
      state: outcome ?? "running",
      stop: null,
      members: [],
    });
  if (current.state !== "running" || !outcome) return current;
  return { ...current, version: next(current.version), state: outcome };
}

/** A member is known only through its own run. Its state never follows the stop request. */
export function observeMember(
  current: WorkflowActivity,
  observation: ChildObservation,
): WorkflowActivity {
  const run = observation.run ?? null,
    outcome = settled(observation.state);
  const index = current.members.findIndex(
    (member) => member.memberId === observation.childId && member.run === run,
  );
  const known = current.members[index];
  if (known && (known.state !== "active" || !outcome)) return current;
  const member = { memberId: observation.childId, run, state: outcome ?? ("active" as const) };
  return {
    ...current,
    version: next(current.version),
    members: known
      ? current.members.map((old, at) => (at === index ? member : old))
      : [...current.members, member],
  };
}

export function observeNativeTask(
  current: NativeTaskActivity | null,
  target: Pick<NativeTaskActivity, "threadId" | "roundId" | "attemptId">,
  observation: ChildObservation,
): NativeTaskActivity {
  const outcome = settled(observation.state);
  if (!current)
    return v.parse(NativeTaskActivitySchema, {
      ...target,
      taskId: observation.childId,
      run: observation.run ?? null,
      version: "1",
      state: outcome ?? "active",
    });
  if (current.state !== "active" || !outcome) return current;
  return { ...current, version: next(current.version), state: outcome };
}

export type WorkflowStopEndpoint = {
  threadId: ThreadId;
  attemptId: AttemptId;
  /** The stop capability of the snapshot this session was opened under. */
  support: CapabilitySupport;
  current(): boolean;
  stop(
    deliveryId: DeliveryId,
    coordinatorId: NativeRootTurnId,
    run: string,
  ): Promise<AdapterCallResult<unknown>>;
};

export class WorkflowActivities {
  readonly live = new Map<AttemptId, WorkflowStopEndpoint>();
  readonly active = new Set<Promise<void>>();
  constructor(private readonly store: EnvironmentStore) {}

  private row(thread: ThreadId, attempt: AttemptId, node: string, run: string) {
    return this.store.db
      .query<{ kind: string; data: string }, [string, string, string, string]>(
        "SELECT kind,data FROM workflow_activities WHERE thread=? AND attempt=? AND node=? AND run=?",
      )
      .get(thread, attempt, node, run);
  }
  private coordinator(thread: ThreadId, attempt: AttemptId, node: string, run: string) {
    const row = this.row(thread, attempt, node, run);
    return row?.kind === "workflow" ? v.parse(WorkflowActivitySchema, JSON.parse(row.data)) : null;
  }
  private save(
    kind: "workflow" | "nativeTask",
    node: string,
    run: string,
    value: WorkflowActivity | NativeTaskActivity,
  ) {
    this.store.db.run(
      "INSERT INTO workflow_activities(thread,attempt,node,run,kind,data) VALUES(?,?,?,?,?,?) ON CONFLICT(thread,attempt,node,run) DO UPDATE SET data=excluded.data",
      [value.threadId, value.attemptId, node, run, kind, JSON.stringify(value)],
    );
    this.store.db.run(
      "INSERT INTO workflow_revisions(thread,attempt,revision) VALUES(?,?,1) ON CONFLICT(thread,attempt) DO UPDATE SET revision=revision+1",
      [value.threadId, value.attemptId],
    );
  }

  /** Commits one native observation. An observation without a proven owner is left out. */
  observe(
    target: { threadId: ThreadId; attemptId: AttemptId; roundId: RoundId },
    observation: ChildObservation,
  ): "stored" | "unchanged" | "unassigned" {
    const { threadId, attemptId, roundId } = target;
    const key = { threadId, roundId, attemptId };
    const result = this.store.db
      .transaction((): "stored" | "unchanged" | "unassigned" => {
        if (observation.origin === "nativeTask") {
          const run = observation.run ?? "";
          const row = this.row(threadId, attemptId, observation.childId, run);
          if (row && row.kind !== "nativeTask") return "unassigned";
          const current = row ? v.parse(NativeTaskActivitySchema, JSON.parse(row.data)) : null;
          const value = observeNativeTask(current, key, observation);
          if (value === current) return "unchanged";
          this.save("nativeTask", observation.childId, run, value);
          return "stored";
        }
        if (observation.workflow?.role === "member") {
          const owner = this.coordinator(
            threadId,
            attemptId,
            observation.parentId,
            observation.workflow.coordinatorRun,
          );
          if (!owner) return "unassigned";
          const value = observeMember(owner, observation);
          if (value === owner) return "unchanged";
          this.save("workflow", owner.coordinatorId, owner.run, value);
          return "stored";
        }
        if (!observation.run) return "unassigned";
        const row = this.row(threadId, attemptId, observation.childId, observation.run);
        if (row && row.kind !== "workflow") return "unassigned";
        const current = row ? v.parse(WorkflowActivitySchema, JSON.parse(row.data)) : null;
        const value = observeCoordinator(current, key, observation);
        if (!value) return "unassigned";
        if (value === current) return "unchanged";
        this.save("workflow", value.coordinatorId, value.run, value);
        return "stored";
      })
      .immediate();
    if (result === "stored") this.store.sync.notify();
    return result;
  }

  read(threadId: ThreadId, attemptId: AttemptId): WorkflowActivityResult {
    return this.store.db.transaction((): WorkflowActivityResult => {
      const rows = this.store.db
        .query<{ kind: string; data: string }, [string, string]>(
          "SELECT kind,data FROM workflow_activities WHERE thread=? AND attempt=? ORDER BY rowid",
        )
        .all(threadId, attemptId);
      const revision = this.store.db
        .query<{ revision: number }, [string, string]>(
          "SELECT revision FROM workflow_revisions WHERE thread=? AND attempt=?",
        )
        .get(threadId, attemptId);
      return {
        kind: "workflowActivity",
        threadId,
        attemptId,
        revision: revision?.revision ?? 0,
        workflows: rows.flatMap((row) =>
          row.kind === "workflow" ? [v.parse(WorkflowActivitySchema, JSON.parse(row.data))] : [],
        ),
        nativeTasks: rows.flatMap((row) =>
          row.kind === "nativeTask"
            ? [v.parse(NativeTaskActivitySchema, JSON.parse(row.data))]
            : [],
        ),
      };
    })();
  }

  private settle(
    target: WorkflowTarget,
    deliveryId: DeliveryId,
    delivery: WorkflowStop["delivery"],
  ) {
    const changed = this.store.db
      .transaction(() => {
        const current = this.coordinator(
          target.threadId,
          target.attemptId,
          target.coordinatorId,
          target.expectedRun,
        );
        if (current?.stop?.deliveryId !== deliveryId || current.stop.delivery.kind !== "requested")
          return false;
        this.save("workflow", current.coordinatorId, current.run, {
          ...current,
          version: next(current.version),
          stop: { ...current.stop, delivery },
        });
        return true;
      })
      .immediate();
    if (changed) this.store.sync.notify();
  }

  /** A stop that was sent before this writer started is never sent again. */
  recover() {
    for (const row of this.store.db
      .query<{ data: string }, []>(
        "SELECT data FROM workflow_activities WHERE kind='workflow' AND json_extract(data,'$.stop.delivery.kind')='requested'",
      )
      .all()) {
      const workflow = v.parse(WorkflowActivitySchema, JSON.parse(row.data));
      if (workflow.stop)
        this.settle(
          {
            threadId: workflow.threadId,
            attemptId: workflow.attemptId,
            coordinatorId: workflow.coordinatorId,
            expectedRun: workflow.run,
          },
          workflow.stop.deliveryId,
          { kind: "unknown" },
        );
    }
  }

  /** Authorization is settled before the coordinator is looked up. One run receives at most one native stop. */
  stop(context: CommandContext, target: WorkflowTarget): CommandReceipt {
    const { actor, commandId } = context,
      address = { kind: "thread" as const, threadId: target.threadId };
    const refuse = (
      kind: "notFound" | "invalidState" | "unsupported" | "expired",
    ): CommandReceipt => ({ kind: "rejected", commandId, failure: { kind } });
    let dispatch: { endpoint: WorkflowStopEndpoint; deliveryId: DeliveryId } | undefined;
    const receipt = recordCommand(context, REQUEST_METHODS.stopWorkflow, target, address, () => {
      if (actor.executor && actor.executor.attemptId !== target.attemptId)
        return refuse("notFound");
      const current = this.coordinator(
        target.threadId,
        target.attemptId,
        target.coordinatorId,
        target.expectedRun,
      );
      if (!current) return refuse("notFound");
      if (current.stop) return { kind: "workflowStop", workflow: current };
      if (current.state !== "running") return refuse("invalidState");
      const endpoint = this.live.get(target.attemptId);
      if (!endpoint || endpoint.threadId !== target.threadId || !endpoint.current())
        return refuse("expired");
      if (endpoint.support.kind !== "native") return refuse("unsupported");
      const deliveryId = v.parse(DeliveryIdSchema, crypto.randomUUID());
      const workflow: WorkflowActivity = {
        ...current,
        version: next(current.version),
        stop: {
          commandId,
          deliveryId,
          requestedAt: Date.now(),
          delivery: { kind: "requested" },
        },
      };
      this.save("workflow", workflow.coordinatorId, workflow.run, workflow);
      dispatch = { endpoint, deliveryId };
      return { kind: "workflowStop", workflow };
    });
    if (dispatch) {
      const { endpoint, deliveryId } = dispatch;
      // The native call starts after the accepting transaction has returned.
      const job = Promise.resolve().then(() => this.deliver(endpoint, target, deliveryId));
      this.active.add(job);
      void job.finally(() => this.active.delete(job)).catch(() => {});
    }
    return receipt;
  }

  private async deliver(
    endpoint: WorkflowStopEndpoint,
    target: WorkflowTarget,
    deliveryId: DeliveryId,
  ) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reply = await Promise.race([
      endpoint.stop(deliveryId, target.coordinatorId, target.expectedRun).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), workflowStopDeliveryMs);
      }),
    ]);
    clearTimeout(timer);
    this.settle(
      target,
      deliveryId,
      reply?.kind === "ok"
        ? { kind: "accepted" }
        : !reply || reply.reason === "unsafeToRetry"
          ? { kind: "unknown" }
          : { kind: "refused", reason: reply.reason },
    );
  }
}
