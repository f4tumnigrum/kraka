import * as v from "valibot";
import {
  CommandIdSchema,
  PrincipalIdSchema,
  type AttemptId,
  type CommandId,
  type DelegatedChildRecord,
  type EnvironmentId,
  type PermissionMode,
  type PrincipalId,
  type ThreadId,
} from "@kraka/protocol";
import type { AccessStore, EnvironmentStore, OrdinaryStops } from "@kraka/environment";

type Access = Pick<AccessStore, "ceiling">;

function launchOwner(store: EnvironmentStore, record: DelegatedChildRecord) {
  const row = store.db
    .query<{ owner: string }, [string, string]>(
      "SELECT owner FROM child_launches WHERE parent=? AND command=?",
    )
    .get(record.parentThreadId, record.childCommandId);
  const owner = v.safeParse(PrincipalIdSchema, row?.owner);
  return owner.success ? owner.output : null;
}

export function parentAuthority(
  store: EnvironmentStore,
  access: Access,
  record: DelegatedChildRecord,
): PermissionMode | null {
  const owner = launchOwner(store, record);
  if (!owner) return null;
  try {
    return access.ceiling(
      owner,
      { kind: "thread", threadId: record.parentThreadId },
      "thread.send",
    );
  } catch {
    return null;
  }
}

export function stopOwnedChildren(options: {
  store: EnvironmentStore;
  access: Access;
  stops: OrdinaryStops;
  parent: ThreadId;
  environmentId: EnvironmentId;
}) {
  const { store, access, stops, parent, environmentId } = options;
  const { delegation, childTransfers } = store.services;
  let queued = 0;
  for (const record of delegation.owned(parent)) {
    const round = delegation.unfinished(record),
      owner = launchOwner(store, record);
    if (!round || !owner || !delegation.within(record, parentAuthority(store, access, record)))
      continue;
    const commandId = v.parse(CommandIdSchema, crypto.randomUUID());
    const stopped = store.db.transaction(() => {
      if (childTransfers.cancelQueued(record.taskId, parent)) return true;
      return stop(record, round.attempt.attemptId, owner, commandId).kind === "accepted";
    });
    try {
      if (stopped()) queued++;
    } catch (error) {
      console.error("Could not stop delegated child", record.taskId, error);
    }
  }
  return queued;
  function stop(
    record: DelegatedChildRecord,
    attemptId: AttemptId,
    owner: PrincipalId,
    commandId: CommandId,
  ) {
    return stops.command(
      {
        actor: {
          id: owner,
          environmentId,
          allows: (right, target) =>
            right === "thread.send" &&
            target.kind === "thread" &&
            target.threadId === record.childThreadId,
        },
        transaction: store,
        commandId,
      },
      {
        method: "round.stop",
        commandId,
        payload: { threadId: record.childThreadId, attemptId },
      },
    );
  }
}
