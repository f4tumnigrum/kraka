import * as v from "valibot";
import {
  PREVIEW_LIMITS,
  PreviewObservationSchema,
  PreviewSnapshotIdSchema,
  PreviewWaitResultSchema,
  isCurrentPreviewElement,
  matchesPreviewAddress,
  previewActionElements,
  type CommandId,
  type ContentTransferId,
  type PreviewAct,
  type PreviewAction,
  type PreviewActionResult,
  type PreviewAddress,
  type PreviewControl,
  type PreviewDiagnostic,
  type PreviewDialog,
  type PreviewElement,
  type PreviewObservation,
  type PreviewRead,
  type PreviewReadPart,
  type PreviewRefusal,
  type PreviewWait,
  type PreviewWaitResult,
  type PrincipalId,
} from "@kraka/protocol";
import type { DevelopmentPreviews } from "./development-preview";

type NavigationId = PreviewAct["navigationId"];
type ControlEpoch = PreviewControl["epoch"];
type SnapshotId = v.InferOutput<typeof PreviewSnapshotIdSchema>;
export type PreviewRefusalReason = PreviewRefusal["reason"];
type Refused = { kind: "refused"; reason: PreviewRefusalReason; control?: PreviewControl };

/** What the caller may still do at the moment it is asked. */
export type PreviewGrant = { kind: "granted" } | Refused | { kind: "unauthorized" };
export type PreviewHostEffect =
  | { kind: "dispatched"; result: PreviewActionResult }
  | Refused
  | { kind: "unauthorized" };

/** One write as the loading host receives it. `operationId` names this attempt at the host. */
export type PreviewOperation = {
  actor: PrincipalId;
  commandId: CommandId;
  operationId: string;
  address: PreviewAddress;
  navigationId: NavigationId;
  controlEpoch: ControlEpoch;
  action: PreviewAction;
  /** Rechecks permission, owner, epoch and navigation. The host calls it at its final dispatch point. */
  currentGrant: () => PreviewGrant;
  /** The first input of this action has left for the browser. */
  dispatched: () => void;
};

export type PreviewHostSample = {
  kind: "sampled";
  sampledAt: number;
  dialog: PreviewDialog | null;
  text?: { value: string; truncated: boolean; sampledAt: number };
  controls?: {
    snapshotId: SnapshotId;
    elements: (Omit<PreviewElement, "reference"> & { elementId: string })[];
    truncated: boolean;
    sampledAt: number;
  };
  diagnostics?: PreviewDiagnostic[];
  screenshot?: { bytes: Uint8Array; width: number; height: number; capturedAt: number };
  unavailable: PreviewReadPart[];
};

/** The page operations a loading host may offer. A host without them answers `unsupported`. */
export interface PreviewOperatingHost {
  read(input: {
    address: PreviewAddress;
    navigationId: NavigationId;
    controlEpoch: ControlEpoch;
    parts: readonly PreviewReadPart[];
  }): Promise<PreviewHostSample | { kind: "refused"; reason: "navigationChanged" }>;
  operate(operation: PreviewOperation): Promise<PreviewHostEffect>;
  wait(input: { wait: PreviewWait; timeoutMs: number }): Promise<PreviewWaitResult>;
}

/** Reported by a loading host for a fixture that watches it. Product behaviour never reads these. */
export type PreviewHostEvent =
  | { kind: "barrier"; commandId: string }
  | { kind: "disposition"; commandId: string; outcome: string; dispatches: number }
  | { kind: "dialogOpen"; tabId: string; dialogId: string; message: string }
  | { kind: "waitListenerInstalled"; commandId: string; navigationId: string }
  | {
      kind: "waitSample";
      commandId: string;
      vector: boolean[];
      listening: boolean;
      results: number;
    }
  | { kind: "waitListenerRemoved"; commandId: string; outcome: PreviewWaitResult["outcome"] }
  | { kind: "hostExit"; hostGeneration: string };

type Step<T> = { kind: "ready"; value: T } | { kind: "refused"; reason: PreviewRefusalReason };

/**
 * Thrown by a host's dispatch when its first input showed that the element cannot take the rest,
 * for instance a field that would not accept focus. The write is refused instead of reported done.
 */
