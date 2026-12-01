import {
  type Display,
  type Language,
  type Text,
  type ToolItem,
  type TurnData,
  languageTags,
} from "@kraka/interface-core";

const toolNames: readonly string[] = [
  "apply_patch",
  "ask_user",
  "call",
  "checkpoint_diff",
  "code",
  "conversation_create",
  "conversation_list",
  "conversation_send",
  "delegate",
  "edit_file",
  "history_search",
  "job_stop",
  "read_file",
  "send_message",
  "shell",
  "skill",
  "stop_agent",
  "tool_search",
  "wake",
  "web_fetch",
  "web_search",
  "write_file",
];

export function durationLabel(text: Text, ms: number): string {
  if (ms < 1000) {
    return text.timeline.milliseconds(Math.max(0, Math.round(ms)));
  }
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? text.timeline.seconds(ms < 10_000 ? Math.round(ms / 100) / 10 : seconds)
    : text.timeline.minutesSeconds(Math.floor(seconds / 60), seconds % 60);
}

export function bytesLabel(language: Language, bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const shown = new Intl.NumberFormat(languageTags[language], {
    maximumFractionDigits: unit === 0 || value >= 100 ? 0 : 1,
  }).format(value);
  return `${shown} ${units[unit] ?? "B"}`;
}

export function countLabel(language: Language, value: number): string {
  return new Intl.NumberFormat(languageTags[language], {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function clockLabel(language: Language, at: number): string {
  return new Intl.DateTimeFormat(languageTags[language], {
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}

export function toolTitle(
  text: Text,
  data: ToolItem,
  sayName: (name: string) => string | null,
): string {
  const name = data.stands_for ?? data.name ?? "";
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(name);
  if (mcp !== null) {
    return `${mcp[1] ?? ""} · ${mcp[2] ?? ""}`;
  }
  if (data.display?.title !== undefined && data.display.title !== "") {
    return data.display.title;
  }
  return (
    (toolNames.includes(name) ? sayName(name) : null) ??
    (name === "" ? text.timeline.kinds.tool : name)
  );
}

function string(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

export function toolSubject(
  data: ToolItem,
): { readonly text: string; readonly code: boolean } | null {
  const display: Display | undefined = data.display;
  if (display?.command !== undefined) {
    return { text: display.command, code: true };
  }
  const [path] = display?.paths ?? [];
  if (path !== undefined) {
    return { text: path, code: true };
  }
  const input = data.input ?? data.input_head;
  if (input === undefined) {
    return null;
  }
  const inner =
    data.stands_for !== undefined && typeof input["arguments"] === "object"
      ? input["arguments"]
      : input;
  const args = (inner ?? {}) as Readonly<Record<string, unknown>>;
  for (const key of ["command", "path", "file_path", "query", "url", "pattern", "name", "prompt"]) {
    const found = string(args[key]);
    if (found !== null) {
      return { text: found.split("\n", 1)[0] ?? found, code: key !== "query" && key !== "prompt" };
    }
  }
  return null;
}

export function modelLabel(data: TurnData): string | null {
  return data.model?.model_id ?? data.native_model ?? null;
}

export function errorText(
  error: { readonly name: string; readonly message?: unknown } | undefined,
): string | null {
  if (error === undefined) {
    return null;
  }
  return typeof error.message === "string" && error.message !== "" ? error.message : error.name;
}
