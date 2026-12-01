import * as v from "valibot";
import {
  ChildReceiptSchema,
  ChildTaskIdSchema,
  CommandIdSchema,
  DelegatedChildRecordSchema,
  WorktreeIdSchema,
  canonicalJson,
  type ExecutorInstanceId,
  type ObjectVersion,
  type PermissionItem,
  type PermissionMode,
  type PrincipalId,
  type ProjectId,
  type SignedRequest,
  type CommandReceipt,
  type RequestResult,
  type Thread,
} from "@kraka/protocol";
import {
  acceptFirstInput,
  lowerMode as lower,
  permitsChildLaunch,
  readRound,
  type AccessStore,
  type ExecutorToolGrant,
  type EnvironmentStore,
  type LocalActor,
  type OrdinaryStops,
  projectDirectory,
} from "@kraka/environment";
import { parentAuthority } from "./child-authority";

type Launch = Extract<SignedRequest, { method: "thread.launchChildren" }>;
type Item = Launch["payload"]["items"][number];
type ChildCall = Launch | Extract<SignedRequest, { method: "thread.cancelChild" }>;
/** What a launch needs from the chosen instance. The writer resolves it from the live registry. */
export type ChildExecutors = {
  defaultFor(project: ProjectId): ExecutorInstanceId | null | undefined;
  choose(
    instance: ExecutorInstanceId,
    owner: PrincipalId,
    cwd: string,
    model: Item["model"],
  ): {
    reg: { instanceId: ExecutorInstanceId; version: ObjectVersion };
    model: NonNullable<Item["model"]>;
    snapshot: { permission: { ceiling: PermissionMode; selected: PermissionMode } };
    probe: { declaration: { permission: { modes: readonly string[] } } };
  } | null;
};

