export interface RepositoryReference {
  readonly source: string;
  readonly host: string;
  readonly owner: string;
  readonly name: string;
}

export type PaletteInput =
  | { readonly kind: "empty" }
  | { readonly kind: "path"; readonly text: string }
  | { readonly kind: "repository"; readonly text: string }
  | { readonly kind: "filter"; readonly text: string };

export interface PickerSplit {
  readonly location: string;
  readonly input: string;
}

const defaultHost = "github.com";
const forgeHosts = new Set(["github.com", "gitlab.com", "bitbucket.org", "codeberg.org"]);
const segment = /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;
const owner = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const scp = /^(?:[A-Za-z0-9._][A-Za-z0-9._-]*@)?([A-Za-z0-9.-]+):(.+)$/;

function pathLike(text: string): boolean {
  return (
    text.startsWith("/") ||
    text.startsWith("~") ||
    text.startsWith(".") ||
    text.startsWith("\\\\") ||
    /^[A-Za-z]:(?:[\\/]|$)/.test(text)
  );
}

function urlLike(text: string): boolean {
  return scheme.test(text) || /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:/.test(text);
}

function shorthand(text: string): boolean {
  const parts = text.split("/");
  return parts.length === 2 && owner.test(parts[0] ?? "") && segment.test(parts[1] ?? "");
}

export function classifyInput(raw: string): PaletteInput {
  const text = raw.trim();
  if (text === "") return { kind: "empty" };
  if (urlLike(text)) return { kind: "repository", text };
  if (pathLike(text)) return { kind: "path", text: raw.trimStart() };
  if (shorthand(text)) return { kind: "repository", text };
  return { kind: "filter", text };
}

function named(host: string, path: readonly string[], source: string): RepositoryReference | null {
  const parts = path.filter((part) => part !== "");
  const forge = forgeHosts.has(host);
  const kept = forge && host !== "gitlab.com" ? parts.slice(0, 2) : parts;
  if (kept.length < 2) return null;
  const name = (kept.at(-1) ?? "").replace(/\.git$/, "");
  const owners = kept.slice(0, -1);
  if (
    !segment.test(name) ||
    name === "." ||
    name === ".." ||
    !owners.every((part) => segment.test(part))
  )
    return null;
  return { source, host, owner: owners.join("/"), name };
}

export function repositoryReference(raw: string): RepositoryReference | null {
  const source = raw.trim();
  if (source === "" || /[\s\p{Cc}]/u.test(source) || source.startsWith("-")) return null;
  if (scheme.test(source)) {
    const url = URL.parse(source);
    if (url === null) return null;
    if (url.protocol === "file:") {
      const name = (
        url.pathname
          .split("/")
          .filter((part) => part !== "")
          .at(-1) ?? ""
      ).replace(/\.git$/, "");
      return segment.test(name) ? { source, host: "", owner: "", name } : null;
    }
    if (url.protocol !== "https:" && url.protocol !== "ssh:") return null;
    if (url.password !== "") return null;
    return named(url.hostname.toLowerCase(), url.pathname.split("/"), source);
  }
  const remote = scp.exec(source);
  if (remote !== null && (remote[1] ?? "").includes(".")) {
    return named((remote[1] ?? "").toLowerCase(), (remote[2] ?? "").split("/"), source);
  }
  if (shorthand(source)) return named(defaultHost, source.split("/"), source);
  const parts = source.split("/");
  const host = (parts[0] ?? "").toLowerCase();
  if (parts.length >= 3 && forgeHosts.has(host)) return named(host, parts.slice(1), source);
  return null;
}

export function splitTyped(text: string): PickerSplit | null {
  const cut = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
  if (cut < 0) return null;
  return { location: text.slice(0, cut + 1), input: text.slice(cut + 1) };
}
