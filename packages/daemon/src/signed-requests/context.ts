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
/** Follows the setting file a connection last read, and stops when the connection closes. */
export type SettingWatch = {
  close(): void;
  update(receipt: CommandReceipt): void;
};

type Of<M extends Request["method"]> = Extract<Request, { method: M }>;
export type ProtocolFeature = SessionAuthorized["features"][number];
/** One thing server.hello announces. A capability reached by minor alone has no feature name. */
export type Offer = { readonly feature?: ProtocolFeature; readonly minor: number };
export type FeatureOffer = Offer & { readonly feature: ProtocolFeature };
/** What the connection lends a route to decide whether a returned receipt may still be sent. */
export type HeldScope = {
  visibility(): string;
  allowsWorkspace(target: v.InferOutput<typeof WorkspaceTargetSchema>): boolean;
};
/** What the connection lends a route to finish a receipt the tool host accepted. */
export type ToolReceiptScope = {
  store: EnvironmentStore;
  attachmentTransfers: AttachmentTransfers;
  allowed(): boolean;
};
/**
 * What the connection has to know about a method beyond how to handle it. Every route states all
 * six. A method with none of them says `plain`.
 */
export interface RouteTraits<M extends Request["method"]> {
  /** The offer a request must have negotiated, or it is unsupported. `when` limits the rule to some payloads. */
  readonly needs: null | {
    readonly offer: FeatureOffer;
    readonly when?: (request: Of<M>) => boolean;
  };
  /**
   * On an executor's tool channel: handed to the tool host, or refused before it. The tool host
   * takes plain signed requests only, so a method with any other request body has to be refused.
   */
  readonly executorChannel: Of<M> extends SignedRequest ? "toolHost" | "refused" : "refused";
  /** What the connection still does to a receipt of this method that the tool host returned. */
  readonly toolReceipt:
    | null
    | ((request: Of<M>, receipt: CommandReceipt, scope: ToolReceiptScope) => CommandReceipt);
  /** Whether it is answered while the writer has stopped accepting commands. */
  readonly whileNotAccepting: "refused" | "served";
  /** An accepted receipt the handler returns is sent only while the returned check holds. */
  readonly returned: null | ((request: Of<M>, scope: HeldScope) => () => boolean);
  /** When a queued, accepted receipt of this method has its authority looked at again. */
  readonly recheck: "onAccessChange" | "beforeEverySend";
}
/** A method with none of the properties above. Also what an unregistered method gets. */
export const plain = {
  needs: null,
  executorChannel: "toolHost",
  toolReceipt: null,
  whileNotAccepting: "refused",
  returned: null,
  recheck: "onAccessChange",
} as const;
/** The receipt stays bound to the visibility generation it was answered under. */
export const whileVisibilityHolds = (_request: unknown, scope: HeldScope) => {
  const answered = scope.visibility();
  return () => answered === scope.visibility();
};
/**
 * What a writer gives every connection it opens. The writer builds this once, and the same
 * object serves all of its connections. A slice that has something new for handlers adds a
 * member here and one line where the writer builds the object.
 */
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
}
/**
 * What a handler may count on whoever sent the request. There are two sources: a device over a
 * thread connection, and the local owner over the command socket. Where the two do something
 * different with the same method, the difference is a member here, and each source says what it
 * does. A handler written against this type serves both.
 */
export interface SourceContext extends WriterServices {
  /** The requester. `allows` answers the way this source answers permission questions. */
  principal: LocalActor;
  /** Whether the requester holds a permission on a thread. */
  allows(thread: ThreadId, permission: PermissionItem): boolean;
  /**
   * The check to hand to code that will ask about permissions on the requester's behalf. A
   * handler builds one that reads the access store for the targets it cares about. A device
   * uses that check. The local owner's permissions are a list that names no target and is not
   * in the access store, so for it the list answers and the handler's check is not used.
   */
  scopedTo(check: LocalActor["allows"]): LocalActor["allows"];
  /** Whose executor instances the requester acts on: a device's owner, or the local owner itself. */
  owner: import("@kraka/protocol").PrincipalId;
  /**
   * The requester's session, when the source has one that can end while a request is under way.
   * A device's thread connection has one. The local owner's socket and an identity port's
   * control session give none: no method they hand to a handler starts a flow that lasts as
   * long as a session, and both answer permission questions themselves (see `scopedTo`), so no
   * handler's check asks them whether a session still stands.
   */
  loginSession?: import("../executor/instance-login").LoginSession;
  /**
   * Whether the requester may use a feature. A device may use what its session negotiated. The
   * local owner negotiates nothing and may use every feature its methods ask about.
   */
  has(feature: ProtocolFeature): boolean;
  /** False once the requester can no longer be answered. */
  active(): boolean;
  /** Lets the source send what was queued for it. */
  wake(): void;
  /** The request ended in an error of the program, not in a receipt. */
  failed(commandId: CommandId): void;
  /** Answers with a receipt that fits one frame. */
  answer(receipt: CommandReceipt): void;
  /** Answers with a receipt that may be larger than one frame. */
  answerLarge(receipt: CommandReceipt): void;
  /**
   * Answers with a receipt that stays held to `allowed` until it is sent. A device connection
   * looks at `allowed` again while the receipt is queued. The local owner is answered at once.
   */
  disclose(receipt: CommandReceipt, allowed: () => boolean): void;
  /**
   * Answers a command whose permission is asked once more before the receipt leaves. For a
   * device an accepted receipt goes out, held to `held`, only if `allowed` still holds, and is
   * answered as not found otherwise; a rejection goes out as it is. The local owner's
   * permissions cannot change while a request is under way, so it gets the receipt as it is.
   */
  settle(receipt: CommandReceipt, allowed: () => boolean, held?: () => boolean): void;
  /** Follows the setting a receipt reads back, to tell the requester when its file changes. */
  watch: Pick<SettingWatch, "update">;
  /**
   * A project this source just registered. Whether the access store learns of it now is the
   * source's to say. A thread connection and the local owner leave it: the access store gives a
   * project its row at the first permission question about it, and the local owner is not in
   * the access store at all.
   */
  projectRegistered(id: import("@kraka/protocol").ProjectId): void;
}
/** A handler for a method that any source may send. */
export type SourceHandler<M extends Request["method"]> = (
  request: Extract<Request, { method: M }>,
  context: SourceContext,
) => CommandReceipt | null | void;
/** What a device's thread connection adds, for handlers of methods only a device sends. */
export interface RequestContext extends SourceContext {
  /** The device's session. A login flow lasts as long as it does. */
  loginSession: import("../executor/instance-login").LoginSession;
  quotaViews: Map<string, () => void>;
  allowsEnvironmentView(): boolean;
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
