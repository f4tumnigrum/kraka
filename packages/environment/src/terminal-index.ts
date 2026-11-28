import * as v from "valibot";
import { TerminalOffsetSchema } from "@kraka/protocol";

export const offset = (n: bigint) => v.parse(TerminalOffsetSchema, String(n));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const stateSchema = v.strictObject({
  mode: v.picklist(["text", "escape", "csi", "osc", "string", "oscEscape", "stringEscape"]),
  utf: count,
  lines: count,
});
export type Scanner = v.InferOutput<typeof stateSchema>;
export const initialScan = (): Scanner => ({ mode: "text", utf: 0, lines: 0 });
export const segmentSchema = v.strictObject({
  from: TerminalOffsetSchema,
  to: TerminalOffsetSchema,
  digest: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  checkpoints: v.array(stateSchema),
});
export type Segment = v.InferOutput<typeof segmentSchema>;
export const pageSchema = v.pipe(v.array(segmentSchema), v.minLength(1), v.maxLength(64));
export const rootSchema = v.strictObject({
  format: v.literal(1),
  head: TerminalOffsetSchema,
  retainedFrom: TerminalOffsetSchema,
  scan: stateSchema,
  pages: v.array(
    v.strictObject({
      id: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
      from: TerminalOffsetSchema,
      to: TerminalOffsetSchema,
      lines: count,
    }),
  ),
});

export function scanByte(s: Scanner, byte: number) {
  if (byte === 10) s.lines++;
  if (s.utf && (byte & 0xc0) === 0x80) {
    s.utf--;
    return;
  }
  s.utf =
    byte >= 0xf0 && byte <= 0xf4
      ? 3
      : byte >= 0xe0 && byte < 0xf0
        ? 2
        : byte >= 0xc2 && byte < 0xe0
          ? 1
          : 0;
  if (byte === 0x18 || byte === 0x1a) s.mode = "text";
  else if (s.mode === "osc" || s.mode === "oscEscape") {
    if (byte === 7 || (byte === 92 && s.mode === "oscEscape")) s.mode = "text";
    else s.mode = byte === 27 ? "oscEscape" : "osc";
  } else if (s.mode === "string" || s.mode === "stringEscape") {
    if (byte === 92 && s.mode === "stringEscape") s.mode = "text";
    else s.mode = byte === 27 ? "stringEscape" : "string";
  } else if (byte === 27) s.mode = "escape";
  else if (s.mode === "escape") {
    if (byte === 91) s.mode = "csi";
    else if (byte === 93) s.mode = "osc";
    else if ([80, 88, 94, 95].includes(byte)) s.mode = "string";
    else if (byte >= 0x30 && byte <= 0x7e) s.mode = "text";
  } else if (s.mode === "csi" && byte >= 0x40 && byte <= 0x7e) s.mode = "text";
}
export const stride = 4096;
export function indexBytes(data: Uint8Array, scan: Scanner) {
  const checkpoints: Scanner[] = [];
  for (let i = 0; i < data.length; i++) {
    if (i % stride === 0) checkpoints.push({ ...scan });
    scanByte(scan, data[i]!);
  }
  return checkpoints;
}
