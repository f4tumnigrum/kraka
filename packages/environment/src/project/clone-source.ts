import type { ProjectCreationFailure } from "@kraka/protocol";

export const DEFAULT_FORGE_HOST = "github.com";
const forgeHosts = new Set(["github.com", "gitlab.com", "bitbucket.org", "codeberg.org"]);
const segment = /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;
const hostName =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;

export type CloneSource =
  | { kind: "local"; path: string }
  | { kind: "remote"; url: string; transport: "https" | "ssh"; host: string }
  | { kind: "unsupported" };

const unsupported = { kind: "unsupported" } as const;
function safeSegments(parts: string[]) {
  return parts.length > 0 && parts.every((p) => segment.test(p) && p !== "." && p !== "..");
}
function forgeClone(host: string, path: string[]): CloneSource {
  const cut = host === "gitlab.com" ? path.indexOf("-") : 2;
  const repo = (cut < 0 ? path : path.slice(0, cut)).map((p, i, all) =>
    i === all.length - 1 ? p.replace(/\.git$/, "") : p,
  );
  if (repo.length < 2 || !safeSegments(repo)) return unsupported;
  return { kind: "remote", url: `https://${host}/${repo.join("/")}.git`, transport: "https", host };
}

export function parseCloneSource(raw: string, defaultHost = DEFAULT_FORGE_HOST): CloneSource {
  const source = raw.trim();
  if (
    !source ||
    source.length > 2048 ||
    source.startsWith("-") ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: A clone source holds no control characters.
    /[\s\0-\x1f\x7f]/.test(source) ||
    /^(?:ext|fd)::/i.test(source) ||
    source.includes("::")
  )
    return unsupported;
  if (/^file:/i.test(source)) return { kind: "local", path: source };
  if (/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(source)) return { kind: "local", path: source };
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(source)) {
    let url: URL, path: string[];
    try {
      url = new URL(source);
      path = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    } catch {
      return unsupported;
    }
    const host = url.hostname.toLowerCase();
    if (!hostName.test(host) || url.password) return unsupported;
    if (url.protocol === "https:") {
      if (url.username) return unsupported;
      if (forgeHosts.has(host) && !url.port) return forgeClone(host, path);
      if (!path.length || path.some((p) => p === ".." || p.startsWith("-"))) return unsupported;
      return {
        kind: "remote",
        url: `https://${url.host}${url.pathname}`,
        transport: "https",
        host,
      };
    }
    if (url.protocol === "ssh:") {
      if (url.username.startsWith("-") || url.pathname.length < 2 || url.search || url.hash)
        return unsupported;
      return { kind: "remote", url: url.href, transport: "ssh", host };
    }
    return unsupported;
  }
  const scp = /^(?:([A-Za-z0-9._][A-Za-z0-9._-]*)@)?([^/:@]+):(.+)$/.exec(source);
  if (scp?.[2] && scp[3]) {
    const host = scp[2].toLowerCase();
    if (!hostName.test(host) || (!scp[1] && !host.includes("."))) return unsupported;
    if (scp[3].startsWith("-") || scp[3].split("/").includes("..")) return unsupported;
    return { kind: "remote", url: source, transport: "ssh", host };
  }
  const short = source.split("/");
  if (short.length === 2 && /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(short[0] ?? ""))
    return forgeClone(defaultHost, short);
  if (short.length >= 3 && forgeHosts.has((short[0] ?? "").toLowerCase()))
    return forgeClone((short[0] ?? "").toLowerCase(), short.slice(1));
  return unsupported;
}

export function cloneConfiguration(transport: "file" | "https" | "ssh", hooks: string) {
  const allowed = transport === "file" ? ["file"] : ["https", "ssh"];
  return [
    "-c",
    hooks,
    "-c",
    "protocol.allow=never",
    ...allowed.flatMap((name) => ["-c", `protocol.${name}.allow=always`]),
    "-c",
    "submodule.recurse=false",
    "-c",
    "core.askPass=",
    "-c",
    "credential.interactive=false",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.protectNTFS=true",
    "-c",
    "core.protectHFS=true",
  ];
}

export function cloneArguments(input: {
  transport: "file" | "https" | "ssh";
  hooks: string;
  url: string;
  target: string;
  extra?: readonly string[];
  platform?: NodeJS.Platform;
}) {
  if (input.url.startsWith("-") || input.target.startsWith("-"))
    throw Error("Clone arguments must not look like options");
  return [
    "git",
    ...((input.platform ?? process.platform) === "win32" ? ["-c", "core.longpaths=true"] : []),
    ...cloneConfiguration(input.transport, input.hooks),
    "clone",
    "--progress",
    "--no-recurse-submodules",
    "--template=",
    ...(input.extra ?? []),
    "--",
    input.url,
    input.target,
  ];
}

export function cloneEnvironment(
  transport: "file" | "https" | "ssh",
  inherited: Record<string, string | undefined> = process.env,
) {
  const ssh = inherited.GIT_SSH_COMMAND?.trim() || "ssh";
  return {
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    SSH_ASKPASS_REQUIRE: "never",
    GCM_INTERACTIVE: "never",
    GIT_ALLOW_PROTOCOL: transport === "file" ? "file" : "https:ssh",
    GIT_SSH_COMMAND: `${ssh} -o BatchMode=yes`,
  };
}

const failures: [ProjectCreationFailure, RegExp][] = [
  [
    "unsupportedSource",
    /transport '[^']*' not allowed|unable to find remote helper|unsupported protocol|protocol '[^']*' is not supported/i,
  ],
  [
    "authenticationRequired",
    /terminal prompts disabled|could not read (?:username|password)|no such device or address|askpass/i,
  ],
  [
    "authenticationFailed",
    /authentication failed|permission denied \(|host key verification failed|returned error: 40[13]\b|invalid username or (?:password|token)|bad credentials/i,
  ],
  [
    "repositoryNotFound",
    /repository (?:'[^']*' )?not found|does not appear to be a git repository|returned error: 404\b|project you were looking for could not be found|no such repository/i,
  ],
  [
    "hostUnreachable",
    /could not resolve (?:host|hostname)|connection (?:refused|timed out|reset)|operation timed out|network is unreachable|failed to connect to|ssh: connect to host|no route to host|could not connect to server|ssl (?:certificate|connect)|unexpected disconnect|the remote end hung up unexpectedly/i,
  ],
];
export function cloneFailure(lines: readonly string[]): ProjectCreationFailure {
  const text = lines.join("\n");
  for (const [reason, pattern] of failures) if (pattern.test(text)) return reason;
  return "gitFailed";
}
