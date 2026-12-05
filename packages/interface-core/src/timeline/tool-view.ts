import {
  type DiffFile,
  type PlanStep,
  type PlanStepState,
  type ThreadTool,
  type ToolDetail,
  type WebSource,
  countPatch,
} from "./thread";

export interface ReadLine {
  readonly number: number;
  readonly text: string;
}

export interface SearchHit {
  readonly line: number | null;
  readonly text: string;
  readonly match: boolean;
}

export interface SearchGroup {
  readonly path: string;
  readonly hits: readonly SearchHit[];
}

export interface ToolField {
  readonly key: string;
  readonly value: string;
  readonly plain: boolean;
}

export interface ToolPayload {
  readonly type: "text" | "json";
  readonly text: string;
}

export type ToolView =
  | {
      readonly kind: "command";
      readonly command: string | null;
      readonly note: string | null;
      readonly cwd: string | null;
      readonly background: boolean;
      readonly output: string | null;
      readonly errors: string | null;
      readonly exitCode: number | null;
      readonly truncated: boolean;
    }
  | { readonly kind: "edit"; readonly path: string | null; readonly files: readonly DiffFile[] }
  | {
      readonly kind: "read";
      readonly path: string | null;
      readonly lines: readonly ReadLine[];
      readonly hidden: number;
    }
  | {
      readonly kind: "search";
      readonly pattern: string | null;
      readonly scope: string | null;
      readonly filter: string | null;
      readonly mode: "content" | "files";
      readonly groups: readonly SearchGroup[];
      readonly paths: readonly string[];
      readonly total: number;
      readonly hidden: number;
    }
  | {
      readonly kind: "webSearch";
      readonly query: string | null;
      readonly sources: readonly WebSource[];
      readonly text: string | null;
    }
  | {
      readonly kind: "fetch";
      readonly url: string | null;
      readonly host: string | null;
      readonly path: string | null;
      readonly prompt: string | null;
      readonly status: number | null;
      readonly text: string | null;
    }
  | {
      readonly kind: "agent";
      readonly title: string | null;
      readonly role: string | null;
      readonly prompt: string | null;
      readonly report: string | null;
    }
  | {
      readonly kind: "plan";
      readonly steps: readonly PlanStep[];
      readonly document: string | null;
    }
  | {
      readonly kind: "other";
      readonly server: string | null;
      readonly name: string | null;
      readonly fields: readonly ToolField[];
      readonly payload: ToolPayload | null;
    };

export type ToolFact =
  | { readonly type: "lines"; readonly added: number; readonly removed: number }
  | { readonly type: "range"; readonly first: number; readonly last: number | null }
  | { readonly type: "matches"; readonly count: number }
  | { readonly type: "sources"; readonly count: number }
  | { readonly type: "files"; readonly count: number }
  | { readonly type: "steps"; readonly done: number; readonly total: number };

export interface ToolLine {
  readonly title: string | null;
  readonly aside: string | null;
  readonly code: boolean;
  readonly fact: ToolFact | null;
}

type Fields = Readonly<Record<string, unknown>>;

const shownLines = 400;
const shownHits = 200;
const pathKeys = ["file_path", "filePath", "path", "notebook_path", "target_file"] as const;

function fieldsOf(json: string | null): Fields | null {
  if (json === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Fields)
      : null;
  } catch {
    return null;
  }
}

function textIn(fields: Fields | null, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = fields?.[key];
    if (typeof value === "string" && value !== "") {
      return value;
    }
    if (
      Array.isArray(value) &&
      value.length > 0 &&
      value.every((part) => typeof part === "string")
    ) {
      return value.join(" ");
    }
  }
  return null;
}

