import * as v from "valibot";
import {
  ExecutorInstanceIdSchema,
  PermissionModeSchema,
  isTerminalRoundPhase,
  type CommandId,
  type CommandReceipt,
  type ModeLimited,
  type PermissionMode,
  type RoundId,
  type Thread,
  type ThreadModeRequest,
} from "@kraka/protocol";
import {
  changeThreadMode,
  readRound,
  type EnvironmentStore,
  type LocalActor,
} from "@kraka/environment";
import type { ExecutorInstances } from "./executor-instances";
import type { ModeEndpoint, ThreadModes } from "./mode-endpoints";

const modes = PermissionModeSchema.options;
const rank = (mode: PermissionMode) => modes.indexOf(mode);

export function modeLimit(
  thread: Thread,
  mode: PermissionMode,
  executors: Pick<ExecutorInstances, "forThread" | "registry" | "verified">,
  grant: PermissionMode | null,
): ModeLimited | null {
  const refuse = (limitedBy: ModeLimited["limitedBy"], allowedModes: PermissionMode[]) => ({
    kind: "modeLimited" as const,
    threadId: thread.id,
    requestedMode: mode,
    allowedModes,
    limitedBy,
  });
  if (thread.lineage.kind === "child") return refuse("delegation", []);
  const saved = executors.forThread(thread.id);
  const id = saved ? v.safeParse(ExecutorInstanceIdSchema, saved.instance) : null;
  const registration = id?.success ? executors.registry.current(id.output) : undefined;
  const ceiling = registration?.permission.ceiling ?? (saved ? "ask" : "open");
  const declared = id?.success
    ? executors.verified(id.output)?.probe.declaration.permission.modes
    : ["ask"];
  const current = thread.requestedMode ?? registration?.permission.selected ?? "ask";
  if (rank(mode) < rank(current)) return null;
  const granted = grant ?? "ask";
  const allowed = modes.filter(
    (known) =>
      rank(known) <= rank(granted) &&
      rank(known) <= rank(ceiling) &&
      (declared === undefined || declared.includes(known)),
  );
  if (allowed.includes(mode)) return null;
  return refuse(
    rank(mode) > rank(granted) ? "grant" : rank(mode) > rank(ceiling) ? "executor" : "session",
    allowed,
  );
}

function approvalWaits(store: EnvironmentStore, roundId: RoundId) {
  return !!store.db
    .query<{ found: number }, [string]>(
      "SELECT 1 AS found FROM todo_requests WHERE json_extract(data,'$.roundId')=? AND json_extract(data,'$.body.kind')='approval' AND json_extract(data,'$.state.kind')='open' LIMIT 1",
    )
    .get(roundId);
}

function liveFor(store: EnvironmentStore, endpoint: ModeEndpoint | undefined) {
  if (!endpoint) return null;
  const round = readRound(store.db, endpoint.roundId);
  if (
    !round ||
    round.attempt.attemptId !== endpoint.attemptId ||
    isTerminalRoundPhase(round.attempt.phase) ||
    approvalWaits(store, endpoint.roundId)
  )
    return null;
  return endpoint;
}

export function setThreadMode(options: {
  store: EnvironmentStore;
  executors: Pick<ExecutorInstances, "forThread" | "registry" | "verified">;
  actor: LocalActor;
  commandId: CommandId;
  payload: ThreadModeRequest;
  grant: () => PermissionMode | null;
  modes: ThreadModes | undefined;
}): { receipt: CommandReceipt; applied: Promise<void> } {
  const { store, executors, actor, commandId, payload, grant, modes: threadModes } = options;
  const picked: { endpoint: ModeEndpoint | null; written: boolean } = {
    endpoint: null,
    written: false,
  };
  const receipt = changeThreadMode({ actor, commandId, transaction: store, payload }, (thread) => {
    const limited = modeLimit(thread, payload.mode, executors, grant());
    if (limited) return { kind: "rejected", commandId, failure: limited };
    picked.endpoint = liveFor(store, threadModes?.live.get(thread.id));
    picked.written = true;
    return { effectiveAt: picked.endpoint?.effectiveAt ?? "nextTurn" };
  });
  if (!picked.written || receipt.kind !== "accepted")
    return { receipt, applied: Promise.resolve() };
  threadModes?.changed(payload.threadId);
  return {
    receipt,
    applied: picked.endpoint ? picked.endpoint.change(payload.mode) : Promise.resolve(),
  };
}
