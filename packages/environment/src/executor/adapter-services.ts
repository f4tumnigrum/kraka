// The services an adapter can be asked for: on an instance before any session exists, or on a
// session. Each is a request under one capability.
import type {
  AdapterFamily,
  CommandId,
  DeliveryId,
  EnvironmentSessionId,
  HandoffContext,
  NativeRootTurnId,
  NativeSessionId,
  ObjectVersion,
  ProjectId,
  WritingTask,
} from "@kraka/protocol";
import type {
  AdapterInstance,
  AdapterCapability,
  ActionPermit,
  CredentialBinding,
  Readiness,
  SessionSetup,
  AdapterJsonValue,
} from "./adapter-types";

type Service<C extends AdapterCapability, R extends { kind: string }> = {
  kind: "service";
  capability: C;
  deliveryId: DeliveryId;
  request: R;
};
export type LoginObserver = {
  signal: AbortSignal;
  authorize: (action?: "cancel") => boolean;
  completed: (nativeLoginId: string, success: boolean) => void;
  disconnected: () => void;
  track: (closed: Promise<void>) => void;
};
/** Lists a project's native sessions, or pages one session's visible messages. No coding attempt or new native session is involved. */
export type NativeDiscoveryRequest = {
  kind: "discover";
  instance: AdapterInstance;
  credentialVersion: ObjectVersion | null;
  projectId: ProjectId;
  canonicalDirectory: string;
  /** Opaque to the caller and scoped to this instance, directory and session. */
  cursor: string | null;
  /** Null lists sessions. A native ID pages that session's visible messages. */
  session: NativeSessionId | null;
};
export type NativeDiscoveredSession = {
  nativeSessionId: NativeSessionId;
  /** The working directory the native record names. */
  directory: string;
  /** The physical file or account-scoped store the record was read from. */
  historySource: string;
  title: string | null;
  createdAt: number | null;
  updatedAt: number | null;
};
export type NativeDiscoveredMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number | null;
};
type DiscoveryCounts = {
  /** The opaque account identity the native records were read under. */
  account: string;
  /** Records that could not be decoded. Their identity is never invented. */
  skipped: number;
  scannedBytes: number;
  next: string | null;
};
/** Distinct from the session-scoped history rows returned by a native action. */
export type NativeDiscoveryPage =
  | ({ kind: "sessions"; sessions: readonly NativeDiscoveredSession[] } & DiscoveryCounts)
  | ({
      kind: "messages";
      session: NativeDiscoveredSession;
      messages: readonly NativeDiscoveredMessage[];
    } & DiscoveryCounts);
/**
 * Every service an adapter can be asked for, by its capability: the request, and the result of
 * a service that needs no session. A service with `instance` can be invoked on an instance
 * before any coding session exists. One entry here is all a new service takes.
 */
type Services = {
  readHistory: { request: NativeDiscoveryRequest; instance: NativeDiscoveryPage };
  startLogin: {
    request:
      | { kind: "login"; flow: LoginFlow; observer: LoginObserver }
      | { kind: "cancelLogin"; flow: LoginFlow; nativeLoginId: string };
    instance: LoginResult;
  };
  checkAuthentication: {
    request: { kind: "checkAuthentication"; authorize?: () => boolean };
    instance: AuthenticationResult;
  };
  listModels: {
    request: {
      kind: "listModels";
      verifiedAccount?: {
        expectedAccount: string;
        authorize: () => boolean;
        authenticationPermit: ActionPermit<AdapterFamily, "checkAuthentication">;
      };
    };
    instance: ModelCatalog;
  };
  generateText: {
    request: {
      kind: "generateText";
      prompt: string;
      /** The purpose the text is for. The adapter must not fall back to a session's model. */
      task: WritingTask;
      model: SessionSetup["model"];
    };
    instance: { text: string };
  };
  reportQuota: {
    request: { kind: "quota"; signal?: AbortSignal };
    instance: {
      account: string;
      mode: "full" | "partial";
      windows: import("@kraka/protocol").QuotaWindow[];
    };
  };
  changeModel: { request: { kind: "changeModel"; model: SessionSetup["model"] } };
  setModelOptions: {
    request: { kind: "setModelOptions"; options: SessionSetup["model"]["options"] };
  };
  reportTokenUsage: { request: { kind: "usage"; scope: "round" | "session" } };
  reportCost: { request: { kind: "cost"; scope: "round" | "session" } };
  compactContext: {
    request: {
      kind: "compact";
      instructions: string | null;
      threadId?: import("@kraka/protocol").ThreadId;
    };
  };
  startSession: {
    request: {
      kind: "handoff";
      entries?: readonly import("@kraka/protocol").HandoffEntry[];
    } & HandoffContext;
  };
  provideTools: {
    request: {
      kind: "provideTools";
      tools: readonly { name: string; configuration: AdapterJsonValue }[];
    };
  };
  stopRound: {
    request: {
      kind: "stopChild";
      childId: NativeRootTurnId;
      /** The run the caller selected. A different live run of the same task is refused. */
      run?: string;
    };
  };
};
export type ServiceCommand = {
  [C in keyof Services]: Service<C, Services[C]["request"]>;
}[keyof Services];
/** The services that need no session: the ones whose entry states a result. */
type InstanceCapability = {
  [C in keyof Services]: Services[C] extends { instance: unknown } ? C : never;
}[keyof Services];
export type ServiceRequest = ServiceCommand["request"];
export type InstanceServiceCommand = Extract<ServiceCommand, { capability: InstanceCapability }>;
type InstanceResults = {
  [C in InstanceCapability]: Services[C] extends { instance: infer Result } ? Result : never;
};
export type InstanceServiceResult<C extends InstanceServiceCommand> = {
  kind: "service";
  result: InstanceResults[C["capability"]];
};
export type LoginFlow = {
  flowId: CommandId;
  instanceId: AdapterInstance["instanceId"];
  credential: CredentialBinding | null;
  ownerSessionId: EnvironmentSessionId;
  expiresAt: number;
  configVersion: ObjectVersion;
  expectedAccount: string;
  interaction: import("@kraka/protocol").LoginInteraction["kind"];
};
export type LoginStatus =
  | import("@kraka/protocol").LoginInteraction
  | { kind: "verifying" }
  | { kind: "authenticated"; account: string }
  | { kind: "failed"; reason: string }
  | { kind: "cancelled" | "expired" };
/** Interaction details belong only to the initiating device session. A callback still requires account verification. */
export type LoginResult = LoginFlow & { nativeLoginId: string; status: LoginStatus };
export type AuthenticationResult = { status: Readiness; account: string | null };
export type ModelOption =
  | { kind: "enum"; values: readonly string[] }
  | { kind: "boolean" | "number" | "string" };
export type ModelCatalog = {
  checkedAt: number;
  models: readonly {
    id: string;
    displayName: string;
    slug: string;
    isDefault: boolean;
    unavailableReason?: string | undefined;
    options: Readonly<Record<string, ModelOption>>;
  }[];
};
