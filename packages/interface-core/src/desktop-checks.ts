import type { PictureSize } from "./desktop-bridge";
import { absolutePath } from "./projects/host-path";

export const maxLinkBytes = 4096;
export const maxPatchBytes = 1_048_576;

const schemes = new Set(["https:", "http:", "mailto:"]);
const control = /\p{Cc}/u;

export function linkOf(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    control.test(value) ||
    new TextEncoder().encode(value).length > maxLinkBytes
  ) {
    return null;
  }
  const url = URL.parse(value);
  return url !== null && schemes.has(url.protocol) ? url.href : null;
}

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isPictureSize(value: unknown): value is PictureSize {
  return value === "full" || value === "thumb";
}

export function attentionCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function bytesOf(value: unknown, limit: number): Uint8Array | null {
  const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
  return bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= limit ? bytes : null;
}

export const maxFolderPath = 4096;

export function folderPathOf(value: unknown): string | null {
  return typeof value === "string" &&
    value.length <= maxFolderPath &&
    !control.test(value) &&
    absolutePath(value)
    ? value
    : null;
}