export class PreviewDispatchRefused extends Error {
  constructor(readonly reason: PreviewRefusalReason) {
    super("Preview dispatch refused: " + reason);
  }
}

/**
 * One tab's write gate inside its loading host: the current navigation and element snapshot, and
 * the lock that orders dispatches. A takeover, a handback and a host invalidation are synchronous
 * state changes, and the final check runs in the same turn as the first input, so none of them
 * can fall between that check and the dispatch.
 */
export class PreviewTabGate {
  private navigation: NavigationId | null = null;
  private snapshot: {
    id: SnapshotId;
    navigationId: NavigationId;
    controlEpoch: ControlEpoch;
  } | null = null;
  private tail: Promise<void> = Promise.resolve();
  private alive = true;
  private readonly counts = new Map<string, number>();

  constructor(
    readonly address: PreviewAddress,
    private readonly hooks: {
      beforeDispatch?: (commandId: string) => Promise<void> | void;
    } = {},
  ) {}

  get navigationId() {
    return this.navigation;
  }

  /** A new navigation replaces the document, so every earlier element reference ends here. */
  beginNavigation(navigationId: NavigationId) {
    this.navigation = navigationId;
    this.snapshot = null;
  }

  /** The page replaced its own document. The navigation keeps its ID, the old elements are gone. */
  replaceDocument() {
    this.snapshot = null;
  }

  /** Each element snapshot gets a fresh ID and supersedes the one before it. */
  takeSnapshot(navigationId: NavigationId, controlEpoch: ControlEpoch) {
    if (!this.alive || navigationId !== this.navigation) return null;
    const id = v.parse(PreviewSnapshotIdSchema, crypto.randomUUID());
    this.snapshot = { id, navigationId, controlEpoch };
    return id;
  }

  invalidate() {
    this.alive = false;
    this.snapshot = null;
  }

  /** How many times this command reached the browser. */
  dispatchCount(commandId: string) {
    return this.counts.get(commandId) ?? 0;
  }

  private stale(operation: PreviewOperation): PreviewRefusalReason | null {
    if (!this.alive) return "hostUnavailable";
    if (operation.navigationId !== this.navigation) return "navigationChanged";
    for (const reference of previewActionElements(operation.action)) {
      if (
        !matchesPreviewAddress(reference.address, this.address) ||
        reference.navigationId !== this.navigation
      )
        return "navigationChanged";
      if (
        !this.snapshot ||
        reference.controlEpoch !== operation.controlEpoch ||
        !isCurrentPreviewElement(reference, {
          address: this.address,
          navigationId: this.snapshot.navigationId,
          snapshotId: this.snapshot.id,
          controlEpoch: this.snapshot.controlEpoch,
        })
      )
        return "snapshotChanged";
    }
    return null;
  }

  private lock() {
    const previous = this.tail;
    const next = Promise.withResolvers<void>();
    this.tail = next.promise;
    return previous.then(() => next.resolve);
  }

