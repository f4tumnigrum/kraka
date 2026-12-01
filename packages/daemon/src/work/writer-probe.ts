import type { CaptureHook, EnvironmentStore, PreparationHook } from "@kraka/environment";
import type {
  CommandId,
  CommandReceipt,
  InboundSettingWrite,
  ReplayTurnUpdate,
  RoundId,
  SignedRequest,
  SubscriptionPage,
  ThreadId,
  WireMessage,
} from "@kraka/protocol";
import type { MoveBarrier } from "./checkout-moves";

/** A setting request as it reaches its handler: a read, or a write whose payload is parsed. */
export type SettingIngress =
  | Extract<SignedRequest, { method: "settings.read" }>
  | InboundSettingWrite;

/**
 * Points where a test may watch or hold a writer.
 *
 * A probe belongs to one writer, not to the process. Its hooks close over that writer's state
 * directory, its channels and its barriers, and one process can run several writers. So a probe
 * is handed to a writer when it starts and is never installed globally.
 *
 * The product starts a writer without a probe. A test that has to hold one more step adds a
 * method here and a call at that step; nothing else that carries the probe changes.
 */
export interface WriterProbe {
  // Called by the daemon at a fixed point. Each has a silent form that does what the daemon
  // does when no test is watching.
  /** The writer holds its lock and has not opened the store yet. */
  locked(): void;
  /** The store is open and no service has been built on it. */
  opened(store: EnvironmentStore): void;
  /** A thread's dispatch is about to start. It starts when this settles. */
  beforeDispatch(thread: ThreadId): Promise<void> | void;
  /** A replay turn produced an update. */
  update(event: ReplayTurnUpdate): void;
  /** A local command has its receipt. "disconnect" closes the socket instead of answering. */
  committed(request: SignedRequest, receipt: CommandReceipt): void | "disconnect";
  /** An input was permitted. A receipt returned here is the answer and the input goes no further. */
  threadCommand(request: SignedRequest, store: EnvironmentStore): CommandReceipt | null;
  /** A subscription page is about to be sent. What is returned is sent. */
  inspectPage(page: SubscriptionPage): SubscriptionPage;
  /** A todo answer or decision arrived. It is applied when `proceed` is called. */
  beforeTodo(id: CommandId, proceed: () => void): void;
  /** An input has its receipt. The receipt is sent when `deliver` is called. */
  beforeInputReceipt(request: SignedRequest, receipt: CommandReceipt, deliver: () => void): void;
  /** A setting command arrived. What is returned is the receipt; `execute` runs the command. */
  settingReply(request: SettingIngress, execute: () => CommandReceipt): CommandReceipt;

  // Present or absent changes what the writer serves, so these have no silent form.
  /** Pages the writer serves from its own origin. Setting it also admits that origin to /ws. */
  browserFixture?: (path: string) => Response | null;
  /** Every frame a thread socket sent. Setting it puts a wrapper around the socket's write. */
  observeFrame?: (epoch: string, wire: WireMessage) => void;

  // Handed on as given to code that decides for itself what absence means.
  /** Becomes the store's capture hook. */
  capture?: CaptureHook;
  /** Passed to every worktree preparation. */
  preparation?: PreparationHook;
  /** Passed to the Git status cache, which calls it for each Git process it starts. */
  gitProcess?: (directory: string, granularity: "branch" | "detailed") => void;
  /** Passed to the checkout move driver. */
  checkoutMove?: MoveBarrier;
  /** Passed to the executor dispatch, which calls it when a round's usage is committed. */
  usageCommitted?: (thread: ThreadId, round: RoundId) => void;
}
/** What a caller may give: any of the points, and `undefined` counts as not given. */
export type GivenProbe = { readonly [K in keyof WriterProbe]?: WriterProbe[K] | undefined };

const silent = {
  locked() {},
  opened() {},
  beforeDispatch() {},
  update() {},
  committed() {},
  threadCommand: () => null,
  inspectPage: (page) => page,
  beforeTodo: (_id, proceed) => proceed(),
  beforeInputReceipt: (_request, _receipt, deliver) => deliver(),
  settingReply: (_request, execute) => execute(),
} satisfies WriterProbe;

const points = [
  "locked",
  "opened",
  "beforeDispatch",
  "update",
  "committed",
  "threadCommand",
  "inspectPage",
  "beforeTodo",
  "beforeInputReceipt",
  "settingReply",
  "browserFixture",
  "observeFrame",
  "capture",
  "preparation",
  "gitProcess",
  "checkoutMove",
  "usageCommitted",
] as const satisfies readonly (keyof WriterProbe)[];
// Fails to compile when a point is added to the interface and not to the list above.
const everyPoint: Exclude<keyof WriterProbe, (typeof points)[number]> extends never ? true : never =
  true;

/** The probe a writer runs with: the given points, and the silent form of the rest. */
export function writerProbe(given: GivenProbe = {}): WriterProbe {
  const probe: WriterProbe = { ...silent };
  for (const point of everyPoint && points) {
    const hook = given[point];
    if (hook !== undefined) Object.assign(probe, { [point]: hook });
  }
  return probe;
}
