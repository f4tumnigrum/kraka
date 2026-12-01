// The value types the adapter's commands, services and events are written in. This file imports
// none of them, so they can all import it: types <- commands, services, events <- contract.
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
  /** Set when the session is opened only to replace its binding with a fresh native session. */
  purpose?: "clear";
};
/** Text has already been expanded. References identify its sources and must not be expanded a second time. */
export type AdapterInput = Pick<Message, "id" | "text" | "attachments" | "references">;
/** One claimed attachment as frozen for a delivery: where its bytes are on this machine and what they were. */
export type AdapterAttachment = {
  reference: Message["attachments"][number];
  path: string;
  mediaType: string;
  byteLength: number;
  /** The digest recorded at upload. An adapter sends nothing whose bytes no longer match it. */
  digest: string;
};
export type AdapterJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly AdapterJsonValue[]
  | { readonly [key: string]: AdapterJsonValue };
/** Only the environment resolves this reference to secret material. */
export type CredentialBinding = {
  ownerId: PrincipalId;
  namespace: string;
  key: string;
  version: ObjectVersion;
};
export type Readiness = { state: "yes" | "no" | "unknown"; verifiedAt: number | null };