  /**
   * `lookup` may take any time and runs outside the lock. `prepare` runs inside it. `dispatch`
   * must send its first input before it first awaits.
   */
  async run<L, P = L>(
    operation: PreviewOperation,
    steps: {
      lookup: () => Promise<Step<L>>;
      prepare?: (located: L) => Promise<Step<P>>;
      dispatch: (prepared: P) => Promise<PreviewActionResult>;
      /** A dialog response answers the action that holds the lock, so it cannot wait for it. */
      unqueued?: boolean;
    },
  ): Promise<PreviewHostEffect> {
    const refuse = (reason: PreviewRefusalReason): Refused => ({ kind: "refused", reason });
    const lost = () => refuse(this.alive ? "elementUnavailable" : "hostUnavailable");
    const early = this.stale(operation);
    if (early) return refuse(early);
    let located: Step<L>;
    try {
      located = await steps.lookup();
    } catch {
      return lost();
    }
    if (located.kind !== "ready") return located;
    await this.hooks.beforeDispatch?.(operation.commandId);
    // The last ownership check comes before this command joins the tab's dispatch lock.
    const before = operation.currentGrant();
    if (before.kind !== "granted") return before;
    const release = steps.unqueued ? () => {} : await this.lock();
    try {
      let prepared: Step<P>;
      try {
        prepared = steps.prepare
          ? await steps.prepare(located.value)
          : { kind: "ready", value: located.value as unknown as P };
      } catch {
        return lost();
      }
      if (prepared.kind !== "ready") return prepared;
      // The final dispatch point. Nothing asynchronous separates these checks from the first input.
      const stale = this.stale(operation);
      if (stale) return refuse(stale);
      const grant = operation.currentGrant();
      if (grant.kind !== "granted") return grant;
      this.counts.set(operation.commandId, this.dispatchCount(operation.commandId) + 1);
      if (this.counts.size > 512)
        for (const key of this.counts.keys()) {
          this.counts.delete(key);
          if (this.counts.size <= 256) break;
        }
      operation.dispatched();
      try {
        return { kind: "dispatched", result: await steps.dispatch(prepared.value) };
      } catch (error) {
        if (error instanceof PreviewDispatchRefused) return refuse(error.reason);
        // The input left and its outcome did not come back. It is not sent a second time.
        return {
          kind: "dispatched",
          result: { effect: "unknown", action: operation.action.kind, sampledAt: Date.now() },
        };
      }
    } finally {
      release();
    }
  }
}

type PendingWait = {
  wait: PreviewWait;
  results: number;
  remove: (() => void) | null;
  timer: ReturnType<typeof setTimeout>;
  settle: (outcome: PreviewWaitResult["outcome"]) => void;
};

/** One tab's condition waits. Each owns one page listener, released when the wait ends for any reason. */
export class PreviewWaits {
  private readonly pending = new Set<PendingWait>();
  private lost = false;

  constructor(private readonly report: (event: PreviewHostEvent) => void = () => {}) {}

  get listening() {
    return this.pending.size;
  }

  /**
   * `install` attaches the page listener, which calls `sample` with one truth value per condition
   * whenever the page may have changed, and resolves to the listener's removal.
   */
  register(input: {
    wait: PreviewWait;
    timeoutMs: number;
    install: (sample: (vector: readonly boolean[]) => void) => Promise<() => void>;
  }): Promise<PreviewWaitResult> {
    const { wait } = input;
    const result = Promise.withResolvers<PreviewWaitResult>();
    const answer = (outcome: PreviewWaitResult["outcome"]) =>
      result.resolve(
        v.parse(PreviewWaitResultSchema, {
          commandId: wait.commandId,
          address: wait.address,
          navigationId: wait.navigationId,
          sampledAt: Date.now(),
          outcome,
        }),
      );
    if (this.lost) {
      answer("hostUnavailable");
      return result.promise;
    }
    const entry: PendingWait = {
      wait,
      results: 0,
      remove: null,
      timer: setTimeout(() => entry.settle("timedOut"), input.timeoutMs),
      settle: (outcome) => {
        if (!this.pending.delete(entry)) return;
        clearTimeout(entry.timer);
        entry.results++;
        const installed = entry.remove !== null;
        try {
          entry.remove?.();
        } catch {
          // A listener in a document that is already gone has nothing left to release.
        }
        if (installed)
          this.report({ kind: "waitListenerRemoved", commandId: wait.commandId, outcome });
        answer(outcome);
      },
    };
    this.pending.add(entry);
    const sample = (vector: readonly boolean[]) => {
      if (!this.pending.has(entry)) return;
      this.report({
        kind: "waitSample",
        commandId: wait.commandId,
        vector: [...vector],
        listening: true,
        results: entry.results,
      });
      if (vector.length === wait.conditions.length && vector.every(Boolean))
        entry.settle("satisfied");
    };
    const early: boolean[][] = [];
    void input
      .install((vector) => (entry.remove ? sample(vector) : early.push([...vector])))
      .then(
        (remove) => {
          if (!this.pending.has(entry)) {
            remove();
            return;
          }
          entry.remove = remove;
          this.report({
            kind: "waitListenerInstalled",
            commandId: wait.commandId,
            navigationId: wait.navigationId,
          });
          for (const vector of early) sample(vector);
        },
        () => entry.settle(this.lost ? "hostUnavailable" : "navigationChanged"),
      );
    return result.promise;
  }

