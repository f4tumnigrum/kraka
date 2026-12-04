import { machineKey } from "./machines/machines";
import type { Page } from "./tabs";

export const maxInputParts = 64;
export const maxTextBytes = 1_048_576;
export const maxPartBytes = 5_242_880;
export const imageMedia: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export interface Staged {
  readonly id: string;
  readonly name: string;
  readonly media: string;
  readonly bytes: number;
  readonly data: string;
}

export function isImage(media: string): boolean {
  return imageMedia.includes(media);
}

export interface InputDraft {
  readonly text: string;
  readonly mentions: readonly string[];
  readonly attachments: readonly Staged[];
}

export function inputOf(
  text: string,
  staged: readonly Staged[] = [],
  references: readonly string[] = [],
): InputDraft {
  return { text: text.trim(), mentions: references, attachments: staged };
}

export function draftTextBytes(text: string): number {
  return new TextEncoder().encode(text.trim()).byteLength;
}

export function sendable(
  textBytes: number,
  staged: readonly Staged[] = [],
  references: readonly string[] = [],
): boolean {
  const parts = Number(textBytes > 0) + staged.length + references.length;
  return parts > 0 && parts <= maxInputParts && textBytes <= maxTextBytes;
}

export type TriggerKind = "/" | "@";

export interface Trigger {
  readonly kind: TriggerKind;
  readonly anchor: number;
  readonly end: number;
  readonly query: string;
}

function blank(character: string | undefined): boolean {
  return character !== undefined && /\s/.test(character);
}

export function triggerAt(text: string, caret: number): Trigger | null {
  if (caret < 0 || caret > text.length) {
    return null;
  }
  let anchor = caret;
  while (anchor > 0 && !blank(text[anchor - 1])) {
    anchor -= 1;
  }
  const head = text[anchor];
  if (anchor === caret || (head !== "/" && head !== "@")) {
    return null;
  }
  if (head === "/" && text.slice(0, anchor).trim() !== "") {
    return null;
  }
  let end = caret;
  while (end < text.length && !blank(text[end])) {
    end += 1;
  }
  return { kind: head, anchor, end, query: text.slice(anchor + 1, caret) };
}

export interface Replaced {
  readonly text: string;
  readonly caret: number;
}

export function replaceToken(
  text: string,
  trigger: Trigger,
  insert: string,
  closes: boolean,
): Replaced {
  const before = text.slice(0, trigger.anchor) + insert;
  const after = text.slice(trigger.end);
  if (!closes) {
    return { text: before + after, caret: before.length };
  }
  const spaced = blank(after[0]) ? after : ` ${after}`;
  return { text: before + spaced, caret: before.length + 1 };
}

export interface Slash {
  readonly name: string;
  readonly argument: string;
}

export function slashOf(text: string): Slash | null {
  const match = /^\s*\/([a-z][a-z0-9-]*)(?:\s+([\s\S]*))?$/.exec(text);
  const name = match?.[1];
  return name === undefined ? null : { name, argument: (match?.[2] ?? "").trim() };
}

const mentionPattern = /(^|\s)@(\S+)/g;

export function referencesOf(text: string, known: ReadonlySet<string>): readonly string[] {
  const found: string[] = [];
  for (const match of text.matchAll(mentionPattern)) {
    const path = match[2];
    if (path !== undefined && known.has(path) && !found.includes(path)) {
      found.push(path);
    }
  }
  return found;
}

export type SegmentMark = "plain" | "command" | "mention";

export interface Segment {
  readonly text: string;
  readonly mark: SegmentMark;
}

export function segmentsOf(
  text: string,
  commands: ReadonlySet<string>,
  known: ReadonlySet<string>,
): readonly Segment[] {
  const ranges: { readonly start: number; readonly end: number; readonly mark: SegmentMark }[] = [];
  const slash = /^(\s*)\/([a-z][a-z0-9-]*)/.exec(text);
  if (slash !== null && commands.has(slash[2] ?? "")) {
    const start = (slash[1] ?? "").length;
    ranges.push({ start, end: start + 1 + (slash[2] ?? "").length, mark: "command" });
  }
  for (const match of text.matchAll(mentionPattern)) {
    const path = match[2];
    if (path !== undefined && known.has(path)) {
      const start = match.index + (match[1] ?? "").length;
      ranges.push({ start, end: start + 1 + path.length, mark: "mention" });
    }
  }
  ranges.sort((first, second) => first.start - second.start);
  const segments: Segment[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start < cursor) {
      continue;
    }
    if (range.start > cursor) {
      segments.push({ text: text.slice(cursor, range.start), mark: "plain" });
    }
    segments.push({ text: text.slice(range.start, range.end), mark: range.mark });
    cursor = range.end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), mark: "plain" });
  }
  return segments;
}

export interface EnterPress {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;
}

export function sendsOn(press: EnterPress): boolean {
  return (
    press.key === "Enter" &&
    !press.isComposing &&
    !press.shiftKey &&
    !press.altKey &&
    !press.ctrlKey &&
    !press.metaKey
  );
}

export type Primary = "send" | "queue" | "stop" | "stopping";

export interface Activity {
  readonly running: boolean;
  readonly stopping: boolean;
}

export function primaryOf(activity: Activity, canSend: boolean): Primary {
  if (!activity.running) {
    return "send";
  }
  if (canSend) {
    return "queue";
  }
  return activity.stopping ? "stopping" : "stop";
}

export function draftKeyOf(page: Page): string | null {
  switch (page.kind) {
    case "home":
      return null;
    case "conversation":
      return `c:${machineKey(page.machine, page.id)}`;
    case "draft":
      return `d:${machineKey(page.machine, page.project ?? "")}`;
  }
}
