import type {
  CommandId,
  DeviceKey,
  RegisteredDevice,
  EnvironmentId,
  EnvironmentIdentity,
  RouteCatalog,
  DeviceKeyId,
  PairingChallenge,
  DevicePairingResult,
  PendingRegistration,
} from "@kraka/protocol";
import type {
  DeviceCredentialProvider,
  LocalStateStore,
  RandomSource,
  MonotonicClock,
  IdentityPinStore,
} from "@kraka/client-runtime";

export const DEVICE_DATABASE = {
  name: "kraka-device-credentials",
  version: 1,
  registrations: "registrations",
  registrationKeyPath: "identity.id",
  keys: "keys",
  privateKeyPath: ["environmentId", "keyId"],
} as const;
export type BrowserKeyRecord = {
  environmentId: EnvironmentId;
  keyId: DeviceKeyId;
  privateKey: CryptoKey & {
    readonly type: "private";
    readonly extractable: false;
    readonly algorithm: { readonly name: "ECDSA"; readonly namedCurve: "P-256" };
  };
};
export interface HeldRenewal {
  readonly commandId: CommandId;
  readonly oldKeyId: DeviceKeyId;
  readonly keyId: DeviceKeyId;
  readonly publicKey: DeviceKey["publicKey"];
  readonly proof: string;
}
export interface BrowserCredentials extends DeviceCredentialProvider {
  readonly origin: string;
  readonly environmentId: EnvironmentId;
  begin(
    pending: PendingRegistration,
  ): Promise<"stored" | "unchanged" | "conflict" | "commitFailed">;
  selectClaim(
    pending: PendingRegistration,
    challenge: PairingChallenge,
  ): Promise<"stored" | "unchanged" | "conflict" | "commitFailed">;
  complete(
    pending: PendingRegistration,
    identity: EnvironmentIdentity,
    reply: Extract<DevicePairingResult, { kind: "pairing.completed" }>,
  ): Promise<"stored" | "alreadyRegistered" | "conflict" | "commitFailed">;
  abandon(pending: PendingRegistration): Promise<"removed" | "conflict" | "commitFailed">;
  renewal(): Promise<HeldRenewal | null>;
  stageRenewal(device: RegisteredDevice, now: number): Promise<HeldRenewal | null>;
  adoptRenewal(
    held: HeldRenewal,
    deviceKey: DeviceKey,
  ): Promise<"stored" | "conflict" | "commitFailed">;
  dropRenewal(held: HeldRenewal): Promise<void>;
  forget(): Promise<"removed" | "commitFailed">;
}
import type { BrowserSocketFactory } from "./control-socket";
export type { BrowserSocketFactory, SocketEvent } from "./control-socket";
export interface BrowserPlatform {
  page(): { origin: string; secureContext: boolean; subtleAvailable: boolean };
  verify(publicKey: string, bytes: Uint8Array, signature: Uint8Array): Promise<boolean>;
  readonly state: LocalStateStore;
  readonly credentials: BrowserCredentials;
  readonly pins: IdentityPinStore;
  readonly random: RandomSource;
  readonly monotonic: MonotonicClock;
  utcMilliseconds(): number;
  readonly socketFactory: BrowserSocketFactory;
}
export interface BrowserSessionInput {
  pageOrigin: string;
  expectedIdentity: EnvironmentIdentity;
  routeCatalog: RouteCatalog;
  credentials: BrowserCredentials;
  socketFactory: BrowserSocketFactory;
  linked?: boolean;
}