  /** The document these waits watched has been replaced. */
  navigationChanged() {
    for (const entry of [...this.pending]) entry.settle("navigationChanged");
  }

  /** A lost host ends every wait at once, whatever its deadline. */
  hostLost() {
    this.lost = true;
    for (const entry of [...this.pending]) entry.settle("hostUnavailable");
  }
}

type OperationRecord = {
  operationId: string;
  actor: PrincipalId;
  commandId: CommandId;
  address: PreviewAddress;
  intent: string;
  state: "admitted" | "dispatched" | "settled";
  effect: PreviewHostEffect | null;
  outcome: Promise<PreviewActOutcome>;
};
export type PreviewOperationIdentity = Pick<
  OperationRecord,
  "operationId" | "actor" | "commandId" | "address"
>;

/** The environment's record of each write it handed to a host, by the caller's own command ID. */
export class PreviewOperations {
  private readonly records = new Map<string, OperationRecord>();

  private key(actor: PrincipalId, commandId: CommandId) {
    return JSON.stringify([actor, commandId]);
  }

  /** The same caller and command ID meet the record of the first request, never a second dispatch. */
  admit(
    input: { actor: PrincipalId; commandId: CommandId; payload: PreviewAct },
    start: (identity: PreviewOperationIdentity) => Promise<PreviewActOutcome>,
  ) {
    const key = this.key(input.actor, input.commandId);
    const intent = JSON.stringify(input.payload);
    const existing = this.records.get(key);
    if (existing)
      return existing.intent === intent
        ? { kind: "duplicate" as const, outcome: existing.outcome }
        : { kind: "conflict" as const };
    const identity: PreviewOperationIdentity = {
      operationId: crypto.randomUUID(),
      actor: input.actor,
      commandId: input.commandId,
      address: input.payload.address,
    };
    const started = Promise.withResolvers<PreviewActOutcome>();
    const record: OperationRecord = {
      ...identity,
      intent,
      state: "admitted",
      effect: null,
      outcome: started.promise,
    };
    this.records.set(key, record);
    if (this.records.size > 512)
      for (const [old, entry] of this.records) {
        if (entry.state === "settled") this.records.delete(old);
        if (this.records.size <= 256) break;
      }
    start(identity).then(started.resolve, started.reject);
    return { kind: "admitted" as const, outcome: started.promise };
  }

  private original(identity: PreviewOperationIdentity) {
    const record = this.records.get(this.key(identity.actor, identity.commandId));
    return record &&
      record.operationId === identity.operationId &&
      matchesPreviewAddress(record.address, identity.address)
      ? record
      : null;
  }

  state(actor: PrincipalId, commandId: CommandId) {
    return this.records.get(this.key(actor, commandId))?.state ?? null;
  }

  markDispatched(identity: PreviewOperationIdentity) {
    const record = this.original(identity);
    if (record?.state === "admitted") record.state = "dispatched";
    return !!record;
  }

  /** A host report settles only the operation it was issued for, and only once. */
  settle(identity: PreviewOperationIdentity, effect: PreviewHostEffect) {
    const record = this.original(identity);
    if (!record) return { kind: "foreign" as const };
    if (record.state === "settled" && record.effect)
      return { kind: "repeated" as const, effect: record.effect };
    record.state = "settled";
    record.effect = effect;
    return { kind: "settled" as const, effect };
  }
}

export type PreviewActOutcome =
  | { kind: "acted"; result: PreviewActionResult }
  | Refused
  | { kind: "unsupported" }
  | { kind: "unauthorized" }
  | { kind: "conflict" };

type Caller = {
  /** Still connected or current, and still holding every permission the method needs. */
  authorized: () => boolean;
};

/**
 * A new write resolves host capability, then owner and epoch, then navigation, and leaves the
 * snapshot and element to the host, which repeats the ownership check at its dispatch point.
 */
