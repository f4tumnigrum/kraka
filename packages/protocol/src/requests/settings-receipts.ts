import * as v from "valibot";
import { SETTING_GENERATION_MINOR } from "../handshake";
import { CommandIdSchema, ObjectVersionSchema } from "../ids";
import {
  RemoteSettingTargetSchema,
  SettingCheckoutSchema,
  SettingWriteSchema,
  remoteSettings,
  uniqueActionIds,
} from "../settings";
import { type CommandReceipt, CommandReceiptSchema } from "./request-results";

/** Older strict readers understand repository paths and versions, but not directory generations. */
export function settingReceiptForVersion(receipt: CommandReceipt, minor: number): CommandReceipt {
  if (minor >= SETTING_GENERATION_MINOR) return receipt;
  const result =
    receipt.kind === "accepted"
      ? receipt.result
      : receipt.kind === "rejected"
        ? receipt.failure
        : null;
  if (
    !result ||
    !("readback" in result) ||
    result.readback.effective.source.kind !== "repository" ||
    result.readback.effective.source.generation === undefined
  )
    return receipt;
  const { generation: _, ...source } = result.readback.effective.source;
  const value = {
    ...result,
    readback: { ...result.readback, effective: { ...result.readback.effective, source } },
  };
  return v.parse(
    CommandReceiptSchema,
    receipt.kind === "accepted" ? { ...receipt, result: value } : { ...receipt, failure: value },
  );
}

/** Decode old acknowledgements through the same strict receipt schema as current frames. */
export function readSettingWriteReceipt(raw: unknown): CommandReceipt | null {
  const result = v.safeParse(CommandReceiptSchema, raw);
  return result.success ? result.output : null;
}

const unknownSettingPayload = v.strictObject({
  field: v.pipe(v.string(), v.minLength(1)),
  target: RemoteSettingTargetSchema,
  checkout: v.nullable(SettingCheckoutSchema),
  baseVersion: ObjectVersionSchema,
  change: v.variant("kind", [
    v.strictObject({ kind: v.literal("absent") }),
    v.strictObject({ kind: v.literal("set"), value: v.unknown() }),
  ]),
});

/** Used after signature and target checks. Only an unknown name earns an unsupported-field receipt. */
export function readSettingWritePayload(
  commandId: v.InferOutput<typeof CommandIdSchema>,
  raw: unknown,
) {
  const current = v.safeParse(SettingWriteSchema, raw);
  if (current.success) {
    const edit = current.output;
    return edit.field === "projectActions" &&
      edit.change.kind === "set" &&
      !uniqueActionIds(edit.change.value)
      ? { kind: "invalid" as const }
      : { kind: "known" as const, edit };
  }
  const other = v.safeParse(unknownSettingPayload, raw);
  if (!other.success || remoteSettings.some((def) => def.name === other.output.field))
    return { kind: "invalid" as const };
  const { field, target, checkout } = other.output;
  const receipt = {
    kind: "rejected",
    commandId,
    failure: {
      kind: "unrecognizedSetting",
      field,
      target,
      checkout,
      supportedFields: remoteSettings.map((d) => d.name),
    },
  } satisfies CommandReceipt;
  return { kind: "unrecognized" as const, receipt };
}
