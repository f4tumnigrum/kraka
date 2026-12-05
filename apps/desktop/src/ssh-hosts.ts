import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";

export interface SshPlaces {
  readonly config: string;
  readonly knownHosts: readonly string[];
  readonly configFlag: string | null;
}

const maxIncludeDepth = 8;
const maxFileBytes = 1_048_576;
const maxHosts = 500;
const plainHost = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?$/;

function words(line: string): string[] {
  const found: string[] = [];
  const pattern = /"([^"]*)"|(\S+)/g;
  for (const match of line.matchAll(pattern)) found.push(match[1] ?? match[2] ?? "");
  return found;
}

function directive(raw: string): { readonly key: string; readonly values: string[] } | null {
  const line = raw.trim();
  if (line === "" || line.startsWith("#")) return null;
  const split = /^([A-Za-z]+)\s*(?:=\s*|\s+)(.*)$/.exec(line);
  if (split === null) return null;
  return { key: (split[1] ?? "").toLowerCase(), values: words(split[2] ?? "") };
}

export function configHosts(text: string): { hosts: string[]; includes: string[] } {
  const hosts: string[] = [];
  const includes: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const found = directive(raw);
    if (found === null) continue;
    if (found.key === "include") includes.push(...found.values);
    if (found.key !== "host") continue;
    for (const name of found.values) if (plainHost.test(name)) hosts.push(name);
  }
  return { hosts, includes };
}

function knownName(field: string): string | null {
  if (field.startsWith("|") || field.startsWith("!") || /[*?]/.test(field)) return null;
  const bracketed = /^\[([^\]]+)\]:([0-9]{1,5})$/.exec(field);
  if (bracketed) {
    const [, host, port] = bracketed;
    if (host === undefined || !plainHost.test(host)) return null;
    return port === "22" ? host : `${host}:${port ?? ""}`;
  }
  return plainHost.test(field) ? field : null;
}

export function knownHostNames(text: string): string[] {
  const names: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith("@")) continue;
    const first = line.split(/\s+/, 1)[0] ?? "";
    for (const field of first.split(",")) {
      const name = knownName(field);
      if (name !== null) names.push(name);
    }
  }
  return names;
}

async function readText(file: string): Promise<string | null> {
  try {
    const text = await readFile(file, "utf8");
    return text.length > maxFileBytes ? text.slice(0, maxFileBytes) : text;
  } catch {
    return null;
  }
}

function wildcard(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
}

async function expand(pattern: string, base: string, home: string): Promise<string[]> {
  const path = pattern.startsWith("~/")
    ? join(home, pattern.slice(2))
    : isAbsolute(pattern)
      ? pattern
      : join(base, pattern);
  const name = basename(path);
  if (!/[*?]/.test(name)) return [path];
  if (/[*?]/.test(dirname(path))) return [];
  const directory = dirname(path);
  const match = wildcard(name);
  const listed = await readdir(directory).catch((): string[] => []);
  return listed
    .filter((each) => match.test(each))
    .sort()
    .map((each) => join(directory, each));
}

export async function readSshHosts(places: SshPlaces, home: string): Promise<string[]> {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const add = (name: string) => {
    if (seen.has(name) || ordered.length >= maxHosts) return;
    seen.add(name);
    ordered.push(name);
  };
  const base = dirname(places.config);
  const visit = async (file: string, depth: number) => {
    if (depth > maxIncludeDepth) return;
    const text = await readText(file);
    if (text === null) return;
    const found = configHosts(text);
    for (const name of found.hosts) add(name);
    for (const pattern of found.includes)
      for (const included of await expand(pattern, base, home)) await visit(included, depth + 1);
  };
  await visit(places.config, 0);
  const known: string[] = [];
  for (const file of places.knownHosts) {
    const text = await readText(file);
    if (text !== null) known.push(...knownHostNames(text));
  }
  for (const name of known.sort()) add(name);
  return ordered;
}

export function sshPlaces(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  overridable: boolean,
): SshPlaces {
  const config = overridable ? env["KRAKA_SSH_CONFIG"] : undefined;
  const known = overridable ? env["KRAKA_SSH_KNOWN_HOSTS"] : undefined;
  if (config !== undefined && config !== "")
    return {
      config,
      configFlag: config,
      knownHosts: known === undefined || known === "" ? [] : [known],
    };
  return {
    config: join(home, ".ssh", "config"),
    configFlag: null,
    knownHosts: [join(home, ".ssh", "known_hosts")],
  };
}
