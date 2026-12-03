import type {
  ListReading,
  PendingInput,
  SessionSnapshot,
  ThreadCache,
  ToolActivityView,
} from "@kraka/client-runtime";
import type {
  AttachmentReference,
  AttachmentTarget,
  CommandReceipt,
  ControlMessage,
  EarlierSettledPage,
  EnvironmentId,
  EnvironmentIdentity,
  GitStatus,
  InputContent,
  PairingInviteId,
  PairingPending,
  PermissionItem,
  ProjectId,
  RoundLiveFrame,
  SecretTarget,
  SignedRequest,
  ThreadId,
  UploadedAttachment,
} from "@kraka/protocol";
import type { Readable } from "../contract";

export type LinkMethod = SignedRequest["method"];

export type LinkPayload<M extends LinkMethod> = Extract<SignedRequest, { method: M }>["payload"];

export interface LinkEnvironment {
  readonly id: EnvironmentId;
}

export interface LinkStart {
  readonly phase: "starting" | "failed";
  readonly detail: string | null;
}

export interface LinkDevice {
  readonly deviceId: string;
  readonly label: string | null;
  readonly keyExpiresAt: number | null;
  readonly environmentWide: boolean;
}

export interface LinkState {
  readonly session: SessionSnapshot;
  readonly environment: LinkEnvironment | null;
  readonly identity?: EnvironmentIdentity | null;
  readonly local: boolean;
  readonly permissions: readonly PermissionItem[];
  readonly project: ProjectId | null;
  readonly reconnecting: boolean;
  readonly pairing: PairingPending | null;
  readonly start?: LinkStart | null;
  readonly device?: LinkDevice | null;
}

export type ScopeProblem =
  | {
      readonly kind: "reset";
      readonly reason: Extract<ControlMessage, { kind: "subscription.reset" }>["reason"];
    }
  | {
      readonly kind: "ended";
      readonly reason: Extract<ControlMessage, { kind: "subscription.ended" }>["reason"];
    }
  | { readonly kind: "refused"; readonly receipt: CommandReceipt };

export type ScopePhase = "opening" | "current" | "stale" | "refused";

export interface ScopeState {
  readonly phase: ScopePhase;
  readonly permissions: readonly PermissionItem[];
  readonly problem: ScopeProblem | null;
}

export interface ListFeed {
  readonly reading: Readable<ListReading | null>;
  readonly scope: Readable<ScopeState>;
  readonly earlier: Readable<readonly EarlierSettledPage[]>;
  readonly readEarlier: () => Promise<boolean>;
  readonly close: () => void;
}

export interface ReturnedInput {
  readonly revision: string;
  readonly content: InputContent;
}

export interface InputQueue {
  readonly pending: readonly PendingInput[];
  readonly returned: readonly ReturnedInput[];
}

export interface ThreadFeed {
  readonly cache: Readable<ThreadCache>;
  readonly scope: Readable<ScopeState>;
  readonly inputs: Readable<InputQueue>;
  readonly older: () => Promise<boolean>;
  readonly markRead: () => Promise<CommandReceipt>;
  readonly close: () => void;
}

export type QueueEdit = LinkPayload<"input.editQueued">;

export type GitWatch = LinkPayload<"git.readStatus">;

export type ActivityItem = LinkPayload<"tool.readActivity">["itemId"];

export interface AttachmentUpload {
  readonly attachmentId: AttachmentReference["id"];
  readonly target: AttachmentTarget;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

export interface PairingInvite {
  readonly identity: EnvironmentIdentity;
  readonly projectId: ProjectId | null;
  readonly inviteId: PairingInviteId;
}

export type PairingStep =
  | { readonly stage: "identify"; readonly invite: PairingInvite | null }
  | { readonly stage: "request"; readonly invite: PairingInvite | null }
  | {
      readonly stage: "approve";
      readonly waiting: boolean;
      readonly pending: PairingPending | null;
    };

export interface LinkPairing {
  readonly step: Readable<PairingStep | null>;
  readonly offer: (link: string) => boolean;
  readonly proceed: (label?: string | null) => Promise<void>;
  readonly cancel: () => void;
  readonly restart: () => Promise<void>;
}

export interface EnvironmentLink {
  readonly state: Readable<LinkState>;
  readonly pairing: LinkPairing;
  readonly rpc: <M extends LinkMethod>(
    method: M,
    payload: LinkPayload<M>,
  ) => Promise<CommandReceipt>;
  readonly openList: (projectId: ProjectId | null) => ListFeed;
  readonly openThread: (threadId: ThreadId) => ThreadFeed;
  readonly readActivity: (threadId: ThreadId, itemId: ActivityItem) => Promise<ToolActivityView>;
  readonly sendInput: (threadId: ThreadId, content: InputContent) => Promise<void>;
  readonly recoverInput: (threadId: ThreadId, revision: string) => Promise<InputContent>;
  readonly editQueued: (edit: QueueEdit) => Promise<CommandReceipt>;
  readonly submitSecret: (target: SecretTarget, secret: string | null) => Promise<CommandReceipt>;
  readonly uploadAttachment: (upload: AttachmentUpload) => Promise<UploadedAttachment>;
  readonly watchGit: (
    watch: GitWatch,
    listener: (status: GitStatus) => void,
    problem: (receipt: CommandReceipt) => void,
  ) => () => void;
  readonly notices: (listener: (message: ControlMessage) => void) => () => void;
  readonly live: (listener: (frame: RoundLiveFrame) => void) => () => void;
  readonly retry: () => void;
  readonly forgetDevice?: () => Promise<boolean>;
  readonly close: () => void;
}
