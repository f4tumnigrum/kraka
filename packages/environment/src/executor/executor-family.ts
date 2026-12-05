import type {
  AdapterFamily,
  AttemptId,
  ExecutorInstanceId,
  ExecutorRefreshed,
  ExecutorTurnUpdate,
  NativeRequestId,
  NativeSessionId,
  RoundId,
} from "@kraka/protocol";
import type {
  AdapterCallResult,
  AdapterSessionBinding,
  CapabilityDeclaration,
  CloseReason,
  ProviderAdapter,
  SessionInvocationResult,
} from "./adapter-contract";
import type { ActionPermit, SessionSetup } from "./adapter-types";
import type { AdapterEventEnvelope, AdapterEventPayload } from "./adapter-events";
import type { AdapterCommand } from "./adapter-commands";
import type { InstanceServiceCommand, InstanceServiceResult } from "./adapter-services";
import type { ExecutorRegistration } from "./executor-records";
import type { Round } from "@kraka/protocol";
import type { TodoLedger } from "../thread/todo-ledger";
import { bindTodoSession } from "../thread/todo-session";

type Model = SessionSetup["model"];
type Target = { roundId: RoundId; attemptId: AttemptId };
type Permit<C extends AdapterCommand> = Pick<
  ActionPermit<AdapterFamily, C["capability"]>,
  "capabilityVersion" | "support" | "stillAllowed"
>;
type SessionView = {
  processId?(): number | null;
  childIdentity?(): import("./executor-child").ChildIdentity | null;
  pendingRoot?(): import("@kraka/protocol").NativeRootTurnId | null;
  attachmentCarrier?(
    attachment: import("./adapter-types").AdapterAttachment,
  ): import("./executor-records").FrozenDelivery["parts"][number]["carrier"];
  requestOpen?(id: NativeRequestId): boolean;
  service?(): string | null;
  update?(payload: AdapterEventPayload, target: Target): ExecutorTurnUpdate | null;
  interrupted?(): { reason: string; message: string };
};

export interface ExecutorSession extends AdapterSessionBinding {
  attemptId: AttemptId;
  events(): AsyncIterable<AdapterEventEnvelope>;
  invoke<C extends AdapterCommand>(
    permit: Permit<C>,
    command: C,
  ): Promise<AdapterCallResult<SessionInvocationResult<C>>>;
  close(reason: CloseReason): Promise<AdapterCallResult<void>>;
  todos(
    ledger: TodoLedger,
    round: Round,
    declaration: CapabilityDeclaration,
  ): ReturnType<typeof bindTodoSession>;
  view: SessionView;
}
export interface ExecutorDriver {
  open(
    resume: NativeSessionId | null,
    attemptId: AttemptId,
    setup: SessionSetup,
  ): Promise<AdapterCallResult<ExecutorSession>>;
  invokeInstance<C extends InstanceServiceCommand>(
    permit: Permit<C>,
    command: C,
  ): Promise<AdapterCallResult<InstanceServiceResult<C>>>;
}

export function bindExecutorAdapter<F extends AdapterFamily, H extends object>(
  instance: { family: F; instanceId: ExecutorInstanceId },
  adapter: ProviderAdapter<F, H>,
  view?: (handle: H, setup: SessionSetup) => SessionView,
): ExecutorDriver {
  return {
    invokeInstance: (permit, command) =>
      adapter.invoke(instance, { ...instance, ...permit, capability: command.capability }, command),
    async open(resume, attemptId, setup) {
      const opened = await adapter.open({ instance, resume, attemptId, setup });
      if (opened.kind === "rejected") return opened;
      const session = opened.value;
      if (session.family !== instance.family || session.instanceId !== instance.instanceId) {
        await adapter.close(session, "shutdown");
        return {
          kind: "rejected",
          reason: "invalidState",
          message: "Executor returned a foreign session",
        };
      }
      const info = view?.(session.handle, setup) ?? {};
      return {
        kind: "ok",
        value: {
          ...instance,
          epoch: session.epoch,
          nativeSessionId: session.nativeSessionId,
          attemptId,
          view: info,
          invoke: (permit, command) =>
            adapter.invoke(
              session,
              { ...instance, ...permit, capability: command.capability },
              command,
            ),
          events: () => adapter.events(session, null),
          close: (reason) => adapter.close(session, reason),
          todos: (ledger, round, declaration) =>
            bindTodoSession(
              ledger,
              round,
              session,
              adapter,
              { ...declaration, family: instance.family },
              info.requestOpen,
              info.service,
            ),
        },
      };
    },
  };
}
export interface FamilyProbe
  extends Pick<
    ExecutorRefreshed,
    | "binaryVersion"
    | "models"
    | "compatibilityAdvisory"
    | "versionAdvisory"
    | "attemptedAt"
    | "authenticationReason"
  > {
  canStartWithUnknownAccountAndModel?: boolean;
  declaration: CapabilityDeclaration;
  retryAt: number;
  quotaAccount?: string | null;
  accountName?: string | null;
  bindingContext: string;
  sessionTransition?: {
    account: string;
    continuationKey: string;
    handoff: boolean;
    modelChange: "now" | "nextTurn" | null;
    windowTokens?: (model: Model) => number | null;
    handoffAllowance?: number;
    hasLive?: (binding: AdapterSessionBinding) => boolean;
    live?: (
      binding: AdapterSessionBinding,
      attemptId: AttemptId,
    ) => Promise<ExecutorSession | null>;
  };
  selectModel(selection: Model | null): Model | null;
  driver(previousEpoch: number): ExecutorDriver;
  refresh(scope?: ProbeScope): Promise<FamilyProbe>;
  at?(cwd: string): FamilyProbe;
  warm?(setup: SessionSetup): Promise<void>;
}
export type ProbeScope = {
  onClose?: (cleanup: () => Promise<void>) => void;
  now: () => number;
  authorize: () => boolean;
  expectedAccount?: string;
  verifiedCatalog?: ExecutorRefreshed["models"];
};
export type InstallMethod = "npm" | "homebrew" | "bun" | "standalone";
export type ExecutorSetup = {
  label: string;
  command: string;
  installLocations(home: string): readonly string[];
  configurationRoot: {
    variable: string;
    fallback(home: string): string;
    stored: "whenNamed" | "always";
  };
  historyRoot: { variable: string | null; fallback(configurationRoot: string): string } | null;
  markers(configurationRoot: string, named: boolean, home: string): readonly string[];
  history: {
    layout: "folderPerProject" | "dated";
    directory(configurationRoot: string, historyRoot: string | null): string;
  } | null;
  install: string | null;
  signIn: { command: string; inProgram: string | null } | null;
  loginInteractions: readonly ("browser" | "deviceCode")[];
  update: string | Readonly<Partial<Record<InstallMethod, string>>> | null;
  supportedVersion: string | null;
  recommendedVersion: string | null;
};
export interface ExecutorFamily {
  family: AdapterFamily;
  setup?: ExecutorSetup;
  traits: {
    sessionPolicy: "declared" | "reported";
    storedText: "streamed" | "final";
    failureText: "message" | "nativeReason";
    publishesPermissionChange: boolean;
  };
  supports(registration: Omit<ExecutorRegistration, "version">): boolean;
  probe(
    registration: ExecutorRegistration,
    cwd: string,
    environment: Record<string, string>,
    scope?: ProbeScope,
  ): Promise<FamilyProbe>;
}