export function actOnPreview(input: {
  previews: DevelopmentPreviews;
  operations: PreviewOperations;
  actor: PrincipalId;
  commandId: CommandId;
  payload: PreviewAct;
  owns: (control: PreviewControl) => boolean;
  caller: Caller;
}): Promise<PreviewActOutcome> {
  const { previews, operations, payload } = input;
  const refuse = (reason: PreviewRefusalReason, control?: PreviewControl): Refused => ({
    kind: "refused",
    reason,
    ...(control ? { control } : {}),
  });
  const currentGrant = (): PreviewGrant => {
    if (!input.caller.authorized()) return { kind: "unauthorized" };
    const tab = previews.read(payload.address);
    if (!tab || tab.availability !== "available") return refuse("hostUnavailable");
    if (!input.owns(tab.control) || tab.control.epoch !== payload.controlEpoch)
      return refuse("controlChanged", tab.control);
    if (!("navigationId" in tab.navigation) || tab.navigation.navigationId !== payload.navigationId)
      return refuse("navigationChanged");
    return { kind: "granted" };
  };
  const admitted = operations.admit(
    { actor: input.actor, commandId: input.commandId, payload },
    async (identity) => {
      const tab = previews.read(payload.address);
      if (!tab || tab.availability !== "available") return refuse("hostUnavailable");
      const host = previews.host(
        tab.address.host,
        tab.address.hostGeneration,
        tab.profile.profileId,
      );
      if (!host) return refuse("hostUnavailable");
      if (!host.operate) return { kind: "unsupported" };
      const grant = currentGrant();
      if (grant.kind !== "granted") return grant;
      for (const reference of previewActionElements(payload.action)) {
        if (
          !matchesPreviewAddress(reference.address, payload.address) ||
          reference.navigationId !== payload.navigationId
        )
          return refuse("navigationChanged");
        if (reference.controlEpoch !== payload.controlEpoch) return refuse("snapshotChanged");
      }
      let effect: PreviewHostEffect;
      try {
        effect = await host.operate({
          ...identity,
          navigationId: payload.navigationId,
          controlEpoch: payload.controlEpoch,
          action: payload.action,
          currentGrant,
          dispatched: () => void operations.markDispatched(identity),
        });
      } catch {
        // A dispatched action whose host failed has an unknown effect. One that never left has none.
        effect =
          operations.state(identity.actor, identity.commandId) === "dispatched"
            ? {
                kind: "dispatched",
                result: { effect: "unknown", action: payload.action.kind, sampledAt: Date.now() },
              }
            : refuse("hostUnavailable");
      }
      const settled = operations.settle(identity, effect);
      if (settled.kind === "foreign") return refuse("hostUnavailable");
      const final = settled.effect;
      return final.kind === "dispatched" ? { kind: "acted", result: final.result } : final;
    },
  );
  return admitted.kind === "conflict" ? Promise.resolve({ kind: "conflict" }) : admitted.outcome;
}

export type PreviewReadOutcome =
  | { kind: "observed"; observation: PreviewObservation }
  | { kind: "refused"; reason: "navigationChanged" | "hostUnavailable" }
  | { kind: "unsupported" }
  | { kind: "unauthorized" };

