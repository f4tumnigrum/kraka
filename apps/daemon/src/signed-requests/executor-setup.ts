import { projectPaths, visibleRegistration } from "@kraka/environment";
import {
  EXECUTOR_EDIT_MINOR,
  EXECUTOR_ENABLE_MINOR,
  EXECUTOR_SETUP_MINOR,
  type CommandReceipt,
} from "@kraka/protocol";
import { plain, type Handler, type Offer } from "./context";
import { requester } from "./executor";
import { privateState } from "./project-catalog";

export const executorSetupOffer = { minor: EXECUTOR_SETUP_MINOR } as const satisfies Offer;
export const executorEnableOffer = { minor: EXECUTOR_ENABLE_MINOR } as const satisfies Offer;
export const executorEditOffer = { minor: EXECUTOR_EDIT_MINOR } as const satisfies Offer;
export const setupTraits = { ...plain, executorChannel: "refused" } as const;
export const RECHECK_GAP_MS = 5000;
const rechecked = new WeakMap<object, number>();
export function recheckWait(connection: object, now: number) {
  const last = rechecked.get(connection);
  const wait = last === undefined ? 0 : last + RECHECK_GAP_MS - now;
  if (wait <= 0) rechecked.set(connection, now);
  return Math.max(0, wait);
}

export const executorRecheck: Handler<"executor.recheck"> = (req, c) => {
  const { commandId } = req;
  if (req.protocolVersion.minor < EXECUTOR_SETUP_MINOR)
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const allowed = () => c.allowsSomewhere("thread.view");
  if (!allowed())
    return {
      kind: "rejected",
      commandId,
      failure: {
        kind: "missingPermission",
        target: { kind: "environment", environmentId: c.host.identity.id },
        permission: "thread.view",
      },
    };
  const visible = (reg: Parameters<typeof visibleRegistration>[0]) =>
    !!(visibleRegistration(reg, c.principal.id) ?? visibleRegistration(reg, c.owner));
  const { instanceId } = req.payload;
  if (instanceId !== null && !visible(c.executors.registry.current(instanceId)))
    return { kind: "rejected", commandId, failure: { kind: "notFound" } };
  const wait = recheckWait(c.peer, Date.now());
  const outcome =
    wait > 0
      ? { started: false, probing: c.executors.probing(), retryAfter: wait }
      : { ...c.executors.recheck(instanceId, visible), retryAfter: null };
  c.disclose(
    { kind: "accepted", commandId, result: { kind: "executorRecheck", ...outcome } },
    allowed,
  );
  c.wake();
};

export const executorSetup: Handler<"executor.register" | "executor.forget"> = (req, c) => {
  const { commandId } = req;
  if (
    req.protocolVersion.minor < EXECUTOR_SETUP_MINOR ||
    (req.method === "executor.register" &&
      req.protocolVersion.minor < EXECUTOR_EDIT_MINOR &&
      (req.payload.ownAccount !== undefined ||
        req.payload.agentId !== undefined ||
        req.payload.args !== undefined))
  )
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const actor = requester(c);
  const ctx = { actor, commandId, transaction: c.store };
  const target = { kind: "environment" as const, environmentId: actor.environmentId };
  const allowed = () => actor.allows("settings.change", target);
  const receipt: CommandReceipt =
    req.method === "executor.register"
      ? c.executors.register(ctx, req.payload)
      : c.executors.forget(ctx, req.payload);
  c.settle(receipt, allowed);
  c.wake();
};

export const executorEnable: Handler<"executor.setEnabled"> = (req, c) => {
  const { commandId } = req;
  if (req.protocolVersion.minor < EXECUTOR_ENABLE_MINOR)
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const actor = requester(c);
  const target = { kind: "environment" as const, environmentId: actor.environmentId };
  c.settle(c.executors.setEnabled({ actor, commandId, transaction: c.store }, req.payload), () =>
    actor.allows("settings.change", target),
  );
  c.wake();
};

export const executorChange: Handler<"executor.change"> = (req, c) => {
  const { commandId } = req;
  if (req.protocolVersion.minor < EXECUTOR_EDIT_MINOR)
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const actor = requester(c);
  const target = { kind: "environment" as const, environmentId: actor.environmentId };
  c.settle(c.executors.change({ actor, commandId, transaction: c.store }, req.payload), () =>
    actor.allows("settings.change", target),
  );
  c.wake();
};

export const executorAddable: Handler<"executor.addable"> = (req, c) => {
  const { commandId } = req;
  if (req.protocolVersion.minor < EXECUTOR_EDIT_MINOR)
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const allowed = () => c.allowsSomewhere("thread.view");
  if (!allowed())
    return {
      kind: "rejected",
      commandId,
      failure: {
        kind: "missingPermission",
        target: { kind: "environment", environmentId: c.host.identity.id },
        permission: "thread.view",
      },
    };
  c.disclose({ kind: "accepted", commandId, result: c.executors.addable() }, allowed);
  c.wake();
};

export const recentFolders: Handler<"host.recentFolders"> = (req, c) => {
  const { commandId } = req;
  if (req.protocolVersion.minor < EXECUTOR_SETUP_MINOR)
    return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
  const environment = { kind: "environment", environmentId: c.host.identity.id } as const;
  const viewing = () => c.active() && c.principal.allows("thread.view", environment);
  if (!viewing())
    return {
      kind: "rejected",
      commandId,
      failure: { kind: "missingPermission", permission: "thread.view", target: environment },
    };
  const ctx = { actor: c.principal, commandId, transaction: c.store };
  void c.executors
    .track(
      c.executors.folders.read({
        sources: c.executors.historySources(),
        limit: req.payload.limit ?? 20,
        excluded: privateState(c),
        projects: projectPaths(ctx),
        ...(c.executors.temporaryFolders ? { temporary: c.executors.temporaryFolders } : {}),
      }),
    )
    .then(
      ({ folders, complete }) => {
        if (!c.active()) return;
        c.settle(
          { kind: "accepted", commandId, result: { kind: "recentFolders", folders, complete } },
          viewing,
        );
        c.wake();
      },
      () => c.failed(commandId),
    );
};
