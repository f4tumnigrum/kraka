import type {
  DesktopWorkPush,
  DeviceKey as DeviceKeyRecord,
  EnvironmentId,
  Route,
} from "@kraka/protocol";
import type {
  InputOutbox,
  SessionSnapshot,
  SuccessorKey,
  TransactionalState,
} from "@kraka/client-runtime";
import type { DeviceKey } from "../device-key";

export type StatePush = Extract<DesktopWorkPush, { kind: "state" }>;

export type Bare = SessionSnapshot extends infer S
  ? S extends SessionSnapshot
    ? Omit<S, "generation">
    : never
  : never;

export interface Reached {
  readonly key: DeviceKey;
  readonly routes: readonly Route[];
}

export interface ReachStep {
  readonly current: () => boolean;
  readonly link: () => Omit<StatePush, "kind">;
  readonly publish: (patch: Partial<Omit<StatePush, "kind">>) => void;
  readonly synthetic: (phase: Bare) => SessionSnapshot;
  readonly unpairedMs: number;
  readonly later: (ms: number) => void;
  readonly reconnect: () => void;
}

export interface WorkReach {
  readonly local: boolean;
  readonly open: (step: ReachStep) => Promise<Reached | null>;
  readonly retry?: () => void;
}

export interface WorkStorage {
  readonly renewal?: KeyRenewal;
  readonly state: TransactionalState;
  readonly outbox: InputOutbox;
}

export interface KeyRenewal {
  readonly successor: (environmentId: EnvironmentId) => Promise<SuccessorKey>;
  readonly adopt: (environmentId: EnvironmentId, renewed: DeviceKeyRecord) => Promise<void>;
}
