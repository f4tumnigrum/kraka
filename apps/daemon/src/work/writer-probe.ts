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

export type SettingIngress =
  | Extract<SignedRequest, { method: "settings.read" }>
  | InboundSettingWrite;

export interface WriterProbe {
  locked(): void;
  opened(store: EnvironmentStore): void;
  beforeDispatch(thread: ThreadId): Promise<void> | void;
  update(event: ReplayTurnUpdate): void;
  committed(request: SignedRequest, receipt: CommandReceipt): void | "disconnect";
  threadCommand(request: SignedRequest, store: EnvironmentStore): CommandReceipt | null;
  inspectPage(page: SubscriptionPage): SubscriptionPage;
  beforeTodo(id: CommandId, proceed: () => void): void;
  beforeInputReceipt(request: SignedRequest, receipt: CommandReceipt, deliver: () => void): void;
  settingReply(request: SettingIngress, execute: () => CommandReceipt): CommandReceipt;

  browserFixture?: (path: string) => Response | null;
  observeFrame?: (epoch: string, wire: WireMessage) => void;

  capture?: CaptureHook;
  preparation?: PreparationHook;
  gitProcess?: (directory: string, granularity: "branch" | "detailed") => void;
  checkoutMove?: MoveBarrier;
  usageCommitted?: (thread: ThreadId, round: RoundId) => void;
}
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
const everyPoint: Exclude<keyof WriterProbe, (typeof points)[number]> extends never ? true : never =
  true;

export function writerProbe(given: GivenProbe = {}): WriterProbe {
  const probe: WriterProbe = { ...silent };
  for (const point of everyPoint && points) {
    const hook = given[point];
    if (hook !== undefined) Object.assign(probe, { [point]: hook });
  }
  return probe;
}
