import type {
  ToolActivityBody,
  ToolActivityFileChange,
  ToolActivitySource,
  ToolFacts,
  ToolKind,
} from "@kraka/protocol";
import type { AdapterToolFacts } from "../executor/adapter-events";
import { inputFields, summaryText } from "./tool-identity";

type Fields = Readonly<Record<string, unknown>> | null;

const cwdKeys = ["cwd", "workdir", "working_directory", "workingDirectory", "directory", "dir"];
const backgroundKeys = [
  "run_in_background",
  "runInBackground",
  "background",
  "is_background",
  "isBackground",
];
const pathKeys = [
  "file_path",
  "filePath",
  "path",
  "notebook_path",
  "paths",
  "files",
  "target_file",
];
const startLineKeys = ["offset", "start_line", "startLine", "line_start", "lineStart"];
const patternKeys = ["pattern", "query", "regex", "glob"];
const scopeKeys = ["path", "directory", "dir", "folder", "glob", "include"];
const queryKeys = ["query", "q", "search_query"];
const urlKeys = ["url", "uri"];
const sourceLimit = 50;
const urlLimit = 2048;

function found(fields: Fields, names: readonly string[], skip?: string) {
  if (!fields) return null;
  for (const key of names) {
    if (key === skip) continue;
    const value = fields[key];
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string" && first.length) return { key, text: summaryText(first) };
  }
  return null;
}
function text(fields: Fields, names: readonly string[]) {
  return found(fields, names)?.text ?? null;
}
function count(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const whole = Math.round(value);
  return Number.isSafeInteger(whole) && whole >= 0 ? whole : null;
}
function numbered(fields: Fields, names: readonly string[]) {
  if (!fields) return null;
  for (const key of names) {
    const value = count(fields[key]);
    if (value !== null) return value;
  }
  return null;
}
function bounded(value: string | undefined) {
  return value ? summaryText(value) : null;
}

export function patchLineCounts(patch: string): { insertions: number; deletions: number } | null {
  let insertions = 0,
    deletions = 0,
    old = 0,
    next = 0,
    loose = false,
    hunks = 0;
  for (const line of patch.split("\n")) {
    if (old > 0 || next > 0) {
      if (line.startsWith("+")) {
        insertions += 1;
        next -= 1;
      } else if (line.startsWith("-")) {
        deletions += 1;
        old -= 1;
      } else if (!line.startsWith("\\")) {
        old -= 1;
        next -= 1;
      }
      continue;
    }
    const placed = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (placed) {
      old = Number(placed[1] ?? 1);
      next = Number(placed[2] ?? 1);
      loose = false;
      hunks += 1;
    } else if (line.startsWith("@@")) {
      loose = true;
      hunks += 1;
    } else if (loose && !line.startsWith("+++ ") && !line.startsWith("--- ")) {
      if (line.startsWith("+")) insertions += 1;
      else if (line.startsWith("-")) deletions += 1;
    }
  }
  return hunks ? { insertions, deletions } : null;
}
function changeLineCounts(changes: readonly ToolActivityFileChange[]) {
  let insertions = 0,
    deletions = 0;
  if (!changes.length) return null;
  for (const change of changes) {
    const counted = change.patch === null ? null : patchLineCounts(change.patch);
    if (!counted) return null;
    insertions += counted.insertions;
    deletions += counted.deletions;
  }
  return { insertions, deletions };
}

function completedOutput(body: ToolActivityBody) {
  return body.status === "completed" && body.output.kind === "complete" ? body.output.text : null;
}
function lineCount(output: string) {
  if (!output.length) return 0;
  const rows = output.split("\n");
  if (rows.at(-1) === "") rows.pop();
  return rows.length;
}
function resultCount(output: string) {
  const stated =
    /^\s*(?:found\s+)?(\d+)\s+(?:match|matches|matching|file|files|result|results)\b/i.exec(output);
  if (stated) return count(Number(stated[1]));
  if (/^\s*no\s+(?:\w+\s+)?(?:match|matches|files|results)\b/i.test(output)) return 0;
  return output.split("\n").filter((row) => row.trim().length).length;
}