function numberIn(fields: Fields | null, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = fields?.[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return null;
}

export function plainOutput(output: string | null): string | null {
  if (output === null || !output.startsWith("[")) {
    return output;
  }
  try {
    const parsed: unknown = JSON.parse(output);
    if (!Array.isArray(parsed)) {
      return output;
    }
    const texts = parsed.flatMap((block: unknown) =>
      typeof block === "object" &&
      block !== null &&
      "text" in block &&
      typeof block.text === "string"
        ? [block.text]
        : [],
    );
    return texts.length === 0 ? output : texts.join("\n");
  } catch {
    return output;
  }
}

export function splitPath(path: string): { readonly name: string; readonly folder: string } {
  const trimmed = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  const at = trimmed.lastIndexOf("/");
  return at === -1
    ? { name: trimmed, folder: "" }
    : { name: trimmed.slice(at + 1), folder: trimmed.slice(0, at) };
}

const address = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]+)([^\s]*)$/iu;

export function splitAddress(url: string): { readonly host: string; readonly path: string } | null {
  const found = address.exec(url.trim());
  if (found === null) {
    return null;
  }
  const host = (found[1] ?? "").replace(/^www\./iu, "");
  const path = found[2] ?? "";
  return { host, path: path === "/" ? "" : path };
}

const reminder = /\n*<system-reminder>[\s\S]*?<\/system-reminder>\s*$/u;
const numbered = /^\s*(\d+)(?:→|\t|\|)(.*)$/u;

export function readLines(output: string, first: number | null): readonly ReadLine[] {
  const rows = output.replace(reminder, "").split("\n");
  if (rows.at(-1) === "") {
    rows.pop();
  }
  const parsed = rows.map((row) => numbered.exec(row));
  if (rows.length > 0 && parsed.every((found) => found !== null)) {
    return parsed.map((found) => ({ number: Number(found?.[1]), text: found?.[2] ?? "" }));
  }
  const start = first ?? 1;
  return rows.map((text, index) => ({ number: start + index, text }));
}

const located = /^(.+?):(\d+):(.*)$/u;
const beside = /^(.+?)-(\d+)-(.*)$/u;
const under = /^(\d+)([:-])(.*)$/u;
const tally = /^(?:found|no|showing)\b.*\b(?:files?|match(?:es)?|results?|lines?)\b/iu;

export function searchResults(output: string): {
  readonly groups: readonly SearchGroup[];
  readonly paths: readonly string[];
} {
  const order: string[] = [];
  const hits = new Map<string, SearchHit[]>();
  const loose: string[] = [];
  let heading: string | null = null;
  const add = (path: string, hit: SearchHit): void => {
    const known = hits.get(path);
    if (known === undefined) {
      order.push(path);
      hits.set(path, [hit]);
    } else {
      known.push(hit);
    }
  };
  const rows = output.replace(reminder, "").split("\n");
  const named = new Set(rows.flatMap((row) => located.exec(row)?.[1] ?? []));
  for (const row of rows) {
    if (row.trim() === "" || row === "--" || tally.test(row)) {
      continue;
    }
    const below = heading === null ? null : under.exec(row);
    if (heading !== null && below !== null) {
      add(heading, { line: Number(below[1]), text: below[3] ?? "", match: below[2] === ":" });
      continue;
    }
    const direct = located.exec(row);
    if (direct !== null) {
      heading = null;
      add(direct[1] ?? "", { line: Number(direct[2]), text: direct[3] ?? "", match: true });
      continue;
    }
    const context = beside.exec(row);
    if (context !== null && named.has(context[1] ?? "")) {
      add(context[1] ?? "", {
        line: Number(context[2]),
        text: context[3] ?? "",
        match: false,
      });
      continue;
    }
    heading = row.trim();
    loose.push(heading);
  }
  return order.length === 0
    ? { groups: [], paths: loose }
    : { groups: order.map((path) => ({ path, hits: hits.get(path) ?? [] })), paths: [] };
}

