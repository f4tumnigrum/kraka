export type Separator = "/" | "\\";

export interface PathParts {
  readonly root: string;
  readonly segments: readonly string[];
}

export interface TypedPath {
  readonly directory: string;
  readonly partial: string;
}

export interface Crumb {
  readonly label: string;
  readonly path: string;
}

const drive = /^([A-Za-z]):(?:[\\/]|$)/;
const share = /^\\\\([^\\/]+)[\\/]([^\\/]+)(?:[\\/]|$)/;

export function windowsPath(path: string): boolean {
  return drive.test(path) || share.test(path);
}

export function separatorFor(path: string, fallback: Separator): Separator {
  if (windowsPath(path)) return "\\";
  if (path.startsWith("/")) return "/";
  return fallback;
}

export function absolutePath(path: string): boolean {
  return path.startsWith("/") || windowsPath(path);
}

function pieces(rest: string, separator: Separator): string[] {
  const split = separator === "\\" ? rest.split(/[\\/]/) : rest.split("/");
  return split.filter((part) => part !== "" && part !== ".");
}

function resolved(segments: readonly string[]): string[] {
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === "..") out.pop();
    else out.push(segment);
  }
  return out;
}

export function pathParts(path: string, separator: Separator): PathParts | null {
  const unc = share.exec(path);
  if (unc !== null) {
    const root = `\\\\${unc[1] ?? ""}\\${unc[2] ?? ""}\\`;
    return { root, segments: resolved(pieces(path.slice(unc[0].length), "\\")) };
  }
  const letter = drive.exec(path);
  if (letter !== null) {
    const root = `${(letter[1] ?? "").toUpperCase()}:\\`;
    return { root, segments: resolved(pieces(path.slice(2), "\\")) };
  }
  if (path.startsWith("/")) return { root: "/", segments: resolved(pieces(path, separator)) };
  return null;
}

export function joinParts(parts: PathParts): string {
  const separator: Separator = parts.root === "/" ? "/" : "\\";
  return parts.root + parts.segments.join(separator);
}

export function normalPath(path: string, separator: Separator): string | null {
  const parts = pathParts(path, separator);
  return parts === null ? null : joinParts(parts);
}

export function parentOf(path: string, separator: Separator): string | null {
  const parts = pathParts(path, separator);
  if (parts === null || parts.segments.length === 0) return null;
  return joinParts({ root: parts.root, segments: parts.segments.slice(0, -1) });
}

export function childOf(path: string, name: string, separator: Separator): string {
  const parts = pathParts(path, separator);
  if (parts === null) return path;
  return joinParts({ root: parts.root, segments: [...parts.segments, name] });
}

export function lastSegmentOf(path: string, separator: Separator): string {
  const parts = pathParts(path, separator);
  return parts?.segments.at(-1) ?? parts?.root ?? path;
}

export function expandHome(input: string, home: string, separator: Separator): string {
  if (input === "~") return home;
  if (input.startsWith("~/") || (separator === "\\" && input.startsWith("~\\"))) {
    return home.replace(/[\\/]+$/, "") + separator + input.slice(2);
  }
  if (input === "." || input.startsWith("./") || (separator === "\\" && input.startsWith(".\\"))) {
    return input.length <= 2 ? home : home.replace(/[\\/]+$/, "") + separator + input.slice(2);
  }
  return input;
}

export function insideHome(path: string, home: string, separator: Separator): boolean {
  const target = pathParts(path, separator);
  const base = pathParts(home, separator);
  if (target === null || base === null || target.root !== base.root) return false;
  const fold = (value: string): string => (separator === "\\" ? value.toLowerCase() : value);
  return (
    target.segments.length >= base.segments.length &&
    base.segments.every((segment, at) => fold(segment) === fold(target.segments[at] ?? ""))
  );
}

export function tildePath(path: string, home: string, separator: Separator): string {
  if (!insideHome(path, home, separator)) return path;
  const target = pathParts(path, separator);
  const base = pathParts(home, separator);
  if (target === null || base === null) return path;
  const rest = target.segments.slice(base.segments.length);
  return rest.length === 0 ? "~" : `~${separator}${rest.join(separator)}`;
}

export function typedPath(input: string, home: string, separator: Separator): TypedPath | null {
  if (input === "~" || input === ".") {
    const own = normalPath(home, separator);
    return own === null ? null : { directory: own, partial: "" };
  }
  const expanded = expandHome(input, home, separator);
  if (!absolutePath(expanded)) return null;
  const parts = pathParts(expanded, separator);
  if (parts === null) return null;
  const ends = separator === "\\" ? /[\\/]$/.test(expanded) : expanded.endsWith("/");
  const tail = expanded.split(separator === "\\" ? /[\\/]/ : "/").at(-1) ?? "";
  const typing = !ends && tail !== "" && tail !== "." && tail !== ".." && parts.segments.length > 0;
  if (!typing) return { directory: joinParts(parts), partial: "" };
  return {
    directory: joinParts({ root: parts.root, segments: parts.segments.slice(0, -1) }),
    partial: parts.segments.at(-1) ?? "",
  };
}

export function withSeparator(path: string, separator: Separator): string {
  return /[\\/]$/.test(path) ? path : path + separator;
}

export function crumbsOf(path: string, home: string, separator: Separator): readonly Crumb[] {
  const parts = pathParts(path, separator);
  if (parts === null) return [];
  const base = pathParts(home, separator);
  const homed = base !== null && insideHome(path, home, separator);
  const skip = homed ? base.segments.length : 0;
  const crumbs: Crumb[] = [
    homed
      ? { label: "~", path: joinParts(base) }
      : { label: parts.root === "/" ? "/" : parts.root.replace(/\\$/, ""), path: parts.root },
  ];
  parts.segments.forEach((segment, at) => {
    if (at < skip) return;
    crumbs.push({
      label: segment,
      path: joinParts({ root: parts.root, segments: parts.segments.slice(0, at + 1) }),
    });
  });
  return crumbs;
}

export function shortPath(path: string, limit: number): string {
  if (path.length <= limit) return path;
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const last = cut === -1 ? path : path.slice(cut);
  if (last.length + 2 >= limit) return `…${last.slice(-(limit - 1))}`;
  const slice = path.slice(0, Math.max(1, limit - last.length - 1));
  const boundary = Math.max(slice.lastIndexOf("/"), slice.lastIndexOf("\\"));
  return `${boundary > 0 ? slice.slice(0, boundary + 1) : slice}…${last}`;
}
