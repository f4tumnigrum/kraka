import type {
  Conversation,
  Environment,
  Executor,
  ExecutorRow,
  ModelRow,
  Workspace,
} from "./environment";
import { scratchGroup } from "./listing";
import type { Page } from "./tabs";

export type InputPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "file_ref"; readonly path: string }
  | {
      readonly kind: "image";
      readonly data: string;
      readonly media: string;
      readonly name?: string;
    }
  | {
      readonly kind: "attachment";
      readonly data: string;
      readonly media?: string;
      readonly name: string;
    };

export interface ModelChoice {
  readonly provider: string;
  readonly model_id: string;
}

export interface ExecutorChoice {
  readonly executor: Executor;
  readonly model?: ModelChoice;
  readonly native_model?: string;
  readonly acp_agent?: string;
}

export type StartPlace =
  | { readonly kind: "primary" }
  | { readonly kind: "new_worktree" }
  | { readonly kind: "workspace"; readonly workspace_id: string };

export interface ConversationStart {
  readonly project: string | null;
  readonly place: StartPlace;
  readonly binding: ExecutorChoice;
}

export const maxInputParts = 64;
export const maxTextBytes = 1_048_576;
export const maxPartBytes = 5_242_880;
export const maxNameLength = 255;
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

export function partOf(staged: Staged): InputPart {
  const name = staged.name.slice(0, maxNameLength);
  if (isImage(staged.media)) {
    return { kind: "image", data: staged.data, media: staged.media, name };
  }
  return staged.media === ""
    ? { kind: "attachment", data: staged.data, name }
    : { kind: "attachment", data: staged.data, media: staged.media, name };
}

export function inputOf(
  text: string,
  staged: readonly Staged[] = [],
  references: readonly string[] = [],
): readonly InputPart[] {
  const trimmed = text.trim();
  const parts: InputPart[] = [
    ...references.map((path): InputPart => ({ kind: "file_ref", path })),
    ...staged.map(partOf),
  ];
  return trimmed === "" ? parts : [{ kind: "text", text: trimmed }, ...parts];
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

export function activityOf(conversation: Conversation | undefined): Activity {
  const status = conversation?.status;
  return {
    running:
      status === "running" || status === "stopping" || conversation?.running_turn !== undefined,
    stopping: status === "stopping",
  };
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
      return `c:${page.id}`;
    case "draft":
      return `d:${page.project ?? ""}`;
  }
}

export interface Candidate {
  readonly choice: ExecutorChoice;
  readonly row: ExecutorRow;
  readonly available: boolean;
  readonly why: string | null;
  readonly version: string | null;
}

export function candidatesOf(environment: Environment): readonly Candidate[] {
  return [...environment.executors]
    .sort((first, second) =>
      first.executor < second.executor ? -1 : first.executor > second.executor ? 1 : 0,
    )
    .flatMap((row): Candidate[] => {
      if (row.executor !== "acp" || (row.agents ?? []).length === 0) {
        return [
          {
            choice: { executor: row.executor },
            row,
            available: row.available,
            why: row.why ?? null,
            version: row.version ?? null,
          },
        ];
      }
      return (row.agents ?? []).map((agent) => ({
        choice: { executor: "acp", acp_agent: agent.name },
        row,
        available: row.available && agent.available,
        why: agent.why ?? row.why ?? null,
        version: agent.version ?? null,
      }));
    });
}

export function sameExecutor(first: ExecutorChoice, second: ExecutorChoice): boolean {
  return (
    first.executor === second.executor && (first.acp_agent ?? null) === (second.acp_agent ?? null)
  );
}

export function usable(environment: Environment, choice: ExecutorChoice): boolean {
  return candidatesOf(environment).some(
    (candidate) => candidate.available && sameExecutor(candidate.choice, choice),
  );
}

function modelRow(environment: Environment, model: ModelChoice | undefined): ModelRow | undefined {
  return model === undefined
    ? undefined
    : environment.models.find(
        (row) => row.provider === model.provider && row.model_id === model.model_id,
      );
}

export function defaultModelOf(environment: Environment): ModelChoice | undefined {
  const row = environment.models.find((known) => known.is_default === true && known.available);
  return row === undefined ? undefined : { provider: row.provider, model_id: row.model_id };
}