const linked = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/gu;
const titled =
  /"title"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"url"\s*:\s*"(https?:\/\/[^"\s]+)"|"url"\s*:\s*"(https?:\/\/[^"\s]+)"\s*,\s*"title"\s*:\s*"((?:[^"\\]|\\.)*)"/gu;
const bare = /^(https?:\/\/\S+)$/u;

export function webSources(output: string): readonly WebSource[] {
  const found = new Map<string, WebSource>();
  const add = (url: string, title: string | null): void => {
    const parts = splitAddress(url);
    if (parts === null) {
      return;
    }
    const known = found.get(url);
    if (known === undefined || (known.title === null && title !== null)) {
      found.set(url, { url, title, host: parts.host });
    }
  };
  for (const match of output.matchAll(linked)) {
    add(match[2] ?? "", (match[1] ?? "").trim());
  }
  for (const match of output.matchAll(titled)) {
    const url = match[2] ?? match[3] ?? "";
    const title = (match[1] ?? match[4] ?? "").replace(/\\(.)/gu, "$1").trim();
    add(url, title === "" ? null : title);
  }
  const rows = output.split("\n").map((row) => row.trim());
  rows.forEach((row, index) => {
    const url = bare.exec(row)?.[1];
    if (url === undefined) {
      return;
    }
    const before = index === 0 ? "" : (rows[index - 1] ?? "");
    add(url, before === "" || bare.test(before) ? null : before);
  });
  return [...found.values()];
}

function linesOf(text: string): readonly string[] {
  const rows = text.split("\n");
  if (rows.at(-1) === "") {
    rows.pop();
  }
  return rows;
}

function hunkOf(before: string | null, after: string | null): readonly string[] {
  return [
    "@@ @@",
    ...(before === null || before === "" ? [] : linesOf(before).map((row) => `-${row}`)),
    ...(after === null || after === "" ? [] : linesOf(after).map((row) => `+${row}`)),
  ];
}

function drafted(fields: Fields | null): DiffFile | null {
  const path = textIn(fields, pathKeys);
  if (fields === null || path === null) {
    return null;
  }
  const edits = Array.isArray(fields["edits"]) ? fields["edits"] : [fields];
  const rows = edits.flatMap((edit: unknown) => {
    if (typeof edit !== "object" || edit === null) {
      return [];
    }
    const before = textIn(edit as Fields, ["old_string", "oldText", "old_str"]);
    const after = textIn(edit as Fields, ["new_string", "newText", "new_str"]);
    return before === null && after === null ? [] : hunkOf(before, after);
  });
  const content = textIn(fields, ["content", "file_text"]);
  const whole = rows.length === 0 && content !== null;
  const patch = (whole ? hunkOf(null, content) : rows).join("\n");
  if (patch === "") {
    return null;
  }
  return {
    path,
    previousPath: null,
    change: whole ? "added" : "modified",
    ...countPatch(patch),
    patch,
  };
}

function editedFiles(detail: ToolDetail | null, fields: Fields | null): readonly DiffFile[] {
  const draft = drafted(fields);
  const seen = new Set<string>();
  const files = (detail?.changes ?? []).flatMap((file) => {
    if (seen.has(file.path)) {
      return [];
    }
    seen.add(file.path);
    return file.patch === "" && draft !== null && draft.path.endsWith(file.path)
      ? [{ ...draft, path: file.path, change: file.change }]
      : [file];
  });
  return files.length > 0 || draft === null ? files : [draft];
}

const stepStates: Readonly<Record<string, PlanStepState>> = {
  pending: "pending",
  in_progress: "active",
  inProgress: "active",
  active: "active",
  completed: "complete",
  complete: "complete",
  done: "complete",
};