export function delegatedWork(options: {
  store: EnvironmentStore;
  access: Pick<AccessStore, "ceiling">;
  executors: ChildExecutors;
  stops: OrdinaryStops;
  owner: PrincipalId;
  parent: Thread;
  selection: {
    reg: { instanceId: ExecutorInstanceId };
    sessionPermission: { selected: PermissionMode };
  };
  grant: ExecutorToolGrant;
}) {
  const { store, access, executors, stops, owner, parent, selection, grant } = options;
  const target = { kind: "project" as const, projectId: parent.projectId };
  const ceiling = (permission: PermissionItem) => access.ceiling(owner, target, permission);
  function choose(item: Item) {
    if (item.projectId !== parent.projectId) return null;
    const id = item.instanceId ?? executors.defaultFor(item.projectId) ?? selection.reg.instanceId;
    const cwd = projectDirectory(store, item.projectId);
    const choice = cwd ? executors.choose(id, owner, cwd, item.model) : null;
    const project = ceiling("thread.send"),
      change = item.checkout === "isolated" ? ceiling("workspace.change") : project;
    const parentMode = access.ceiling(
      owner,
      { kind: "thread", threadId: parent.id },
      "thread.send",
    );
    if (!choice || !project || !change || !parentMode) return null;
    const limit = [project, change, parentMode, selection.sessionPermission.selected].reduce(
      lower,
      choice.snapshot.permission.ceiling,
    );
    const requestedMode = item.requestedMode ?? choice.snapshot.permission.selected;
    const effectiveMode = lower(limit, requestedMode);
    if (!choice.probe.declaration.permission.modes.includes(effectiveMode)) return null;
    return { choice, limit, requestedMode, effectiveMode };
  }
  return (request: ChildCall, actor: LocalActor): CommandReceipt | RequestResult => {
    const fail = (
      kind: "notFound" | "invalidState" | "idConflict" | "unsupported",
    ): CommandReceipt => ({ kind: "rejected", commandId: request.commandId, failure: { kind } });
    const children = store.services.childTransfers;
    if (request.method === "thread.cancelChild") {
      const child = children.status(request.payload.taskId, parent.id);
      if (!child) return fail("notFound");
      if (!["completed", "cancelled", "failed"].includes(child.state.kind)) {
        const original = children.forParent(child.taskId, parent.id);
        const round = original && readRound(store.db, original.childRoundId);
        if (!round) return fail("notFound");
        // The task ID alone grants nothing. A child that now runs above the parent keeps running.
        const authority = parentAuthority(store, access, original);
        if (
          !store.services.delegation.within(
            original,
            authority && lower(authority, selection.sessionPermission.selected),
          )
        )
          return {
            kind: "rejected",
            commandId: request.commandId,
            failure: {
              kind: "missingPermission",
              permission: "thread.send",
              target: { kind: "thread", threadId: child.threadId },
            },
          };
        if (children.cancelQueued(child.taskId, parent.id))
          return { kind: "childStatus", child: children.status(child.taskId, parent.id) ?? child };
        const commandId = v.parse(CommandIdSchema, crypto.randomUUID());
        const response = stops.command(
          {
            actor: {
              ...actor,
              allows: (right, t) =>
                right === "thread.send" && t.kind === "thread" && t.threadId === child.threadId,
            },
            transaction: store,
            commandId,
          },
          {
            method: "round.stop",
            commandId,
            payload: { threadId: child.threadId, attemptId: round.attempt.attemptId },
          },
        );
        if (response.kind === "rejected") return { ...response, commandId: request.commandId };
      }
      return { kind: "childStatus", child: children.status(child.taskId, parent.id) ?? child };
    }
    const { mode } = request.payload;
    const projects = new Map<ProjectId, Set<"shared" | "isolated">>();
    const allowed = new Set<"shared" | "isolated">();
    if (ceiling("thread.send")) {
      allowed.add("shared");
      if (ceiling("workspace.change")) allowed.add("isolated");
    }
    projects.set(parent.projectId, allowed);
    const choices = new Map<Item, NonNullable<ReturnType<typeof choose>>>();
    const seen = new Set<string>();
    for (const item of request.payload.items) {
      if (!projects.get(item.projectId)?.has(item.checkout)) return fail("notFound");
      if (seen.has(item.childCommandId) || item.childCommandId === request.commandId)
        return fail("idConflict");
      seen.add(item.childCommandId);
      const chosen = choose(item);
      if (!chosen) return fail("invalidState");
      choices.set(item, chosen);
    }
    if (
      !permitsChildLaunch(
        {
          environmentId: grant.environmentId,
          threadId: parent.id,
          attemptId: grant.principal.attemptId,
          instanceId: grant.binding.instanceId,
          principalId: actor.id,
          projects,
          childModeCeiling: (item) => choices.get(item)?.limit ?? null,
        },
        grant.principal,
        request,
      )
    )
      return fail("invalidState");
    // The ordered plan and each child command are durable before any thread or checkout exists.
    const planned = store.services.delegation.plan(
      parent.id,
      request.commandId,
      mode,
      [...choices].map(([item, chosen]) => ({
        command: item.childCommandId,
        ceiling: chosen.limit,
      })),
    );
    if (planned === "conflict") return fail("idConflict");
    const items: v.InferOutput<typeof ChildReceiptSchema>[] = [];
    for (const [item, chosen] of choices) {
      const prior = store.db
        .query<{ intent: string; receipt: string }, [string, string]>(
          "SELECT intent,receipt FROM child_launches WHERE parent=? AND command=?",
        )
        .get(parent.id, item.childCommandId);
      // A delegated child keeps the intent it was first stored with. An independent root names its mode.
      const intent = canonicalJson({
        attemptId: grant.principal.attemptId,
        item,
        ...(mode === "topLevel" && { mode }),
      });
      if (prior) {
        items.push(
          prior.intent === intent
            ? v.parse(ChildReceiptSchema, JSON.parse(prior.receipt))
            : { kind: "rejected", childCommandId: item.childCommandId, reason: "idConflict" },
        );
        continue;
      }
      const { choice, requestedMode, effectiveMode } = chosen;
      const first = acceptFirstInput({
        verifiedActor: {
          ...actor,
          allows: (right, t) =>
            t.kind === "project" &&
            t.projectId === item.projectId &&
            (right === "thread.send" ||
              (right === "workspace.change" && item.checkout === "isolated")),
        },
        transaction: store,
        commandId: item.childCommandId,
        threadStart: {
          projectId: item.projectId,
          worktreeId:
            item.checkout === "isolated" ? v.parse(WorktreeIdSchema, crypto.randomUUID()) : null,
          instanceId: choice.reg.instanceId,
          model: choice.model,
          // No delegated record bounds an independent root, so its thread carries the frozen mode.
          ...(mode === "topLevel" && { requestedMode: effectiveMode }),
          content: { text: item.instruction, references: [], attachments: [] },
        },
        independentRoot: mode === "topLevel",
        selected(round) {
          store.db.run("INSERT INTO round_executors VALUES(?,?,?,?)", [
            round,
            choice.reg.instanceId,
            choice.reg.version,
            JSON.stringify(choice.model),
          ]);
        },
      });
      let receipt: v.InferOutput<typeof ChildReceiptSchema>;
      if (first.kind === "accepted" && first.result.kind === "threadStarted" && mode === "topLevel")
        // An independent root has a task ID for its receipt and no delegated record, so the
        // parent cannot wait on it, cancel it, or receive its result.
        receipt = {
          kind: "accepted",
          taskId: v.parse(ChildTaskIdSchema, crypto.randomUUID()),
          childCommandId: item.childCommandId,
          threadId: first.result.threadId,
          roundId: first.result.roundId,
        };
      else if (first.kind === "accepted" && first.result.kind === "threadStarted") {
        const { threadId, roundId } = first.result;
        const child = v.parse(DelegatedChildRecordSchema, {
          taskId: crypto.randomUUID(),
          parentThreadId: parent.id,
          parentRoundId: grant.roundId,
          childCommandId: item.childCommandId,
          childThreadId: threadId,
          childRoundId: roundId,
          instanceId: choice.reg.instanceId,
          model: choice.model,
          requestedMode,
          effectiveMode,
          returnTransferId: crypto.randomUUID(),
          state: { kind: "queued" },
        });
        if (children.accept(child) !== "stored")
          throw Error("Child receipt conflicts with its original task");
        receipt = {
          kind: "accepted",
          taskId: child.taskId,
          childCommandId: item.childCommandId,
          threadId,
          roundId,
        };
      } else
        receipt = {
          kind: "rejected",
          childCommandId: item.childCommandId,
          reason: first.kind === "rejected" ? first.failure.kind : "invalidState",
        };
      store.db.run(
        "INSERT INTO child_launches(parent,command,intent,owner,child,receipt) VALUES(?,?,?,?,?,?)",
        [
          parent.id,
          item.childCommandId,
          intent,
          owner,
          receipt.kind === "accepted" ? receipt.threadId : null,
          JSON.stringify(receipt),
        ],
      );
      items.push(receipt);
    }
    return { kind: "childrenAccepted", items };
  };
}