export function completeChoice(environment: Environment, choice: ExecutorChoice): ExecutorChoice {
  if (choice.executor !== "kernel") {
    return choice;
  }
  const kept =
    modelRow(environment, choice.model)?.available === true
      ? choice.model
      : defaultModelOf(environment);
  return kept === undefined ? { executor: "kernel" } : { executor: "kernel", model: kept };
}

export function choiceOf(conversation: Conversation): ExecutorChoice | null {
  if (conversation.executor === undefined) {
    return null;
  }
  if (conversation.executor === "acp" && conversation.acp_agent !== undefined) {
    return { executor: "acp", acp_agent: conversation.acp_agent };
  }
  if (conversation.executor === "kernel") {
    const model = conversation.model;
    return model?.provider !== undefined && model.model_id !== undefined
      ? { executor: "kernel", model: { provider: model.provider, model_id: model.model_id } }
      : { executor: "kernel" };
  }
  return conversation.native_model === undefined
    ? { executor: conversation.executor }
    : { executor: conversation.executor, native_model: conversation.native_model };
}

export function presetBinding(
  environment: Environment,
  project: string | null,
): ExecutorChoice | null {
  if (project !== null) {
    const latest = environment.conversations
      .filter((row) => row.project_id === project && row.executor !== undefined)
      .sort((first, second) => second.created_ts_ms - first.created_ts_ms)[0];
    const previous = latest === undefined ? null : choiceOf(latest);
    if (
      previous !== null &&
      (previous.executor !== "acp" || previous.acp_agent !== undefined) &&
      usable(environment, previous)
    ) {
      return completeChoice(environment, previous);
    }
  }
  const open = candidatesOf(environment).filter((candidate) => candidate.available);
  const [only] = open;
  return open.length === 1 && only !== undefined ? completeChoice(environment, only.choice) : null;
}

export type Missing = "executor" | "model" | "unavailable";

export function missingOf(
  environment: Environment,
  binding: ExecutorChoice | null,
): Missing | null {
  if (binding === null) {
    return "executor";
  }
  if (!usable(environment, binding)) {
    return "unavailable";
  }
  if (binding.executor === "kernel" && modelRow(environment, binding.model)?.available !== true) {
    return "model";
  }
  return null;
}

export interface PlaceChoice {
  readonly place: StartPlace;
  readonly workspace: Workspace | null;
}

export function placesOf(environment: Environment, project: string | null): readonly PlaceChoice[] {
  const owner = environment.projects.find((known) => known.project_id === project);
  if (owner?.kind !== "repo") {
    return [];
  }
  const primary =
    environment.workspaces.find((known) => known.workspace_id === owner.primary_workspace_id) ??
    null;
  const worktrees = environment.workspaces
    .filter(
      (known) =>
        known.project_id === owner.project_id &&
        known.kind === "worktree" &&
        known.workspace_id !== owner.primary_workspace_id &&
        known.root_missing !== true,
    )
    .map(
      (workspace): PlaceChoice => ({
        place: { kind: "workspace", workspace_id: workspace.workspace_id },
        workspace,
      }),
    );
  return [
    { place: { kind: "primary" }, workspace: primary },
    { place: { kind: "new_worktree" }, workspace: null },
    ...worktrees,
  ];
}

export function placeKey(place: StartPlace): string {
  return place.kind === "workspace" ? place.workspace_id : place.kind;
}

export function startProjectOf(environment: Environment): string {
  const named = (id: string): boolean =>
    environment.projects.some((project) => project.project_id === id && project.scratch !== true);
  const latest = [...environment.conversations]
    .filter((row) => !row.archived)
    .sort((first, second) => second.last_activity_ts_ms - first.last_activity_ts_ms)[0];
  if (latest !== undefined) {
    return named(latest.project_id) ? latest.project_id : scratchGroup;
  }
  return (
    environment.projects.find((project) => project.scratch !== true)?.project_id ?? scratchGroup
  );
}

export function resolveStartProject(environment: Environment, chosen: string | null): string {
  if (chosen === scratchGroup) {
    return scratchGroup;
  }
  if (chosen !== null && environment.projects.some((project) => project.project_id === chosen)) {
    return chosen;
  }
  return startProjectOf(environment);
}
