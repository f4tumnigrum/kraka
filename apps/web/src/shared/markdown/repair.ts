import { calloutKindOf, calloutKinds } from "./nodes";

const fenceLine = /^[ \t>]*(`{3,}|~{3,})([^\n]*)$/gm;
const markerOnly =
  /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)]?)(?:[ \t]+\[[ xX]?\]?)?[ \t]*)?(?:#{1,6}|`{1,2}|~{1,2}|=+|-+|_+|\*+|\||:+)?[ \t]*$/;
const calloutLine = /^[ \t>]*:{3,}[ \t]*([A-Za-z]*)$/;
const alertLine = /^[ \t]*>[ \t>]*\[(?:!([A-Za-z]*)(\])?)?[ \t]*$/;
const abbrPartial = /^[ \t>]*\*\[[^\]]*(?:\](?::[ \t]*)?)?$/;
const abbrLine = /^[ \t>]*\*\[[^\]]+\]:/;
const noteLine = /^[ \t>]*\[\^[^\s\]]*\]?[ \t]*$/;
const openEmoji = /(^|\s):[a-z0-9_+-]*$/;
const pipeLine = /^[ \t]*\|/;
const ruleLine = /^[ \t]*\|?[ \t:|-]*$/;
const openAutolink = /<((?:https?:\/\/|mailto:)[^\s<>]*)$/;
const wordChar = /[\p{L}\p{N}]/u;
const spaceChar = /\s/;

interface Opener {
  readonly char: string;
  size: number;
  readonly at: number;
}

function openFence(source: string): { readonly char: string; readonly size: number } | null {
  let open: { readonly char: string; readonly size: number } | null = null;
  fenceLine.lastIndex = 0;
  for (let match = fenceLine.exec(source); match !== null; match = fenceLine.exec(source)) {
    const marks = match[1] ?? "";
    const rest = match[2] ?? "";
    const char = marks.charAt(0);
    if (open === null) {
      if (char === "~" || !rest.includes("`")) {
        open = { char, size: marks.length };
      }
    } else if (char === open.char && marks.length >= open.size && rest.trim() === "") {
      open = null;
    }
  }
  return open;
}

function runEnd(line: string, at: number, char: string): number {
  let end = at;
  while (end < line.length && line[end] === char) {
    end += 1;
  }
  return end;
}

function closingTicks(line: string, from: number, size: number): number {
  let at = from;
  while (at < line.length) {
    const next = line.indexOf("`", at);
    if (next === -1) {
      return -1;
    }
    const end = runEnd(line, next, "`");
    if (end - next === size) {
      return next;
    }
    at = end;
  }
  return -1;
}

function closingParen(line: string, from: number): number {
  let depth = 1;
  for (let at = from; at < line.length; at += 1) {
    const char = line[at];
    if (char === "\\") {
      at += 1;
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
      if (depth === 0) {
        return at;
      }
    }
  }
  return -1;
}

interface Script {
  readonly char: string;
  readonly at: number;
}

interface Closer {
  readonly at: number;
  readonly size: number;
  readonly lead: number;
  readonly text: string;
}

