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
export type NativeDiscoveryRequest = {
  kind: "discover";
  instance: AdapterInstance;
  credentialVersion: ObjectVersion | null;
  projectId: ProjectId;
  canonicalDirectory: string;
  cursor: string | null;
  session: NativeSessionId | null;
};
export type NativeDiscoveredSession = {
  nativeSessionId: NativeSessionId;
  directory: string;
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
  account: string;
  skipped: number;
  scannedBytes: number;
  next: string | null;
};
export type NativeDiscoveryPage =
  | ({ kind: "sessions"; sessions: readonly NativeDiscoveredSession[] } & DiscoveryCounts)
  | ({
      kind: "messages";
      session: NativeDiscoveredSession;
      messages: readonly NativeDiscoveredMessage[];
    } & DiscoveryCounts);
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
      planType?: string | null;
      credits?: import("@kraka/protocol").QuotaCredits | null;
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
      run?: string;
    };
  };
};
export type ServiceCommand = {
  [C in keyof Services]: Service<C, Services[C]["request"]>;
}[keyof Services];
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
  expectedAccount: string | null;
  interaction: import("@kraka/protocol").LoginInteraction["kind"];
};
export type LoginStatus =
  | import("@kraka/protocol").LoginInteraction
  | { kind: "verifying" }
  | { kind: "authenticated"; account: string }
  | { kind: "failed"; reason: string }
  | { kind: "cancelled" | "expired" };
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
    contextWindowTokens?: number | undefined;
    options: Readonly<Record<string, ModelOption>>;
  }[];
};
