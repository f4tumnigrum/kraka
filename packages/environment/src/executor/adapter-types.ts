import type {
  AdapterFamily,
  CapabilityId,
  CapabilitySupport,
  ExecutorInstanceId,
  InstancePermission,
  Message,
  ObjectVersion,
  PrincipalId,
} from "@kraka/protocol";

export type AdapterInstance<F extends AdapterFamily = AdapterFamily> = {
  family: F;
  instanceId: ExecutorInstanceId;
};
export type SteeringMode = "queueNext" | "insertCurrent" | "restartCurrent";
export type SessionRecovery = "liveOnly" | "afterSessionLoss" | "messageFallback" | "notResumable";
export type PermissionEffectiveAt = "now" | "nextTool" | "nextTurn" | "restart" | "unknown";
export type AdapterCapability = CapabilityId | "generateText";
export type ActionPermit<F extends AdapterFamily, C extends AdapterCapability> = {
  instanceId: ExecutorInstanceId;
  family: F;
  capabilityVersion: number;
  stillAllowed?: () => boolean;
  capability: C;
  support: Exclude<CapabilitySupport, { kind: "unsupported" }>;
};
export type SessionSetup = {
  threadTitle?: string;
  workingDirectory: string;
  additionalDirectories: readonly string[];
  environment: Readonly<Record<string, string>>;
  model: { id: string; options: Readonly<Record<string, string | number | boolean>> };
  permission: InstancePermission;
  purpose?: "clear";
};
export type AdapterInput = Pick<Message, "id" | "text" | "attachments" | "references">;
export type AdapterAttachment = {
  reference: Message["attachments"][number];
  path: string;
  mediaType: string;
  byteLength: number;
  digest: string;
};
export type AdapterJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly AdapterJsonValue[]
  | { readonly [key: string]: AdapterJsonValue };
export type CredentialBinding = {
  ownerId: PrincipalId;
  namespace: string;
  key: string;
  version: ObjectVersion;
};
export type Readiness = { state: "yes" | "no" | "unknown"; verifiedAt: number | null };