function closeInline(line: string): string {
  const stack: Opener[] = [];
  const brackets: number[] = [];
  const notes = new Set<number>();
  let script = null as Script | null;
  let code: { readonly at: number; readonly size: number } | null = null;
  let link: { readonly open: number; readonly close: number } | null = null;
  const drops: number[] = [];
  const literal = (open: number): boolean => open > 0 && wordChar.test(line.charAt(open - 1));
  const footnote = (open: number): boolean => line[open + 1] === "^" || notes.has(open);
  let dangling = 0;
  let noted = false;
  const delimit = (char: string, from: number, end: number, size: number): void => {
    const before = from === 0 ? " " : line.charAt(from - 1);
    const after = line.charAt(end);
    const closes =
      from > 0 &&
      !spaceChar.test(before) &&
      (char !== "_" || after === "" || !wordChar.test(after));
    const opens =
      after !== "" && !spaceChar.test(after) && (char !== "_" || !wordChar.test(before));
    let left = size;
    while (closes && left > 0) {
      let index = stack.length - 1;
      while (index >= 0 && stack[index]?.char !== char) {
        index -= 1;
      }
      const top = stack[index];
      if (top === undefined) {
        break;
      }
      const used = Math.min(top.size, left);
      top.size -= used;
      left -= used;
      stack.length = top.size === 0 ? index : index + 1;
    }
    if (left > 0 && opens) {
      stack.push({ char, size: left, at: end - left });
    }
    dangling = left > 0 && after === "" ? left : 0;
  };
  let at = 0;
  scan: while (at < line.length) {
    const char = line.charAt(at);
    const note = noted;
    noted = false;
    switch (char) {
      case "\\":
        dangling = at + 1 >= line.length ? 1 : 0;
        at += 2;
        break;
      case "`": {
        const end = runEnd(line, at, "`");
        const close = closingTicks(line, end, end - at);
        if (close === -1) {
          code = { at, size: end - at };
          break scan;
        }
        at = close + (end - at);
        break;
      }
      case "*":
      case "_": {
        const end = runEnd(line, at, char);
        delimit(char, at, end, end - at);
        at = end;
        break;
      }
      case "=": {
        const end = runEnd(line, at, char);
        const odd = (end - at) % 2;
        if (end - at > odd) {
          delimit(char, at, end, end - at - odd);
        } else {
          dangling = 0;
        }
        if (end >= line.length) {
          dangling += odd;
        }
        at = end;
        break;
      }
      case "~":
      case "^": {
        const end = runEnd(line, at, char);
        const after = line.charAt(end);
        if (end - at > 1) {
          if (char === "~") {
            delimit(char, at, end, end - at);
          } else {
            dangling = 0;
          }
        } else if (char === "^" && after === "[") {
          noted = true;
          dangling = 0;
        } else if (char === "^" && brackets.at(-1) === at - 1) {
          dangling = 0;
        } else if (script?.char === char) {
          script = null;
          dangling = 0;
        } else if (after === "") {
          dangling = 1;
        } else {
          if (script === null && !spaceChar.test(after)) {
            script = { char, at };
          }
          dangling = 0;
        }
        at = end;
        break;
      }
      case "[":
        if (note) {
          notes.add(at);
        }
        brackets.push(at);
        at += 1;
        break;
      case "]": {
        const open = brackets.pop();
        if (open !== undefined && line[at + 1] === "(") {
          const close = closingParen(line, at + 2);
          if (close === -1) {
            link = { open, close: at };
            break scan;
          }
          at = close + 1;
          break;
        }
        if (open !== undefined && at + 1 >= line.length && !literal(open) && !footnote(open)) {
          drops.push(open, at);
        }
        at += 1;
        break;
      }
      default:
        if (script !== null && spaceChar.test(char)) {
          script = null;
        }
        at += 1;
    }
  }

  const unclosed = brackets.at(-1);
  let held: number | null = null;
  if (link === null && unclosed !== undefined && !notes.has(unclosed)) {
    if (code === null && line[unclosed + 1] === "^" && !spaceChar.test(line.slice(unclosed + 2))) {
      held = unclosed;
    } else if (!literal(unclosed)) {
      drops.push(unclosed);
      if (line[unclosed - 1] === "!") {
        drops.push(unclosed - 1);
      }
    }
  }
  let out = line;
  let openers: readonly Opener[] = stack;
  let scripts: readonly Script[] = [];
  if (code !== null) {
    const content = line.slice(code.at + code.size).replace(/`+$/, "");
    out =
      content.trim() === ""
        ? line.slice(0, code.at)
        : line.slice(0, code.at + code.size) + content + "`".repeat(code.size);
  } else if (link !== null) {
    const from = link.open;
    out = `${line.slice(0, link.close + 1)}()`;
    openers = stack.filter((opener) => opener.at < from);
  } else {
    out = line
      .slice(0, held ?? line.length - dangling)
      .replace(openAutolink, "$1")
      .replace(openEmoji, "$1");
    const limit = held ?? line.length;
    openers = stack.filter((opener) => opener.at < limit);
    if (script !== null && script.at < limit) {
      const from = script.at;
      openers = openers.filter((opener) => opener.at < from);
      scripts = [script];
    }
  }
  const gone = drops.filter((index) => index < out.length).sort((first, second) => second - first);
  for (const index of gone) {
    out = out.slice(0, index) + out.slice(index + 1);
  }
  const closers: Closer[] = [
    ...openers.map((opener) => ({
      at: opener.at,
      size: opener.size,
      lead: 0,
      text: opener.char.repeat(opener.size),
    })),
    ...scripts.map((open) => ({ at: open.at, size: 1, lead: 0, text: open.char })),
    ...brackets
      .filter((open) => notes.has(open) && open < (held ?? line.length))
      .map((open) => ({ at: open, size: 1, lead: 1, text: "]" })),
  ];
  closers.sort((first, second) => second.at - first.at);
  for (const closer of closers) {
    const start = closer.at - gone.filter((dropped) => dropped < closer.at).length;
    const body = out.trimEnd();
    out =
      start + closer.size >= body.length
        ? out.slice(0, start - closer.lead)
        : body + closer.text + out.slice(body.length);
  }
  return out;
}

function lineBefore(
  source: string,
  end: number,
): { readonly text: string; readonly start: number } | null {
  if (end <= 0) {
    return null;
  }
  const start = source.lastIndexOf("\n", end - 2) + 1;
  return { text: source.slice(start, end - 1), start };
}

function heldTable(source: string, cut: number, line: string): number | null {
  const previous = lineBefore(source, cut);
  if (line.trim() === "") {
    if (previous === null || !pipeLine.test(previous.text)) {
      return null;
    }
    const earlier = lineBefore(source, previous.start);
    return earlier !== null && pipeLine.test(earlier.text) ? null : previous.start;
  }
  if (!pipeLine.test(line)) {
    return null;
  }
  if (previous === null || !pipeLine.test(previous.text)) {
    return cut;
  }
  const earlier = lineBefore(source, previous.start);
  return (earlier === null || !pipeLine.test(earlier.text)) && ruleLine.test(line)
    ? previous.start
    : null;
}

function markerLine(line: string): boolean | null {
  const callout = calloutLine.exec(line);
  if (callout !== null) {
    const word = (callout[1] ?? "").toLowerCase();
    return calloutKindOf(word) === null && calloutKinds.some((kind) => kind.startsWith(word));
  }
  const alert = alertLine.exec(line);
  if (alert !== null) {
    return alert[2] === undefined;
  }
  if (abbrPartial.test(line) || noteLine.test(line)) {
    return true;
  }
  return abbrLine.test(line) ? false : null;
}

export function repair(source: string): string {
  const cut = source.lastIndexOf("\n") + 1;
  const line = source.slice(cut);
  const fenced = openFence(source);
  if (fenced !== null) {
    const body = line.replace(/^[ \t>]*/, "");
    const partial =
      body !== "" && body.length < fenced.size && runEnd(body, 0, fenced.char) === body.length;
    return partial ? source.slice(0, cut) : source;
  }
  const held = heldTable(source, cut, line);
  if (held !== null) {
    return source.slice(0, held);
  }
  if (line.trim() === "") {
    return source;
  }
  if (markerOnly.test(line)) {
    return source.slice(0, cut);
  }
  const marker = markerLine(line);
  if (marker !== null) {
    return marker ? source.slice(0, cut) : source;
  }
  const closed = closeInline(line);
  return markerOnly.test(closed) ? source.slice(0, cut) : source.slice(0, cut) + closed;
}
