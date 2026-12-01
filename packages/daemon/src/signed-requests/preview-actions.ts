import {
  canonicalJson,
  REQUEST_METHODS,
  TRANSPORT_LIMITS,
  withinPrincipalCeiling,
  type CommandReceipt,
  type PermissionItem,
  type PreviewControl,
  type PreviewObservation,
  type RequestResult,
  type SignedRequest,
  type ThreadId,
} from "@kraka/protocol";
import {
  actOnPreview,
  checkCommand,
  readPreview,
  recordCommand,
  waitForPreview,
  type ExecutorToolGrant,
  type EnvironmentStore,
  type PreviewActOutcome,
  type PreviewReadOutcome,
} from "@kraka/environment";
import type { Handler } from "./context";
import { previewViewerFor } from "./preview-viewers";

type ActionMethod = "preview.read" | "preview.act" | "preview.wait";
type ActionRequest = Extract<SignedRequest, { method: ActionMethod }>;
const definitions = {
  "preview.read": REQUEST_METHODS.readPreview,
  "preview.act": REQUEST_METHODS.actOnPreview,
  "preview.wait": REQUEST_METHODS.waitForPreview,
} as const;
/** A device's receipt has to fit the content its connection will stage for one request. */
const deviceReceiptBytes = TRANSPORT_LIMITS.maxPendingDataBytes - 8_192;

type Answer = RequestResult | CommandReceipt | "unauthorized";

function readAnswer(commandId: SignedRequest["commandId"], outcome: PreviewReadOutcome): Answer {
  switch (outcome.kind) {
    case "observed":
      return { kind: "previewObserved", observation: outcome.observation };
    case "refused":
      return {
        kind: "rejected",
        commandId,
        failure: { kind: "previewRefused", reason: outcome.reason },
      };
    case "unsupported":
      return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
    case "unauthorized":
      return "unauthorized";
  }
}

function actAnswer(commandId: SignedRequest["commandId"], outcome: PreviewActOutcome): Answer {
  switch (outcome.kind) {
    case "acted":
      return { kind: "previewActed", result: outcome.result };
    case "refused":
      return {
        kind: "rejected",
        commandId,
        failure: {
          kind: "previewRefused",
          reason: outcome.reason,
          ...(outcome.control ? { control: outcome.control } : {}),
        },
      };
    case "unsupported":
      return { kind: "rejected", commandId, failure: { kind: "unsupported" } };
    case "conflict":
      return { kind: "rejected", commandId, failure: { kind: "idConflict" } };
    case "unauthorized":
      return "unauthorized";
  }
}

/** Drops trailing elements, then trailing text, until the observation fits one device receipt. */
function fitted(observation: PreviewObservation): PreviewObservation {
  const size = (value: PreviewObservation) => Buffer.byteLength(JSON.stringify(value));
  let current = observation;
  while (size(current) > deviceReceiptBytes) {
    const elements = current.controls?.elements ?? [];
    const text = current.text?.value ?? "";
    if (current.controls && elements.length)
      current = {
        ...current,
        controls: {
          ...current.controls,
          elements: elements.slice(0, Math.floor(elements.length / 2)),
          truncated: true,
        },
      };
    else if (current.text && text.length)
      current = {
        ...current,
        text: {
          ...current.text,
          value: text.slice(0, Math.floor(text.length / 2)),
          truncated: true,
        },
      };
    else if (current.diagnostics?.length)
      current = { ...current, diagnostics: current.diagnostics.slice(1) };
    else break;
  }
  return current;
}

const flights = new WeakMap<
  EnvironmentStore,
  Map<string, { intent: string; done: Promise<Answer> }>
>();

/** One run per caller and command ID. A repeat that arrives meanwhile shares its answer. */
function once(
  store: EnvironmentStore,
  actor: string,
  request: ActionRequest,
  run: () => Promise<Answer>,
): Promise<Answer> {
  let pending = flights.get(store);
  if (!pending) {
    pending = new Map();
    flights.set(store, pending);
  }
  const key = JSON.stringify([actor, request.commandId]);
  const intent = canonicalJson({ method: request.method, payload: request.payload });
  const existing = pending.get(key);
  if (existing)
    return existing.intent === intent
      ? existing.done
      : Promise.resolve({
          kind: "rejected",
          commandId: request.commandId,
          failure: { kind: "idConflict" },
        });
  const done = run().finally(() => pending.delete(key));
  pending.set(key, { intent, done });
  return done;
}

