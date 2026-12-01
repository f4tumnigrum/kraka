import * as v from "valibot";
import { CommandIdSchema, type CommandId, type ForgePublish } from "@kraka/protocol";

/** User body text may not contain this anywhere. The environment owns the final comment. */
export const PUBLISH_MARKER_PREFIX = "<!-- kraka-publish:";
const markerEnd = " -->";
const utf8 = new TextEncoder();
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

/** Keeps ASCII letters, digits and `._-`. Every other UTF-8 byte becomes uppercase %HH. */
export function encodeMarkerId(commandId: string) {
  let out = "";
  for (const byte of utf8.encode(commandId)) {
    const char = String.fromCharCode(byte);
    out += /[A-Za-z0-9._-]/.test(char)
      ? char
      : "%" + byte.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}
function decodeMarkerId(encoded: string): CommandId | null {
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    const char = encoded.charAt(i);
    if (char !== "%") {
      bytes.push(char.charCodeAt(0));
      continue;
    }
    bytes.push(Number.parseInt(encoded.slice(i + 1, i + 3), 16));
    i += 2;
  }
  try {
    const decoded = v.safeParse(CommandIdSchema, strictUtf8.decode(new Uint8Array(bytes)));
    // Only the one canonical spelling of an ID is a marker.
    return decoded.success && encodeMarkerId(decoded.output) === encoded ? decoded.output : null;
  } catch {
    return null;
  }
}
export function publishMarker(commandId: string) {
  return PUBLISH_MARKER_PREFIX + encodeMarkerId(commandId) + markerEnd;
}
/** An empty body sends only the marker. Any other body keeps every byte, then one LF, then the marker. */
export function withPublishMarker(body: string, commandId: string) {
  return body === "" ? publishMarker(commandId) : body + "\n" + publishMarker(commandId);
}
/** Removes one well-formed final marker and the LF added before it. Everything else is returned as written. */
export function splitPublishMarker(raw: string): { body: string; marker: CommandId | null } {
  const found = /(?:^|\n)<!-- kraka-publish:((?:[A-Za-z0-9._-]|%[0-9A-F]{2})+) -->$/.exec(raw);
  const marker = found?.[1] === undefined ? null : decodeMarkerId(found[1]);
  return found && marker !== null
    ? { body: raw.slice(0, found.index), marker }
    : { body: raw, marker: null };
}
export function hasReservedMarkerText(text: string) {
  return text.includes(PUBLISH_MARKER_PREFIX);
}
export function countReservedMarkerText(text: string) {
  return text.split(PUBLISH_MARKER_PREFIX).length - 1;
}

/** The rules of git check-ref-format --branch that need no repository. Git checks the name again under the lease. */
export function isShortBranchName(name: string) {
  return (
    name !== "@" &&
    !name.startsWith("refs/heads/") &&
    !name.startsWith("-") &&
    !name.startsWith("/") &&
    !name.endsWith("/") &&
    !name.endsWith(".") &&
    !name.includes("..") &&
    !name.includes("//") &&
    !name.includes("@{") &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Git refuses control characters in a ref.
    !/[\x00-\x20\x7f~^:?*[\\]/.test(name) &&
    name.split("/").every((part) => !part.startsWith(".") && !part.endsWith(".lock"))
  );
}
export type PublishRequestProblem =
  | "invalidPath"
  | "duplicatePath"
  | "invalidBranch"
  | "blankText"
  | "reservedMarker";
/** Checks the frozen inputs as written. Nothing is trimmed, sorted, folded or normalized. */
export function publishRequestProblem(request: ForgePublish): PublishRequestProblem | null {
  if (!isShortBranchName(request.source.name) || !isShortBranchName(request.target.name))
    return "invalidBranch";
  if (request.commit) {
    const seen = new Set<string>();
    for (const path of request.commit.paths) {
      if (
        path.includes("\\") ||
        path.split("/").some((part) => part === "" || part === "." || part === "..")
      )
        return "invalidPath";
      if (seen.has(path)) return "duplicatePath";
      seen.add(path);
    }
    if (!/\S/.test(request.commit.message)) return "blankText";
  }
  if (request.pullRequest) {
    if (!/\S/.test(request.pullRequest.title)) return "blankText";
    if (hasReservedMarkerText(request.pullRequest.body)) return "reservedMarker";
  }
  return null;
}
