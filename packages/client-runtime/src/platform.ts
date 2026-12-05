import type { DeviceSettingsStore } from "./settings";
import type { ReminderLedger } from "./attention";
import type { AttentionHint, AttachmentId, DeviceId, DeviceKeyId } from "@kraka/protocol";

export type ClientRuntimeTarget = "browser" | "electron-main" | "bun";

export type LocalStateMutation = { key: string; value: Uint8Array | null };

export interface LocalStateStore {
  read(key: string): Promise<Uint8Array | null>;
  commit(mutations: readonly LocalStateMutation[]): Promise<void>;
}

export type CreatedDeviceKey = {
  deviceId: DeviceId;
  keyId: DeviceKeyId;
  publicKey: string;
};

export interface DeviceCredentialProvider {
  discover(
    environmentId: import("@kraka/protocol").EnvironmentId,
  ): Promise<import("./registration").CredentialDiscovery>;
  createDeviceKey(): Promise<CreatedDeviceKey>;
  sign(keyId: DeviceKeyId, message: Uint8Array): Promise<string>;
  removeDeviceKey(keyId: DeviceKeyId): Promise<void>;
}

export interface RandomSource {
  bytes(length: number): Uint8Array;
}

export interface MonotonicClock {
  nowMilliseconds(): number;
}

export type ClientNotification = {
  kind: "todo" | "roundCompleted" | "roundFailed";
  reminder: AttentionHint;
  title: string;
  body: string;
};

export interface NotificationHost {
  show(notification: ClientNotification): Promise<void>;
}

export interface ApplicationLifecycle {
  onForeground(callback: () => void): () => void;
}

export interface AttachmentChunkSource {
  read(attachmentId: AttachmentId, maximumChunkBytes: number): AsyncIterable<Uint8Array>;
}

export interface LinkLauncher {
  open(url: string): Promise<void>;
}

export interface ClientPlatformCapabilities {
  target: ClientRuntimeTarget;
  desktop?: import("@kraka/protocol").DesktopBridge;
  state: LocalStateStore;
  deviceSettings: DeviceSettingsStore;
  credentials: DeviceCredentialProvider;
  random: RandomSource;
  clock: MonotonicClock;
  notifications: NotificationHost;
  reminders: ReminderLedger;
  lifecycle: ApplicationLifecycle;
  attachments: AttachmentChunkSource;
  links: LinkLauncher;
}