function stepsOf(fields: Fields | null): readonly PlanStep[] {
  const list = fields?.["todos"] ?? fields?.["plan"] ?? fields?.["steps"];
  if (!Array.isArray(list)) {
    return [];
  }
  return list.flatMap((entry: unknown, index) => {
    if (typeof entry !== "object" || entry === null) {
      return [];
    }
    const text = textIn(entry as Fields, ["content", "step", "text", "title"]);
    const state = textIn(entry as Fields, ["status", "state"]);
    return text === null
      ? []
      : [{ id: String(index), text, state: stepStates[state ?? ""] ?? "pending" }];
  });
}

const server = /^mcp__(.+?)__(.+)$/u;

export function toolName(name: string | null): {
  readonly server: string | null;
  readonly name: string | null;
} {
  const found = name === null ? null : server.exec(name);
  return found === null
    ? { server: null, name }
    : { server: found[1] ?? null, name: found[2] ?? null };
}

function compact(value: unknown): string {
  const flat = JSON.stringify(value);
  if (flat.length <= 72) {
    return Array.isArray(value) ? flat.replace(/","/gu, '", "').replace(/,(?=\d)/gu, ", ") : flat;
  }
  return JSON.stringify(value, null, 2);
}

function fieldsShown(fields: Fields | null): readonly ToolField[] {
  return Object.entries(fields ?? {}).flatMap(([key, value]) =>
    value === null || value === undefined
      ? []
      : [
          typeof value === "string"
            ? { key, value, plain: true }
            : { key, value: compact(value), plain: false },
        ],
  );
}

function payloadOf(output: string | null): ToolPayload | null {
  const text = plainOutput(output);
  if (text === null || text.trim() === "") {
    return null;
  }
  const lead = text.trimStart().charAt(0);
  if (lead === "{" || lead === "[") {
    try {
      return { type: "json", text: JSON.stringify(JSON.parse(text), null, 2) };
    } catch {
      return { type: "text", text };
    }
  }
  return { type: "text", text };
}

