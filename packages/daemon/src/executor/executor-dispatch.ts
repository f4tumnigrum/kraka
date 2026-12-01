import type {
  AttemptId,
  DeliveryId,
  ExecutorTurnUpdate,
  NativeRootTurnId,
  NativeSessionId,
  Round,
  RoundId,
  ThreadId,
} from "@kraka/protocol";
import type {
  AdapterAttachment,
  AdapterEventEnvelope,
  AdapterEventPayload,
  EnvironmentStore,
  ExecutorDriver,
  ExecutorSession,
  FrozenDelivery,
  OrdinaryStops,
  RoundReport,
  ThreadSessionBinding,
  turnContent,
} from "@kraka/environment";
import type { AccountQuota } from "./account-quota";
import type { ActiveSteers } from "./durable-replay";
import type { ExecutorSelection } from "./executor-instances";
import type { ExecutorToolHost } from "./executor-tool-host";

/**
 * A session opened ahead of its dispatch, as resumeBinding returns it. `installed` says the
 * session already carries the attempt: its binding is saved and nothing is installed again.
 */
export type PreparedSession = {
  opened: Awaited<ReturnType<ExecutorDriver["open"]>>;
  installed?: true;
};

/**
 * The part of a dispatch that is the same for every round a writer runs. The writer builds it
 * once, when its work starts.
 */
export type DispatchWriter = {
  readonly store: EnvironmentStore;
  /** Aborted when the writer stops its work. */
  readonly signal: AbortSignal;
  readonly stops: OrdinaryStops;
  readonly steers: ActiveSteers;
  /** The clock usage and quota are recorded by. Date.now when the writer gives none. */
  readonly now: (() => number) | undefined;
  readonly quota: AccountQuota | undefined;
  readonly usageCommitted: ((thread: ThreadId, round: RoundId) => void) | undefined;
  readonly toolHost: ExecutorToolHost | undefined;
};

/** What dispatchExecutor is given: the writer's part, and what belongs to this one round. */
export type DispatchRequest = DispatchWriter & {
  /** The round to run, as it is when the dispatch begins. */
  readonly round: Round;
  readonly selection: ExecutorSelection;
  /** False once the instance was probed again and the selection is no longer its current one. */
  readonly isCurrent: () => boolean;
  readonly emit: (update: ExecutorTurnUpdate) => void;
  /** A session already opened for the round. Without one the dispatch opens its own. */
  readonly prepared?: PreparedSession | undefined;
  /**
   * A session resumed on the service that still runs this attempt's root. The same attempt and
   * delivery continue on it: nothing is claimed and no input is written again.
   */
  readonly resumed?: ExecutorSession | undefined;
};

/** The bound session of one dispatch, and where its endpoints are kept. */
export type Live = {
  readonly store: EnvironmentStore;
  readonly session: ExecutorSession;
  readonly selection: ExecutorSelection;
  readonly binding: ThreadSessionBinding;
  readonly threadId: ThreadId;
  readonly roundId: RoundId;
  readonly attemptId: AttemptId;
  readonly stops: OrdinaryStops;
  readonly steers: ActiveSteers;
  readonly isCurrent: () => boolean;
  readonly signal: AbortSignal;
  /** Takes the tool grant back. Unset until tools are installed, and when no host installs any. */
  revokeTools: (() => void) | undefined;
};

/** What every event handler of one dispatch works with. */
export type Dispatch = {
  // Fixed from the moment the session is bound until the dispatch ends.
  readonly store: EnvironmentStore;
  /** The round as it was when the dispatch began. */
  readonly round: Round;
  readonly selection: ExecutorSelection;
  readonly session: ExecutorSession;
  readonly binding: ThreadSessionBinding;
  readonly sessionId: NativeSessionId;
  readonly ids: { readonly roundId: RoundId; readonly attemptId: AttemptId };
  readonly ticket: { readonly attemptId: AttemptId; readonly deliveryId: DeliveryId };
  readonly content: ReturnType<typeof turnContent>;
  readonly todos: ReturnType<ExecutorSession["todos"]>;
  /** The delegation this round is the child of, when it is one. */
  readonly childSession: ReturnType<EnvironmentStore["services"]["childTransfers"]["byRound"]>;
  /** What is put up for the session while it runs, and taken away at the end. */
  readonly live: Live;
  readonly quota: AccountQuota | undefined;
  readonly isCurrent: () => boolean;
  readonly now: () => number;
  readonly emit: (update: ExecutorTurnUpdate) => void;
  /** Records evidence against the delivery as it was frozen. Throws when the store refuses it. */
  readonly report: (event: RoundReport) => void;
  /** Ends the attempt as failed: sets its phase and emits executor.failed. */
  readonly fail: (reason: string, message: string | null, resetAt?: number | null) => void;
  readonly usageCommitted: ((thread: ThreadId, round: RoundId) => void) | undefined;

  // Learned from the stream.
  /** The native root of this attempt. Null until roundStarted names it. */
  root: NativeRootTurnId | null;
};

export type EventKind = AdapterEventPayload["kind"];
export type EventOf<K extends EventKind> = Extract<AdapterEventPayload, { kind: K }>;
/** "ended": the dispatch is over and the loop returns. Nothing: the next event is read. */
export type EventOutcome = "ended" | void;
export type EventHandler<K extends EventKind> = (
  dispatch: Dispatch,
  payload: EventOf<K>,
  /** The envelope the payload came in. Activity and usage records keep its identity. */
  event: AdapterEventEnvelope,
) => EventOutcome | Promise<EventOutcome>;

/** An event that is not this session's or not this attempt's. It fails the dispatch. */
export const foreignEvent = () => new Error("Foreign executor event");

/** Where each claimed attachment of a message is stored, with the digest recorded at its upload. */
export function attachmentCarriers(
  store: EnvironmentStore,
  threadId: Round["threadId"],
  attachments: FrozenDelivery["input"]["attachments"],
): AdapterAttachment[] | null {
  const carriers: AdapterAttachment[] = [];
  for (const reference of attachments) {
    const saved = store.services.attachments.read(reference, threadId);
    if (!saved) return null;
    const { mediaType, byteLength, digest } = saved.attachment;
    carriers.push({ reference, path: saved.path, mediaType, byteLength, digest });
  }
  return carriers;
}
