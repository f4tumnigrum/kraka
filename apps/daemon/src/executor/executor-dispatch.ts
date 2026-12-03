import type {
  AttemptId,
  DeliveryId,
  ExecutorTurnUpdate,
  NativeRootTurnId,
  NativeSessionId,
  PermissionMode,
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
  turnReasoning,
} from "@kraka/environment";
import type { LiveContent } from "../connection/live-content";
import type { AccountQuota } from "./account-quota";
import type { ActiveSteers } from "./durable-replay";
import type { ExecutorSelection } from "./executor-instances";
import type { ExecutorToolHost } from "./executor-tool-host";
import type { ActiveModes } from "./mode-endpoints";

export type PreparedSession = {
  opened: Awaited<ReturnType<ExecutorDriver["open"]>>;
  installed?: true;
};

export type DispatchWriter = {
  readonly store: EnvironmentStore;
  readonly signal: AbortSignal;
  readonly stops: OrdinaryStops;
  readonly steers: ActiveSteers;
  readonly now: (() => number) | undefined;
  readonly quota: AccountQuota | undefined;
  readonly usageCommitted: ((thread: ThreadId, round: RoundId) => void) | undefined;
  readonly toolHost: ExecutorToolHost | undefined;
  readonly liveContent?: LiveContent | undefined;
  readonly modes?: ActiveModes | undefined;
};

export type DispatchRequest = DispatchWriter & {
  readonly round: Round;
  readonly selection: ExecutorSelection;
  readonly isCurrent: () => boolean;
  readonly emit: (update: ExecutorTurnUpdate) => void;
  readonly prepared?: PreparedSession | undefined;
  readonly resumed?: ExecutorSession | undefined;
};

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
  readonly modes: ActiveModes | undefined;
  requested: PermissionMode | null;
  revokeTools: (() => void) | undefined;
};

export type Dispatch = {
  readonly store: EnvironmentStore;
  readonly round: Round;
  readonly selection: ExecutorSelection;
  readonly session: ExecutorSession;
  readonly binding: ThreadSessionBinding;
  readonly sessionId: NativeSessionId;
  readonly ids: { readonly roundId: RoundId; readonly attemptId: AttemptId };
  readonly ticket: { readonly attemptId: AttemptId; readonly deliveryId: DeliveryId };
  readonly content: ReturnType<typeof turnContent>;
  readonly reasoning: ReturnType<typeof turnReasoning>;
  readonly todos: ReturnType<ExecutorSession["todos"]>;
  readonly childSession: ReturnType<EnvironmentStore["services"]["childTransfers"]["byRound"]>;
  readonly live: Live;
  readonly quota: AccountQuota | undefined;
  readonly isCurrent: () => boolean;
  readonly now: () => number;
  readonly emit: (update: ExecutorTurnUpdate) => void;
  readonly report: (event: RoundReport) => void;
  readonly fail: (reason: string, message: string | null, resetAt?: number | null) => void;
  readonly usageCommitted: ((thread: ThreadId, round: RoundId) => void) | undefined;
  readonly liveContent: LiveContent | undefined;

  root: NativeRootTurnId | null;
};

export type EventKind = AdapterEventPayload["kind"];
export type EventOf<K extends EventKind> = Extract<AdapterEventPayload, { kind: K }>;
export type EventOutcome = "ended" | void;
export type EventHandler<K extends EventKind> = (
  dispatch: Dispatch,
  payload: EventOf<K>,
  event: AdapterEventEnvelope,
) => EventOutcome | Promise<EventOutcome>;

export const foreignEvent = () => new Error("Foreign executor event");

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
