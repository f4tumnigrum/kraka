import * as v from "valibot";
import {
  AuthorizationTargetSchema,
  EnvironmentIdSchema,
  EnvironmentIdentitySchema,
  PairingInviteIdSchema,
  PairingRequestIdSchema,
  type DesktopAddProblem,
  type EnvironmentId,
  type EnvironmentIdentity,
} from "@kraka/protocol";
import { remoteScript, sshFailureOf, type SshCommand, type SshResult } from "../ssh-command";

export type Remote<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: DesktopAddProblem; readonly detail: string | null };

export interface RemoteSystem {
  readonly system: string;
  readonly os: "darwin" | "linux" | null;
  readonly arch: "arm64" | "x64" | null;
  readonly libc: "glibc" | "musl" | null;
  readonly launcher: string | null;
  readonly version: string | null;
}

export interface RemoteHost {
  readonly environmentId: EnvironmentId;
  readonly port: number;
}

export interface RemoteInvite {
  readonly inviteId: v.InferOutput<typeof PairingInviteIdSchema>;
  readonly identity: EnvironmentIdentity;
}

export interface RemoteApplication {
  readonly inviteId: string;
  readonly requestId: string;
  readonly code: string;
  readonly waiting: boolean;
}

export interface LocalRelease {
  readonly version: string;
  readonly digest: string;
  readonly directory: string;
}

const locate =
  'k="$HOME/.kraka/bin/kraka"; if [ -x "$k" ]; then :; else k=$(command -v kraka 2>/dev/null || true); fi';
const required = `${locate}; if [ -z "$k" ]; then echo "kraka is not installed" >&2; exit 127; fi`;

export const remoteScripts = {
  probe: `${locate}; echo "system $(uname -s -m)"; if [ "$(uname -s)" = Linux ]; then if ls /lib/ld-musl-* >/dev/null 2>&1; then echo "libc musl"; else echo "libc glibc"; fi; fi; if [ -n "$k" ]; then echo "kraka $k"; a="$(dirname "$k")/active.json"; if [ -f "$a" ]; then echo "release $(cat "$a")"; fi; fi`,
  install:
    'set -e; umask 022; r="$HOME/.kraka"; t="$r/releases/$1"; mkdir -p "$r/releases"; d() { (sha256sum "$1" 2>/dev/null || shasum -a 256 "$1") | cut -d " " -f 1; }; if [ -f "$t/kraka" ]; then cat >/dev/null; if [ "$(d "$t/kraka")" = "$2" ]; then :; else echo "the installed release does not match" >&2; exit 4; fi; else s=$(mktemp -d "$r/releases/.install-XXXXXX"); if tar -xzf - -C "$s" && [ -f "$s/kraka" ] && [ -f "$s/active.json" ] && [ "$(d "$s/kraka")" = "$2" ]; then chmod 755 "$s" "$s/kraka"; mv "$s" "$t"; else rm -rf "$s"; echo "the release did not arrive intact" >&2; exit 3; fi; fi; ln -sfn "releases/$1" "$r/bin"; echo "kraka $r/bin/kraka"',
  ensure: `${required}; exec "$k" ensure --json`,
  invite: `${required}; exec "$k" device invite --json`,
  pending: `${required}; exec "$k" device pending --json`,
  approve: `${required}; exec "$k" device approve "$1"`,
} as const;

const limits = {
  probeMs: 30_000,
  installMs: 600_000,
  ensureMs: 90_000,
  ownerMs: 30_000,
} as const;

const ReleaseSchema = v.object({ version: v.pipe(v.string(), v.regex(/^[0-9A-Za-z.+-]{1,64}$/)) });
const EnsuredSchema = v.object({
  kind: v.picklist(["running", "started"]),
  publication: v.object({ environmentId: EnvironmentIdSchema, endpoint: v.string() }),
});
const InviteSchema = v.object({
  inviteId: PairingInviteIdSchema,
  identity: EnvironmentIdentitySchema,
  target: AuthorizationTargetSchema,
});
const PendingSchema = v.array(
  v.object({
    inviteId: PairingInviteIdSchema,
    requestId: PairingRequestIdSchema,
    confirmationCode: v.pipe(v.string(), v.regex(/^\d{6}$/)),
    state: v.picklist(["waiting", "approved"]),
  }),
);

function detailOf(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) =>
      Array.from(line, (char) => (char < " " || char === "\u007f" ? " " : char))
        .join("")
        .trim(),
    )
    .filter((line) => line !== "" && !line.startsWith("debug1:") && !line.startsWith("Warning:"));
  const last = lines.at(-1);
  if (last === undefined) return null;
  return last.length > 300 ? `${last.slice(0, 299)}…` : last;
}

function failed<T>(problem: DesktopAddProblem, detail: string | null = null): Remote<T> {
  return { ok: false, problem, detail };
}