export function boundedSources(
  sources: readonly { url: string; title: string | null }[],
): ToolActivitySource[] {
  const kept = new Map<string, string | null>();
  for (const source of sources) {
    const url = source.url.slice(0, urlLimit);
    if (!url.length) continue;
    const title = source.title ? summaryText(source.title) : null;
    if (kept.has(url)) {
      if (kept.get(url) === null && title !== null) kept.set(url, title);
    } else if (kept.size < sourceLimit) kept.set(url, title);
  }
  return [...kept].map(([url, title]) => ({ url, title }));
}
export function outputSources(output: string): ToolActivitySource[] {
  const titles = new Map<string, string>();
  for (const link of output.matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g))
    if (link[1] && link[2] && !titles.has(link[2])) titles.set(link[2], link[1]);
  for (const pair of output.matchAll(
    /"title"\s*:\s*("(?:[^"\\\n]|\\.)*")\s*,\s*"url"\s*:\s*"(https?:\/\/[^"\s]+)"/g,
  )) {
    if (!pair[1] || !pair[2] || titles.has(pair[2])) continue;
    try {
      const title: unknown = JSON.parse(pair[1]);
      if (typeof title === "string" && title.length) titles.set(pair[2], title);
    } catch {}
  }
  const sources: { url: string; title: string | null }[] = [];
  for (const link of output.matchAll(/https?:\/\/[^\s"'<>)\]}]+/g)) {
    const url = titles.has(link[0]) ? link[0] : link[0].replace(/[.,;:!?]+$/, "");
    sources.push({ url, title: titles.get(url) ?? null });
  }
  return boundedSources(sources);
}

export function toolFacts(options: {
  prior: ToolFacts | undefined;
  kind: ToolKind;
  inputJson: string | null;
  body: ToolActivityBody;
  ended: boolean;
  reported: AdapterToolFacts | undefined;
}): ToolFacts | undefined {
  const { prior, kind, body, ended, reported } = options;
  const fields = inputFields(options.inputJson);
  const output = ended ? completedOutput(body) : null;
  switch (kind) {
    case "command": {
      const before = prior?.kind === kind ? prior : null;
      return {
        kind,
        cwd: bounded(reported?.cwd) ?? before?.cwd ?? text(fields, cwdKeys),
        background:
          reported?.background === true ||
          before?.background === true ||
          backgroundKeys.some((key) => fields?.[key] === true),
        durationMs: count(reported?.durationMs) ?? before?.durationMs ?? null,
      };
    }
    case "edit": {
      const lines = changeLineCounts(body.changes);
      return { kind, insertions: lines?.insertions ?? null, deletions: lines?.deletions ?? null };
    }
    case "read": {
      const before = prior?.kind === kind ? prior : null;
      return {
        kind,
        path: before?.path ?? text(fields, pathKeys),
        startLine:
          count(reported?.startLine) ?? before?.startLine ?? numbered(fields, startLineKeys),
        lineCount:
          count(reported?.lineCount) ??
          before?.lineCount ??
          (output === null ? null : lineCount(output)),
      };
    }
    case "search": {
      const before = prior?.kind === kind ? prior : null;
      const pattern = found(fields, patternKeys);
      return {
        kind,
        pattern: before?.pattern ?? pattern?.text ?? null,
        scope: before?.scope ?? found(fields, scopeKeys, pattern?.key)?.text ?? null,
        matches:
          count(reported?.matches) ??
          before?.matches ??
          (output === null ? null : resultCount(output)),
      };
    }
    case "webSearch": {
      const before = prior?.kind === kind ? prior : null;
      return {
        kind,
        query: before?.query ?? text(fields, queryKeys),
        sources: body.sources?.length ?? before?.sources ?? null,
      };
    }
    case "fetch": {
      const before = prior?.kind === kind ? prior : null;
      return {
        kind,
        url: before?.url ?? text(fields, urlKeys),
        status: count(reported?.httpStatus) ?? before?.status ?? null,
      };
    }
    case "agent": {
      const before = prior?.kind === kind ? prior : null;
      return {
        kind,
        childThreadId: before?.childThreadId ?? null,
        taskId: bounded(reported?.taskId) ?? before?.taskId ?? null,
      };
    }
    default:
      return undefined;
  }
}