export function toolView(tool: ThreadTool, detail: ToolDetail | null): ToolView {
  const fields = fieldsOf(detail?.input ?? tool.input);
  const output = plainOutput(detail === null ? tool.output : detail.output);
  const facts = tool.facts;
  switch (tool.kind) {
    case "command":
      return {
        kind: "command",
        command: textIn(fields, ["command", "cmd", "script"]) ?? tool.subject,
        note: textIn(fields, ["description"]),
        cwd: (facts?.kind === "command" ? facts.cwd : null) ?? textIn(fields, ["cwd", "workdir"]),
        background:
          (facts?.kind === "command" && facts.background) || fields?.["run_in_background"] === true,
        output: detail?.streams?.stdout ?? output,
        errors: detail?.streams?.stderr ?? null,
        exitCode: detail?.exitCode ?? tool.exitCode,
        truncated: detail?.truncated ?? false,
      };
    case "edit":
      return {
        kind: "edit",
        path: textIn(fields, pathKeys) ?? tool.subject,
        files: editedFiles(detail, fields),
      };
    case "read": {
      const first =
        (facts?.kind === "read" ? facts.first : null) ?? numberIn(fields, ["offset", "start_line"]);
      const lines = output === null ? [] : readLines(output, first);
      return {
        kind: "read",
        path:
          (facts?.kind === "read" ? facts.path : null) ?? textIn(fields, pathKeys) ?? tool.subject,
        lines: lines.slice(0, shownLines),
        hidden: Math.max(0, lines.length - shownLines),
      };
    }
    case "search": {
      const found = output === null ? { groups: [], paths: [] } : searchResults(output);
      const content = found.groups.length > 0;
      let room = shownHits;
      const groups = found.groups.flatMap((group) => {
        const hits = group.hits.slice(0, room);
        room -= hits.length;
        return hits.length === 0 ? [] : [{ path: group.path, hits }];
      });
      const matches = found.groups.reduce(
        (sum, group) => sum + group.hits.filter((hit) => hit.match).length,
        0,
      );
      const shown = groups.reduce((sum, group) => sum + group.hits.length, 0);
      const every = found.groups.reduce((sum, group) => sum + group.hits.length, 0);
      const pattern = textIn(fields, ["pattern", "query", "regex", "glob"]);
      return {
        kind: "search",
        pattern: (facts?.kind === "search" ? facts.pattern : null) ?? pattern ?? tool.subject,
        scope:
          (facts?.kind === "search" ? facts.scope : null) ??
          (pattern === null ? null : textIn(fields, ["path", "directory", "cwd"])),
        filter: textIn(fields, ["glob", "type", "include"]),
        mode: content ? "content" : "files",
        groups,
        paths: found.paths.slice(0, shownHits),
        total: content ? matches : found.paths.length,
        hidden: content ? every - shown : Math.max(0, found.paths.length - shownHits),
      };
    }
    case "webSearch": {
      const sources = detail?.sources ?? (output === null ? [] : webSources(output));
      return {
        kind: "webSearch",
        query:
          (facts?.kind === "webSearch" ? facts.query : null) ??
          textIn(fields, ["query", "q", "search_query"]) ??
          tool.subject,
        sources,
        text: sources.length === 0 ? output : null,
      };
    }
    case "fetch": {
      const url =
        (facts?.kind === "fetch" ? facts.url : null) ??
        textIn(fields, ["url", "uri"]) ??
        tool.subject;
      const parts = url === null ? null : splitAddress(url);
      return {
        kind: "fetch",
        url,
        host: parts?.host ?? null,
        path: parts?.path ?? null,
        prompt: textIn(fields, ["prompt", "question"]),
        status: facts?.kind === "fetch" ? facts.status : null,
        text: output,
      };
    }
    case "agent":
      return {
        kind: "agent",
        title: textIn(fields, ["description", "title", "name"]) ?? tool.subject,
        role: textIn(fields, ["subagent_type", "agent", "agent_type"]),
        prompt: textIn(fields, ["prompt", "task", "message"]),
        report: output,
      };
    case "plan": {
      const plan = fields?.["plan"];
      return {
        kind: "plan",
        steps: stepsOf(fields),
        document: typeof plan === "string" && plan !== "" ? plan : null,
      };
    }
    case "other":
      return {
        kind: "other",
        ...toolName(tool.name),
        fields: fieldsShown(fields),
        payload: payloadOf(detail === null ? tool.output : detail.output),
      };
  }
}

const counted = /\bfound (\d+) (files?|match(?:es)?|results?|lines?)\b/iu;

