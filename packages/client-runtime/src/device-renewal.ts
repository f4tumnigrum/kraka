import {
  keyRenewalProofText,
  shouldRenewDeviceKey,
  type CommandReceipt,
  type DeviceId,
  type DeviceKey,
  type DeviceKeyId,
  type EnvironmentId,
} from "@kraka/protocol";

export type SuccessorKey = {
  keyId: DeviceKeyId;
  publicKey: DeviceKey["publicKey"];
  sign(text: string): Promise<string>;
};

export async function deviceKeyRenewal(input: {
  environmentId: EnvironmentId;
  deviceId: DeviceId;
  current: { keyId: DeviceKeyId; expiresAt: number };
  successor: SuccessorKey;
  now: number;
}) {
  if (!shouldRenewDeviceKey(input.current.expiresAt, input.now)) return null;
  const proof = await input.successor.sign(
    keyRenewalProofText({
      kind: "device.renewKey",
      environmentId: input.environmentId,
      deviceId: input.deviceId,
      oldKeyId: input.current.keyId,
      keyId: input.successor.keyId,
      publicKey: input.successor.publicKey,
    }),
  );
  return {
    method: "device.renewKey" as const,
    payload: { keyId: input.successor.keyId, publicKey: input.successor.publicKey, proof },
  };
}

export function renewedDeviceKey(
  receipt: CommandReceipt,
  successor: Pick<SuccessorKey, "keyId" | "publicKey">,
  deviceId: DeviceId,
): DeviceKey | null {
  if (receipt.kind !== "accepted" || receipt.result.kind !== "keyRenewed") return null;
  const key = receipt.result.deviceKey;
  return key.id === successor.keyId &&
    key.publicKey === successor.publicKey &&
    key.deviceId === deviceId &&
    key.state.kind === "usable"
    ? key
    : null;
}
