import { DeliveryIdSchema } from "@kraka/protocol";
import * as v from "valibot";
import {
  readRound,
  readThread,
  savedBinding,
  replaceBinding,
  type RollbackOperationStore,
  type EnvironmentStore,
  projectDirectory,
  threadDirectory,
} from "@kraka/environment";
import type { NativeItemId, PrincipalId } from "@kraka/protocol";
import { resumeBinding } from "./durable-executor";
import type { ExecutorInstances } from "./executor-instances";
import type { openAccessHost } from "../connection/access";

export function rollbackRuntime(
  store: EnvironmentStore,
  executors: ExecutorInstances,
  owner: { readonly id: PrincipalId },
  host: Awaited<ReturnType<typeof openAccessHost>>,
): NonNullable<RollbackOperationStore["runtime"]> {
  return {
    allowed(op, permission) {
      const claimant = op.retryActor ?? { id: op.actor, device: op.device };
      const device = host.store.device(claimant.device);
      const thread = readThread(store.db, op.progress.target.threadId);
      return (
        !!thread &&
        device?.principal.id === claimant.id &&
        device.deviceKey.state.kind === "usable" &&
        device.deviceKey.state.expiresAt > Date.now() &&
        !!host.store.ceiling(claimant.id, { kind: "thread", threadId: thread.id }, permission)
      );
    },
    support(target) {
      const thread = readThread(store.db, target.threadId),
        binding = savedBinding(store, target.threadId);
      if (!thread || !binding) return "unknown";
      const cwd = threadDirectory(store, thread) ?? projectDirectory(store, thread.projectId);
      const entry = cwd ? executors.current(binding.instanceId, owner.id, cwd) : null;
      if (!entry) return "unknown";
      // A substitute states its loss in the published capability row of the instance.
      return entry.snapshot.matrix.rollbackRounds.kind === "unsupported"
        ? "unsupported"
        : "verified";
    },
    async rewind(op, recovery) {
      const { target } = op.progress,
        native = op.native;
      const thread = readThread(store.db, target.threadId),
        prior = savedBinding(store, target.threadId),
        reg = executors.forThread(target.threadId);
      if (
        !thread ||
        !native ||
        !reg ||
        !prior ||
        prior.context !== native.context ||
        prior.nativeSessionId !== native.session
      )
        return recovery ? "unknown" : "failed";
      const s = await executors.resolve(reg, owner.id, thread);
      if (
        !s ||
        s.snapshot.matrix.rollbackRounds.kind === "unsupported" ||
        s.probe.bindingContext !== native.context ||
        s.reg.family !== prior.family ||
        s.reg.instanceId !== prior.instanceId
      )
        return recovery ? "unknown" : "failed";
      const receipts = new Map<string, NativeItemId>();
      for (const row of store.db
        .query<{ id: string }, [string]>(
          "SELECT id FROM rounds WHERE json_extract(data,'$.threadId')=?",
        )
        .all(target.threadId)) {
        const phase = readRound(store.db, row.id)?.attempt.phase;
        if (phase && "root" in phase && phase.root.sessionId === native.session && phase.receipt)
          receipts.set(phase.root.id, phase.receipt.itemId);
      }
      const { opened } = await resumeBinding(s, native.session, prior.epoch, target.attemptId);
      if (opened.kind !== "ok") return recovery ? "unknown" : "failed";
      try {
        if (
          opened.value.nativeSessionId !== native.session ||
          !replaceBinding(store, prior, { ...prior, epoch: opened.value.epoch })
        )
          return recovery ? "unknown" : "failed";
        const result = await opened.value.invoke(
          {
            capabilityVersion: s.snapshot.version,
            support: s.snapshot.matrix.rollbackRounds,
            stillAllowed: () =>
              this.allowed(op, "thread.send") &&
              savedBinding(store, target.threadId)?.epoch === opened.value.epoch,
          },
          {
            kind: "rewind",
            capability: "rollbackRounds",
            deliveryId: v.parse(DeliveryIdSchema, op.progress.commandId),
            roots: native.roots,
            keep: native.keep,
            inspectOnly: recovery,
            receipts: native.roots.map((root) => receipts.get(root) ?? null),
          },
        );
        if (result.kind !== "ok" || result.value.kind !== "rewind")
          return recovery ? "unknown" : "failed";
        const moved = result.value.nativeSessionId;
        // A substitute rewound into a new native session. The thread follows it or the result is unknown.
        if (result.value.outcome === "succeeded" && moved && moved !== native.session) {
          const current = savedBinding(store, target.threadId);
          if (
            !current ||
            current.nativeSessionId !== native.session ||
            !replaceBinding(store, current, {
              ...current,
              nativeSessionId: moved,
              epoch: current.epoch + 1,
            })
          )
            return "unknown";
        }
        return result.value.outcome;
      } finally {
        await opened.value.close("finished");
      }
    },
  };
}