export function toolLine(tool: ThreadTool): ToolLine {
  const fields = fieldsOf(tool.input);
  const facts = tool.facts;
  switch (tool.kind) {
    case "command": {
      const first = (tool.subject ?? "").split("\n", 1)[0] ?? "";
      const title = first.replace(/\s*\\$/u, "");
      return { title: title === "" ? null : title, aside: null, code: true, fact: null };
    }
    case "edit": {
      const path = textIn(fields, pathKeys) ?? tool.subject;
      const parts = path === null ? null : splitPath(path);
      const draft = drafted(fields);
      const added = (facts?.kind === "edit" ? facts.added : null) ?? draft?.added ?? null;
      const removed = (facts?.kind === "edit" ? facts.removed : null) ?? draft?.removed ?? null;
      return {
        title: parts?.name ?? null,
        aside: parts === null || parts.folder === "" ? null : parts.folder,
        code: true,
        fact:
          added !== null && removed !== null && added + removed > 0
            ? { type: "lines", added, removed }
            : tool.files > 1
              ? { type: "files", count: tool.files }
              : null,
      };
    }
    case "read": {
      const path =
        (facts?.kind === "read" ? facts.path : null) ?? textIn(fields, pathKeys) ?? tool.subject;
      const parts = path === null ? null : splitPath(path);
      const first =
        (facts?.kind === "read" ? facts.first : null) ?? numberIn(fields, ["offset", "start_line"]);
      const count =
        (facts?.kind === "read" ? facts.count : null) ?? numberIn(fields, ["limit", "line_count"]);
      return {
        title: parts?.name ?? null,
        aside: parts === null || parts.folder === "" ? null : parts.folder,
        code: true,
        fact:
          first === null && count === null
            ? null
            : {
                type: "range",
                first: first ?? 1,
                last: count === null ? null : (first ?? 1) + count - 1,
              },
      };
    }
    case "search": {
      const pattern = textIn(fields, ["pattern", "query", "regex", "glob"]);
      const told = tool.output === null ? null : counted.exec(tool.output);
      const matches = facts?.kind === "search" ? facts.matches : null;
      const scope =
        (facts?.kind === "search" ? facts.scope : null) ??
        (pattern === null ? null : textIn(fields, ["path", "directory"]));
      const filter = textIn(fields, ["glob", "type", "include"]);
      return {
        title: (facts?.kind === "search" ? facts.pattern : null) ?? pattern ?? tool.subject,
        aside:
          scope === null || filter === null || filter === pattern
            ? (scope ?? (filter === pattern ? null : filter))
            : `${scope} · ${filter}`,
        code: true,
        fact:
          matches !== null
            ? { type: "matches", count: matches }
            : told === null
              ? null
              : (told[2] ?? "").toLowerCase().startsWith("file")
                ? { type: "files", count: Number(told[1]) }
                : { type: "matches", count: Number(told[1]) },
      };
    }
    case "webSearch": {
      const sources = facts?.kind === "webSearch" ? facts.sources : null;
      return {
        title:
          (facts?.kind === "webSearch" ? facts.query : null) ??
          textIn(fields, ["query", "q", "search_query"]) ??
          tool.subject,
        aside: null,
        code: false,
        fact: sources === null ? null : { type: "sources", count: sources },
      };
    }
    case "fetch": {
      const url =
        (facts?.kind === "fetch" ? facts.url : null) ??
        textIn(fields, ["url", "uri"]) ??
        tool.subject;
      const parts = url === null ? null : splitAddress(url);
      return {
        title: parts?.host ?? url,
        aside: parts === null || parts.path === "" ? null : parts.path,
        code: false,
        fact: null,
      };
    }
    case "agent":
      return {
        title: textIn(fields, ["description", "title", "name"]) ?? tool.subject,
        aside: textIn(fields, ["subagent_type", "agent", "agent_type"]),
        code: false,
        fact: null,
      };
    case "plan": {
      const steps = stepsOf(fields);
      const current =
        steps.find((step) => step.state === "active") ??
        steps.find((step) => step.state === "pending");
      return {
        title: current?.text ?? null,
        aside: null,
        code: false,
        fact:
          steps.length === 0
            ? null
            : {
                type: "steps",
                done: steps.filter((step) => step.state === "complete").length,
                total: steps.length,
              },
      };
    }
    case "other": {
      const named = toolName(tool.name);
      const first = fieldsShown(fields).find((field) => field.plain);
      return {
        title:
          named.server === null
            ? (named.name ?? tool.subject)
            : `${named.server} · ${named.name ?? ""}`,
        aside: first === undefined ? null : (first.value.split("\n", 1)[0] ?? null),
        code: false,
        fact: null,
      };
    }
  }
}

const delegating = new Set(["launchchildren", "readchild", "cancelchild"]);

export function delegationTool(tool: ThreadTool): boolean {
  const name = toolName(tool.name).name ?? "";
  return tool.status !== "failed" && delegating.has(name.toLowerCase().replace(/[^a-z0-9]/gu, ""));
}

const quiet = new Set(["todowrite", "todoread", "updateplan"]);

export function quietTool(tool: ThreadTool): boolean {
  return (
    tool.kind === "plan" &&
    tool.status !== "failed" &&
    quiet.has((tool.name ?? "").toLowerCase().replace(/[^a-z0-9]/gu, ""))
  );
}