function perform(
  store: EnvironmentStore,
  actor: string,
  request: ActionRequest,
  caller: {
    authorized: () => boolean;
    owns: (control: PreviewControl) => boolean;
    deliverScreenshot?: Parameters<typeof readPreview>[0]["deliverScreenshot"];
    fit?: (observation: PreviewObservation) => PreviewObservation;
  },
  principal: Parameters<typeof actOnPreview>[0]["actor"],
): Promise<Answer> {
  const { commandId } = request;
  const previews = store.services.developmentPreviews;
  return once(store, actor, request, async () => {
    switch (request.method) {
      case "preview.read": {
        const outcome = await readPreview({
          previews,
          payload: request.payload,
          caller,
          ...(caller.deliverScreenshot ? { deliverScreenshot: caller.deliverScreenshot } : {}),
        });
        return readAnswer(
          commandId,
          outcome.kind === "observed" && caller.fit
            ? { ...outcome, observation: caller.fit(outcome.observation) }
            : outcome,
        );
      }
      case "preview.act":
        return actAnswer(
          commandId,
          await actOnPreview({
            previews,
            operations: store.services.previewOperations,
            actor: principal,
            commandId,
            payload: request.payload,
            owns: caller.owns,
            caller,
          }),
        );
      case "preview.wait": {
        // The wait's own ID is the command that asked for it, so its result names that command.
        if (request.payload.commandId !== commandId)
          return { kind: "rejected", commandId, failure: { kind: "invalidState" } };
        const outcome = await waitForPreview({ previews, payload: request.payload });
        if (!caller.authorized()) return "unauthorized";
        return outcome.kind === "waited"
          ? { kind: "previewWaited", result: outcome.result }
          : { kind: "rejected", commandId, failure: { kind: "unsupported" } };
      }
    }
  });
}

/** A device samples with thread.view and writes as the tab's human controller. */
export const previewActions: Handler<ActionMethod> = (request, context) => {
  const { commandId } = request;
  const threadId = request.payload.address.threadId;
  const target = { kind: "thread" as const, threadId };
  const definition = definitions[request.method];
  const additional: PermissionItem[] = [...definition.additionalPermissions];
  const required: PermissionItem[] = [definition.permission, ...additional];
  const missing = () => required.find((permission) => !context.allows(threadId, permission));
  const refusal = (permission: PermissionItem): CommandReceipt => ({
    kind: "rejected",
    commandId,
    failure: { kind: "missingPermission", target, permission },
  });
  const lacking = missing();
  if (lacking) return refusal(lacking);
  const publish = (receipt: CommandReceipt) => {
    if (!context.active()) return;
    const now = missing();
    if (now) context.peer.control(refusal(now));
    else context.disclose(receipt, () => !missing());
    context.wake();
  };
  const command = { transaction: context.store, actor: context.principal, commandId };
  // The target and its permissions are settled above. Only then is an earlier receipt read back.
  const prior = checkCommand(command, definition, request.payload, target, additional).receipt;
  if (prior) {
    publish(prior);
    return;
  }
  void perform(
    context.store,
    context.principal.id,
    request,
    {
      authorized: () => context.active() && !missing(),
      owns: (control) =>
        control.owner.kind === "human" &&
        control.owner.deviceId === context.deviceId &&
        control.owner.connectionId === context.session.connectionId,
      deliverScreenshot: (image) =>
        previewViewerFor(context.peer, request.payload.address)?.deliver(image) ?? null,
      fit: fitted,
    },
    context.principal.id,
  )
    .then((answer) => {
      if (answer === "unauthorized") {
        const now = missing();
        if (context.active() && now) {
          context.peer.control(refusal(now));
          context.wake();
        }
        return;
      }
      // A conflicting use of an ID still in flight leaves that ID's receipt to the first request.
      if ("failure" in answer && answer.failure.kind === "idConflict") {
        publish(answer);
        return;
      }
      publish(
        recordCommand(command, definition, request.payload, target, () => answer, additional),
      );
    })
    .catch(() => context.failed(commandId));
};

/** The attempt's executor samples and writes through its tool grant, as the tab's executor controller. */
export async function executorPreviewAction(
  store: EnvironmentStore,
  grant: ExecutorToolGrant,
  request: ActionRequest,
  allows: (thread: ThreadId, permission: PermissionItem) => boolean,
): Promise<CommandReceipt> {
  const { commandId } = request;
  const threadId = request.payload.address.threadId;
  const target = { kind: "thread" as const, threadId };
  const definition = definitions[request.method];
  const required: PermissionItem[] = [definition.permission, ...definition.additionalPermissions];
  const answer = await perform(
    store,
    grant.principal.id,
    request,
    {
      authorized: () =>
        store.services.executorTools.isCurrent(grant) &&
        required.every(
          (permission) =>
            withinPrincipalCeiling(grant.principal, target, permission) &&
            allows(threadId, permission),
        ),
      owns: (control) =>
        control.owner.kind === "executor" &&
        control.owner.instanceId === grant.principal.executorInstanceId &&
        control.owner.attemptId === grant.principal.attemptId,
    },
    grant.principal.id,
  );
  if (answer === "unauthorized")
    return { kind: "rejected", commandId, failure: { kind: "expired" } };
  return "commandId" in answer ? answer : { kind: "accepted", commandId, result: answer };
}