/** A sample reuses the tab's current control epoch. Only a real control change moves that. */
export async function readPreview(input: {
  previews: DevelopmentPreviews;
  payload: PreviewRead;
  caller: Caller;
  /** Puts the picture on the reader's own content stream and names it, or reports that it has none. */
  deliverScreenshot?: (image: { bytes: Uint8Array; sampledAt: number }) => ContentTransferId | null;
}): Promise<PreviewReadOutcome> {
  const { previews, payload } = input;
  const tab = previews.read(payload.address);
  if (!tab || tab.availability !== "available")
    return { kind: "refused", reason: "hostUnavailable" };
  const host = previews.host(tab.address.host, tab.address.hostGeneration, tab.profile.profileId);
  if (!host) return { kind: "refused", reason: "hostUnavailable" };
  if (!host.read) return { kind: "unsupported" };
  if (!("navigationId" in tab.navigation) || tab.navigation.navigationId !== payload.navigationId)
    return { kind: "refused", reason: "navigationChanged" };
  const parts = [...new Set(payload.parts)];
  const controlEpoch = tab.control.epoch;
  let sample: Awaited<ReturnType<PreviewOperatingHost["read"]>>;
  try {
    sample = await host.read({
      address: tab.address,
      navigationId: payload.navigationId,
      controlEpoch,
      parts,
    });
  } catch {
    return { kind: "refused", reason: "hostUnavailable" };
  }
  if (!input.caller.authorized()) return { kind: "unauthorized" };
  if (sample.kind !== "sampled") return sample;
  const unavailable = new Set(sample.unavailable);
  let screenshot: PreviewObservation["screenshot"];
  if (sample.screenshot) {
    const content = input.deliverScreenshot?.({
      bytes: sample.screenshot.bytes,
      sampledAt: sample.screenshot.capturedAt,
    });
    if (content)
      screenshot = {
        content,
        mediaType: "image/png",
        width: sample.screenshot.width,
        height: sample.screenshot.height,
        byteLength: sample.screenshot.bytes.byteLength,
        capturedAt: sample.screenshot.capturedAt,
      };
    else unavailable.add("screenshot");
  }
  return {
    kind: "observed",
    observation: v.parse(PreviewObservationSchema, {
      address: tab.address,
      navigationId: payload.navigationId,
      controlEpoch,
      sampledAt: sample.sampledAt,
      dialog: sample.dialog,
      ...(sample.text ? { text: sample.text } : {}),
      ...(sample.controls
        ? {
            controls: {
              snapshotId: sample.controls.snapshotId,
              truncated: sample.controls.truncated,
              sampledAt: sample.controls.sampledAt,
              elements: sample.controls.elements.map(({ elementId, ...element }) => ({
                ...element,
                reference: {
                  address: tab.address,
                  navigationId: payload.navigationId,
                  snapshotId: sample.controls?.snapshotId,
                  controlEpoch,
                  elementId,
                },
              })),
            },
          }
        : {}),
      ...(sample.diagnostics
        ? { diagnostics: sample.diagnostics.slice(-PREVIEW_LIMITS.maxDiagnostics) }
        : {}),
      ...(screenshot ? { screenshot } : {}),
      unavailable: parts.filter((part) => unavailable.has(part)),
    }),
  };
}

/** Every condition must hold on the named navigation. A lost host answers before the deadline. */
export async function waitForPreview(input: {
  previews: DevelopmentPreviews;
  payload: PreviewWait;
}): Promise<{ kind: "waited"; result: PreviewWaitResult } | { kind: "unsupported" }> {
  const { previews, payload } = input;
  const answer = (outcome: PreviewWaitResult["outcome"]) => ({
    kind: "waited" as const,
    result: v.parse(PreviewWaitResultSchema, {
      commandId: payload.commandId,
      address: payload.address,
      navigationId: payload.navigationId,
      sampledAt: Date.now(),
      outcome,
    }),
  });
  const tab = previews.read(payload.address);
  if (!tab || tab.availability !== "available") return answer("hostUnavailable");
  const host = previews.host(tab.address.host, tab.address.hostGeneration, tab.profile.profileId);
  if (!host) return answer("hostUnavailable");
  if (!host.wait) return { kind: "unsupported" };
  if (!("navigationId" in tab.navigation) || tab.navigation.navigationId !== payload.navigationId)
    return answer("navigationChanged");
  const gone = Promise.withResolvers<PreviewWaitResult["outcome"]>();
  const stop = previews.onChange((event) => {
    if (event.kind === "closed" && event.address.tabId === payload.address.tabId)
      gone.resolve("hostUnavailable");
    if (
      event.kind === "state" &&
      event.snapshot.address.tabId === payload.address.tabId &&
      event.snapshot.availability !== "available"
    )
      gone.resolve("hostUnavailable");
  });
  try {
    const result = await Promise.race([
      host
        .wait({
          wait: payload,
          timeoutMs: payload.timeoutMs ?? PREVIEW_LIMITS.conditionWaitTimeoutMs,
        })
        .catch(() => "hostUnavailable" as const),
      gone.promise,
    ]);
    return typeof result === "string"
      ? answer(result)
      : { kind: "waited", result: v.parse(PreviewWaitResultSchema, result) };
  } finally {
    stop();
  }
}
