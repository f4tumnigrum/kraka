import type { ToolIdentity, ToolKind } from "@kraka/protocol";

const namedKinds: Readonly<Record<Exclude<ToolKind, "other">, readonly string[]>> = {
  command: [
    "bash",
    "bashoutput",
    "killshell",
    "killbash",
    "shell",
    "localshell",
    "exec",
    "execcommand",
    "execute",
    "commandexecution",
    "runcommand",
    "runterminalcmd",
    "terminal",
  ],
  read: ["read", "readfile", "notebookread", "view", "viewfile", "cat"],
  search: ["glob", "grep", "ls", "list", "listdir", "listfiles", "find", "search", "toolsearch"],
  edit: [
    "edit",
    "multiedit",
    "write",
    "writefile",
    "notebookedit",
    "patch",
    "applypatch",
    "filechange",
    "strreplace",
    "create",
    "delete",
    "move",
  ],
  fetch: ["webfetch", "fetch", "fetchurl"],
  webSearch: ["websearch"],
  agent: [
    "task",
    "agent",
    "subagent",
    "workflow",
    "collabagenttoolcall",
    "subagentactivity",
    "spawnagent",
  ],
  plan: ["todowrite", "todoread", "updateplan", "plan", "enterplanmode", "exitplanmode"],
};
const kindByName = new Map<string, ToolKind>(
  Object.entries(namedKinds).flatMap(([kind, names]) =>
    names.map((name) => [name, kind as ToolKind] as const),
  ),
);

const subjectKeys: Readonly<Record<ToolKind, readonly string[]>> = {
  command: ["command", "cmd", "script"],
  read: ["file_path", "filePath", "path", "notebook_path", "paths", "files", "target_file"],
  edit: ["file_path", "filePath", "path", "notebook_path", "paths", "files", "target_file"],
  search: ["pattern", "query", "glob", "regex", "path"],
  webSearch: ["query", "q", "search_query"],
  fetch: ["url", "uri"],
  agent: ["description", "prompt", "task", "message"],
  plan: [],
  other: [],
};

export function summaryText(text: string) {
  return text.slice(0, 240).replace(/[\uD800-\uDFFF]/gu, "�");
}

function textOf(value: unknown, joinWords: boolean): string | null {
  if (typeof value === "string") return value.length ? value : null;
  if (!Array.isArray(value) || !value.length) return null;
  if (!joinWords) return textOf(value[0], false);
  return value.every((part) => typeof part === "string") ? value.join(" ") : null;
}

export function toolKind(name: string, hint?: ToolKind): ToolKind {
  if (hint && hint !== "other") return hint;
  const named = name.startsWith("mcp__")
    ? undefined
    : kindByName.get(name.toLowerCase().replace(/[^a-z0-9]/g, ""));
  return named ?? hint ?? "other";
}

export function inputFields(inputJson: string | null): Readonly<Record<string, unknown>> | null {
  if (inputJson === null) return null;
  let input: unknown;
  try {
    input = JSON.parse(inputJson);
  } catch {
    return null;
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  return { ...input };
}

export function toolSubject(kind: ToolKind, inputJson: string | null): string | null {
  const fields = inputFields(inputJson);
  if (!fields) return null;
  for (const key of subjectKeys[kind]) {
    const text = textOf(fields[key], kind === "command");
    if (text !== null) return summaryText(text);
  }
  return null;
}

export function classifyTool(
  name: string,
  inputJson: string | null,
  hint?: ToolKind,
): ToolIdentity {
  const kind = toolKind(name, hint);
  return { name: summaryText(name), kind, subject: toolSubject(kind, inputJson) };
}
