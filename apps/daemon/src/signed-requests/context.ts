import type {
  CommandId,
  CommandReceipt,
  FlowPeer,
  InboundSettingWrite,
  PermissionItem,
  PrivateSecretRequest,
  SessionAuthorized,
  SignedRequest,
  ThreadId,
} from "@kraka/protocol";
import type { EnvironmentStore, LocalActor, StopCommand } from "@kraka/environment";
import type { WorkspaceTargetSchema } from "@kraka/protocol";
import type * as v from "valibot";
import type { openAccessHost } from "../connection/access";
import type { ThreadSubscriptions } from "../connection/thread-subscriptions";
import type { GitStatusSubscriptions } from "../connection/git-status-subscriptions";
import type { WriterProbe } from "../work/writer-probe";
import type { LocalDiffService } from "@kraka/environment";
import type { AttachmentTransfers } from "../connection/attachment-transfers";
export type Request = SignedRequest | InboundSettingWrite | PrivateSecretRequest;
export type Handler<M extends Request["method"]> = (
  request: Extract<Request, { method: M }>,
  context: RequestContext,
) => CommandReceipt | null | void;
export type SettingWatch = {
  close(): void;
  update(receipt: CommandReceipt): void;
};

type Of<M extends Request["method"]> = Extract<Request, { method: M }>;
export type ProtocolFeature = SessionAuthorized["features"][number];
export type Offer = { readonly feature?: ProtocolFeature; readonly minor: number };
export type FeatureOffer = Offer & { readonly feature: ProtocolFeature };
export type HeldScope = {
  visibility(): string;
  allowsWorkspace(target: v.InferOutput<typeof WorkspaceTargetSchema>): boolean;
};
export type ToolReceiptScope = {
  store: EnvironmentStore;
  attachmentTransfers: AttachmentTransfers;
  allowed(): boolean;
};
export interface RouteTraits<M extends Request["method"]> {
  readonly needs: null | {
    readonly offer: FeatureOffer;
    readonly when?: (request: Of<M>) => boolean;
  };
  readonly executorChannel: Of<M> extends SignedRequest ? "toolHost" | "refused" : "refused";
  readonly toolReceipt:
    | null
    | ((request: Of<M>, receipt: CommandReceipt, scope: ToolReceiptScope) => CommandReceipt);
  readonly whileNotAccepting: "refused" | "served";
  readonly returned: null | ((request: Of<M>, scope: HeldScope) => () => boolean);
  readonly recheck: "onAccessChange" | "beforeEverySend";
}
export const plain = {
  needs: null,
  executorChannel: "toolHost",
  toolReceipt: null,
  whileNotAccepting: "refused",
  returned: null,
  recheck: "onAccessChange",
} as const;
export const whileVisibilityHolds = (_request: unknown, scope: HeldScope) => {
  const answered = scope.visibility();
  return () => answered === scope.visibility();
};
export interface WriterServices {
  store: EnvironmentStore;
  host: Awaited<ReturnType<typeof openAccessHost>>;
  executors: import("../executor/executor-instances").ExecutorInstances;
  accountQuota: import("../executor/account-quota").AccountQuota;
  previewHosts: import("../preview/preview-host").PreviewHostManager;
  portDiscovery: import("../preview/port-discovery").DevelopmentPortDiscovery;
  schedule(thread: ThreadId, command: CommandId): void;
  sendInput(
    actor: LocalActor,
    req: Extract<SignedRequest, { method: "input.send" }>,
  ): Promise<CommandReceipt>;
  startThread: (
    actor: LocalActor,
    req: Extract<SignedRequest, { method: "thread.start" }>,
  ) => Promise<CommandReceipt>;
  stopCommand(actor: LocalActor, cmd: StopCommand): CommandReceipt;
  steerCommand(
    actor: LocalActor,
    cmd: Extract<SignedRequest, { method: "input.steer" }>,
  ): CommandReceipt;
  upgradeEnvironment?: (
    actor: LocalActor,
    request: Extract<SignedRequest, { method: "environment.upgrade" }>,
  ) => Promise<CommandReceipt>;
  accepting(): boolean;
  probe: WriterProbe;
  liveContent?: import("../connection/live-content").LiveContent;
  threadModes?: import("../executor/mode-endpoints").ThreadModes;
}
export interface SourceContext extends WriterServices {
  principal: LocalActor;
  allows(thread: ThreadId, permission: PermissionItem): boolean;
  scopedTo(check: LocalActor["allows"]): LocalActor["allows"];
  owner: import("@kraka/protocol").PrincipalId;
  loginSession?: import("../executor/instance-login").LoginSession;
  has(feature: ProtocolFeature): boolean;
  active(): boolean;
  wake(): void;
  failed(commandId: CommandId): void;
  answer(receipt: CommandReceipt): void;
  answerLarge(receipt: CommandReceipt): void;
  disclose(receipt: CommandReceipt, allowed: () => boolean): void;
  settle(receipt: CommandReceipt, allowed: () => boolean, held?: () => boolean): void;
  watch: Pick<SettingWatch, "update">;
  projectRegistered(id: import("@kraka/protocol").ProjectId): void;
}
export type SourceHandler<M extends Request["method"]> = (
  request: Extract<Request, { method: M }>,
  context: SourceContext,
) => CommandReceipt | null | void;
export interface RequestContext extends SourceContext {
  loginSession: import("../executor/instance-login").LoginSession;
  quotaViews: Map<string, () => void>;
  allowsEnvironmentView(): boolean;
  allowsSomewhere(permission: PermissionItem): boolean;
  quotaSignal(): AbortSignal;
  deviceId: Extract<SessionAuthorized["signer"], { kind: "device" }>["deviceId"];
  session: SessionAuthorized;
  subs: ThreadSubscriptions;
  gitStatus: GitStatusSubscriptions;
  peer: FlowPeer;
  attachmentTransfers: AttachmentTransfers;
  diffService: LocalDiffService;
  visibility(): string;
  disclosures: Map<CommandId, { stream: number | undefined; allowed: () => boolean }>;
  watch: SettingWatch;
}