function refused<T>(result: SshResult): Remote<T> {
  const failure = sshFailureOf(result);
  if (failure !== null) return failed(failure, failure === "ssh" ? detailOf(result.stderr) : null);
  return failed("other", detailOf(result.stderr));
}

function lastJson(stdout: string): unknown {
  const line = stdout.trim().split("\n").at(-1) ?? "";
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

function platformOf(name: string | undefined): RemoteSystem["os"] {
  if (name === "Darwin") return "darwin";
  if (name === "Linux") return "linux";
  return null;
}

function archOf(name: string | undefined): RemoteSystem["arch"] {
  if (name === "arm64" || name === "aarch64") return "arm64";
  if (name === "x86_64" || name === "amd64") return "x64";
  return null;
}

export function readProbe(stdout: string): RemoteSystem | null {
  let system: string | null = null;
  let libc: RemoteSystem["libc"] = null;
  let launcher: string | null = null;
  let version: string | null = null;
  for (const line of stdout.split("\n")) {
    const space = line.indexOf(" ");
    if (space < 0) continue;
    const key = line.slice(0, space);
    const value = line.slice(space + 1).trim();
    if (key === "system") system = value;
    else if (key === "libc" && (value === "glibc" || value === "musl")) libc = value;
    else if (key === "kraka" && value.startsWith("/")) launcher = value;
    else if (key === "release") {
      try {
        const parsed = v.safeParse(ReleaseSchema, JSON.parse(value));
        if (parsed.success) version = parsed.output.version;
      } catch {
        version = null;
      }
    }
  }
  if (system === null) return null;
  const [os, arch] = system.split(/\s+/);
  return {
    system: system.slice(0, 64),
    os: platformOf(os),
    arch: archOf(arch),
    libc,
    launcher,
    version: launcher === null ? null : version,
  };
}

export function readEnsured(stdout: string): RemoteHost | null {
  const parsed = v.safeParse(EnsuredSchema, lastJson(stdout));
  if (!parsed.success) return null;
  let url: URL;
  try {
    url = new URL(parsed.output.publication.endpoint);
  } catch {
    return null;
  }
  const port = Number(url.port);
  const plain = url.protocol === "ws:" || url.protocol === "http:";
  if (!plain || url.hostname !== "127.0.0.1" || !Number.isInteger(port)) return null;
  if (port < 1 || port > 65535) return null;
  return { environmentId: parsed.output.publication.environmentId, port };
}

export function readInvite(stdout: string): RemoteInvite | null {
  const parsed = v.safeParse(InviteSchema, lastJson(stdout));
  if (!parsed.success || parsed.output.target.kind !== "environment") return null;
  if (parsed.output.target.environmentId !== parsed.output.identity.id) return null;
  return { inviteId: parsed.output.inviteId, identity: parsed.output.identity };
}

export function readPending(stdout: string): RemoteApplication[] | null {
  const parsed = v.safeParse(PendingSchema, lastJson(stdout));
  if (!parsed.success) return null;
  return parsed.output.map((each) => ({
    inviteId: each.inviteId,
    requestId: each.requestId,
    code: each.confirmationCode,
    waiting: each.state === "waiting",
  }));
}

export function sshRemote(command: SshCommand) {
  async function owner<T>(
    script: string,
    read: (stdout: string) => T | null,
    args: readonly string[] = [],
    timeoutMs: number = limits.ownerMs,
  ): Promise<Remote<T>> {
    const result = await command(remoteScript(script, ...args), null, timeoutMs);
    if (result.code === 127 && sshFailureOf(result) === null) return failed("install", null);
    if (result.code !== 0) return refused(result);
    const value = read(result.stdout);
    return value === null ? failed("other", detailOf(result.stderr)) : { ok: true, value };
  }
  return {
    probe: () => owner(remoteScripts.probe, readProbe, [], limits.probeMs),
    async install(release: LocalRelease): Promise<Remote<string>> {
      const result = await command(
        remoteScript(remoteScripts.install, release.version, release.digest),
        { kind: "directory", path: release.directory },
        limits.installMs,
      );
      if (result.code !== 0) return refused(result);
      const line = result.stdout.trim().split("\n").at(-1) ?? "";
      return line.startsWith("kraka /")
        ? { ok: true, value: line.slice("kraka ".length) }
        : failed("other", detailOf(result.stderr));
    },
    ensure: () => owner(remoteScripts.ensure, readEnsured, [], limits.ensureMs),
    invite: () => owner(remoteScripts.invite, readInvite),
    pending: () => owner(remoteScripts.pending, readPending),
    approve: (code: string) =>
      /^\d{6}$/.test(code)
        ? owner(remoteScripts.approve, () => true as const, [code])
        : Promise.resolve(failed<true>("other")),
  };
}

export type SshRemote = ReturnType<typeof sshRemote>;
