import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as v from "valibot";
import {
  ForgeRepositorySchema,
  type ForgeAccount,
  type ForgeAccountView,
  type ForgeRemote,
  type ForgeRepository,
  type ForgeUnavailableReason,
  type Project,
  type ProjectId,
  type AccountRepositories,
  type RepositoryLookup,
  type RepositoryReference,
  type RepositorySummary,
  type RepositorySource,
} from "@kraka/protocol";
import type { LocalActor } from "../store/command-receipts";
import {
  sameForgeRepository,
  type ForgeLookupDriver,
  type ForgeScope,
  type ForgeUnavailable,
  type GitHubTokenSource,
} from "./forge";
import { remoteIdentity } from "../project/project-directory";
import { gitCommand, gitEnvironment } from "../git/git-process";

export const GITHUB_CREDENTIAL_TIMEOUT_MS = 5_000;
export const GITHUB_REQUEST_TIMEOUT_MS = 30_000;
const text = v.pipe(v.string(), v.minLength(1));
const hostConfig = v.strictObject({
  host: ForgeRepositorySchema.entries.host,
  api: text,
  apiVersion: v.optional(v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/)), "2026-03-10"),
  caFile: v.optional(text),
});
export const GitHubConfigSchema = v.strictObject({
  gh: v.optional(v.tupleWithRest([text], text), ["gh"]),
  hosts: v.array(hostConfig),
});
export type GitHubConfig = v.InferOutput<typeof GitHubConfigSchema>;
export const githubConfigFile = "github.json";
const publicGitHub = v.parse(GitHubConfigSchema, {
  hosts: [{ host: "github.com", api: "https://api.github.com" }],
});
export function readGitHubConfig(stateDirectory: string): GitHubConfig {
  let raw: string;
  try {
    raw = readFileSync(join(stateDirectory, githubConfigFile), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return publicGitHub;
    return { gh: ["gh"], hosts: [] };
  }
  try {
    return v.parse(GitHubConfigSchema, JSON.parse(raw));
  } catch {
    return { gh: ["gh"], hosts: [] };
  }
}

const tokenOverrides = new Set([
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
]);
export function ghEnvironment(inherited: NodeJS.ProcessEnv = process.env) {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(inherited))
    if (value !== undefined && !tokenOverrides.has(key.toUpperCase())) env[key] = value;
  return env;
}
type DetectedRemote = { name: ForgeRemote["name"]; url: string };
export interface GitHubHostTools extends GitHubTokenSource {
  versions(): Promise<ForgeAccountView["tools"]>;
  remote(directory: string): Promise<DetectedRemote | null>;
}
const versionText = /^[0-9][0-9A-Za-z.+-]{0,63}$/;
export function localGitHubTools(gh: readonly string[], signal: AbortSignal): GitHubHostTools {
  async function run(argv: string[], env: Record<string, string>) {
    let child: Bun.Subprocess<"ignore", "pipe", "ignore">;
    try {
      child = Bun.spawn(argv, {
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        timeout: GITHUB_CREDENTIAL_TIMEOUT_MS,
        killSignal: "SIGKILL",
        signal,
      });
    } catch {
      return null;
    }
    try {
      const [code, out] = await Promise.all([child.exited, new Response(child.stdout).text()]);
      return code === 0 ? out : null;
    } catch {
      return null;
    } finally {
      await child.exited;
    }
  }
  async function version(argv: string[], env: Record<string, string>, name: string) {
    const found = (await run(argv, env))?.split(/\s+/);
    const value = found?.[0] === name && found[1] === "version" ? found[2] : undefined;
    return value !== undefined && versionText.test(value) ? value : null;
  }
  return {
    async githubToken(host) {
      const token = (
        await run([...gh, "auth", "token", "--hostname", host], ghEnvironment())
      )?.trim();
      return token && /^[\x21-\x7e]{1,4096}$/.test(token) ? token : null;
    },
    async versions() {
      const [git, cli] = await Promise.all([
        version(["git", "--version"], gitEnvironment(), "git"),
        version([...gh, "--version"], ghEnvironment(), "gh"),
      ]);
      return { git, gh: cli };
    },
    async remote(directory) {
      const out = await run(
        gitCommand(directory, [
          "config",
          "--local",
          "--null",
          "--get-regexp",
          "^remote\\.(upstream|origin)\\.url$",
        ]),
        gitEnvironment(),
      );
      const urls = new Map<string, string>();
      for (const line of out?.split("\0") ?? []) {
        const at = line.indexOf("\n");
        const key = line.slice(0, at).toLowerCase();
        if (at > 0 && !urls.has(key)) urls.set(key, line.slice(at + 1));
      }
      for (const name of ["upstream", "origin"] as const) {
        const url = urls.get(`remote.${name}.url`);
        if (url) return { name, url };
      }
      return null;
    },
  };
}

export function parseForgeRemote(remote: DetectedRemote): ForgeRemote | null {
  if (/[^!-~]|[\\?#]/.test(remote.url) || /(?:^|\/)(?:(?:\.|%2e){1,2})(?:\/|$)/i.test(remote.url))
    return null;
  const identity = remoteIdentity(remote.url);
  if (!identity || !v.is(ForgeRepositorySchema.entries.host, identity.host)) return null;
  const match = /^([A-Za-z0-9][A-Za-z0-9_-]*)\/([A-Za-z0-9._-]+)$/.exec(identity.path);
  const [, owner, repository] = match ?? [];
  if (!owner || !repository || /^\.+$/.test(repository)) return null;
  return { name: remote.name, host: identity.host, owner, repository };
}

type PlatformReason = Extract<
  ForgeUnavailableReason,
  "loginExpired" | "forbidden" | "rateLimited" | "notVisible" | "unreachable" | "unexpectedResponse"
>;
export type GitHubResponse =
  | { kind: "ok"; status: number; body: unknown; next: string | null }
  | { kind: "failed"; reason: PlatformReason; status?: number; retryAt?: number | null };
export type GitHubRequest = (input: {
  path: string;
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  graphql?: true;
  raw?: true;
}) => Promise<GitHubResponse>;
export type GitHubTextTail = { text: string; omitted: boolean };
export const GITHUB_TEXT_TAIL_BYTES = 262_144;
async function textTail(response: Response): Promise<GitHubTextTail> {
  const kept: Uint8Array[] = [];
  let size = 0,
    omitted = false;
  if (response.body)
    for await (const chunk of response.body) {
      kept.push(chunk);
      size += chunk.length;
      for (let first = kept[0]; first && size - first.length >= GITHUB_TEXT_TAIL_BYTES; ) {
        size -= first.length;
        kept.shift();
        omitted = true;
        first = kept[0];
      }
    }
  let bytes = Buffer.concat(kept);
  if (bytes.length > GITHUB_TEXT_TAIL_BYTES) {
    bytes = bytes.subarray(bytes.length - GITHUB_TEXT_TAIL_BYTES);
    omitted = true;
  }
  const start = /^bytes (\d+)-/.exec(response.headers.get("content-range") ?? "")?.[1];
  return {
    text: bytes.toString("utf8"),
    omitted: omitted || (start !== undefined && start !== "0"),
  };
}
type Target = { root: URL; graphql: URL; apiVersion: string; ca: string | undefined };
const failed = (reason: PlatformReason, status?: number) =>
  ({ kind: "failed", reason, ...(status === undefined ? {} : { status }) }) as const;
export function rateLimitRetryAt(headers: Headers, now: number): number | null {
  const bounds: number[] = [];
  const retry = headers.get("retry-after")?.trim();
  if (retry !== undefined)
    bounds.push(/^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry));
  const reset = headers.get("x-ratelimit-reset")?.trim();
  if (reset !== undefined && /^\d+$/.test(reset) && headers.get("x-ratelimit-remaining") === "0")
    bounds.push(Number(reset) * 1000);
  const valid = bounds.filter((at) => Number.isSafeInteger(at) && at >= 0);
  return valid.length ? Math.max(...valid) : null;
}
const limited = (headers: Headers, status: number) =>
  ({
    kind: "failed",
    reason: "rateLimited",
    status,
    retryAt: rateLimitRetryAt(headers, Date.now()),
  }) as const;

async function send(
  target: Target,
  token: string,
  input: Parameters<GitHubRequest>[0],
  lifetime: AbortSignal,
): Promise<GitHubResponse> {
  const { root } = target;
  const method = input.graphql ? "POST" : (input.method ?? "GET");
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS)]);
  let url: URL;
  try {
    url = input.graphql
      ? new URL(target.graphql)
      : new URL(
          input.path.startsWith("/") ? root.href.replace(/\/$/, "") + input.path : input.path,
        );
  } catch {
    return failed("unexpectedResponse");
  }
  for (let hop = 0; hop < 5; hop++) {
    const external = url.origin !== root.origin;
    if (
      (external && !(input.raw && hop > 0 && url.protocol === "https:")) ||
      url.username ||
      url.password
    )
      return failed("unexpectedResponse");
    let response: Response,
      body = "",
      tail: GitHubTextTail | null = null;
    try {
      response = await fetch(url, {
        method,
        redirect: "manual",
        signal,
        headers: {
          Accept: "application/vnd.github+json",
          ...(external ? {} : { Authorization: "Bearer " + token }),
          "User-Agent": "kraka",
          ...(external ? {} : { "X-GitHub-Api-Version": target.apiVersion }),
          ...(input.raw ? { Range: "bytes=-" + GITHUB_TEXT_TAIL_BYTES } : {}),
          ...(input.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        ...(target.ca === undefined || external ? {} : { tls: { ca: target.ca } }),
      });
      if (input.raw && response.ok) tail = await textTail(response);
      else body = await response.text();
    } catch {
      return failed("unreachable");
    }
    const { status, headers } = response;
    const location = headers.get("location");
    if (status >= 300 && status < 400 && location && method === "GET") {
      try {
        url = new URL(location, url);
      } catch {
        return failed("unexpectedResponse");
      }
      continue;
    }
    if (status === 401) return failed("loginExpired", status);
    if (
      status === 429 ||
      (status === 403 &&
        (headers.has("retry-after") || headers.get("x-ratelimit-remaining") === "0"))
    )
      return limited(headers, status);
    if (status === 403) {
      try {
        const error = v.safeParse(v.object({ message: v.string() }), JSON.parse(body));
        if (
          error.success &&
          /(?:secondary rate limit|rate limit exceeded)/i.test(error.output.message)
        )
          return limited(headers, status);
      } catch {}
      return failed("forbidden", status);
    }
    if (status === 404) return failed("notVisible", status);
    if (status >= 500) return failed("unreachable", status);
    if (status < 200 || status >= 300) return failed("unexpectedResponse", status);
    if (tail) return { kind: "ok", status, body: tail, next: null };
    try {
      const next = /<([^<>]+)>\s*;\s*rel="next"/.exec(headers.get("link") ?? "")?.[1] ?? null;
      return { kind: "ok", status, body: body ? JSON.parse(body) : null, next };
    } catch {
      return failed("unexpectedResponse");
    }
  }
  return failed("unexpectedResponse");
}

const messages: Record<ForgeUnavailableReason, string> = {
  hostNotConfigured: "This host is not a GitHub host configured for the environment.",
  toolMissing: "The gh command is not available on the environment host.",
  notLoggedIn: "gh on the environment host has no login for this GitHub host.",
  loginExpired: "GitHub rejected the gh login. Sign in again on the environment host.",
  forbidden: "The GitHub account is not permitted to read this.",
  rateLimited: "GitHub is rate limiting this account.",
  notVisible: "GitHub does not show this to the logged-in account.",
  unreachable: "GitHub could not be reached or did not answer in time.",
  unexpectedResponse: "GitHub returned a response the environment does not accept.",
  rootUnavailable: "The registered project directory is no longer available.",
  noRemote: "The project directory has no upstream or origin remote.",
  unsupportedRemote: "The project's remote URL does not name a GitHub repository.",
};
export const forgeUnavailableView = (reason: ForgeUnavailableReason) =>
  ({ kind: "unavailable", reason, message: messages[reason] }) as const;
const publicStatus = forgeUnavailableView;
const unavailable = (reason: ForgeUnavailableReason): ForgeUnavailable => ({
  kind: "unavailable",
  reason,
});
const identity = v.object({
  id: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  login: v.pipe(text, v.regex(/^[A-Za-z0-9_-]+$/)),
});

export type GitHubAccountRead<T> =
  | { kind: "completed"; value: T }
  | { kind: "repositoryChanged"; repository: ForgeRepository }
  | { kind: "notFound" }
  | ForgeUnavailable;
type Session = { account: ForgeAccount; request: GitHubRequest };
export type GitHubAccountContext = {
  accountId: string;
  login: string;
  repository: ForgeRepository;
  remote: ForgeRemote;
  push: boolean | null;
  request: GitHubRequest;
};
type Options = {
  config(): GitHubConfig;
  project(id: ProjectId): { project: Project; directory: string | null } | null;
  tools?: (config: GitHubConfig, signal: AbortSignal) => GitHubHostTools;
};

export class GitHubAccounts implements ForgeLookupDriver {
  readonly platform = "github";
  private readonly lifetime = new AbortController();
  private readonly active = new Set<Promise<unknown>>();
  constructor(private readonly options: Options) {}

  private track<T>(work: Promise<T>) {
    this.active.add(work);
    const done = () => this.active.delete(work);
    work.then(done, done);
    return work;
  }
  private tools(config: GitHubConfig) {
    return (this.options.tools ?? ((c, signal) => localGitHubTools(c.gh, signal)))(
      config,
      this.lifetime.signal,
    );
  }
  private async operate<T>(
    host: string,
    run: (session: Session) => Promise<T>,
    config = this.options.config(),
    tools = this.tools(config),
  ): Promise<T | ForgeUnavailable> {
    const entry = config.hosts.find((candidate) => candidate.host === host);
    if (!entry) return unavailable("hostNotConfigured");
    let target: Target;
    try {
      const root = new URL(entry.api);
      if (root.protocol !== "https:" || root.username || root.password || root.search || root.hash)
        throw Error("Invalid API root");
      root.pathname = root.pathname.replace(/\/+$/, "");
      const ca = entry.caFile === undefined ? undefined : readFileSync(entry.caFile, "utf8");
      const graphql = new URL(root);
      graphql.pathname = /\/api\/v3$/.test(root.pathname)
        ? root.pathname.replace(/v3$/, "graphql")
        : root.pathname + "/graphql";
      target = { root, graphql, apiVersion: entry.apiVersion, ca };
    } catch {
      return unavailable("hostNotConfigured");
    }
    let token = await tools.githubToken(host);
    if (token === null)
      return unavailable((await tools.versions()).gh === null ? "toolMissing" : "notLoggedIn");
    const operation = new AbortController();
    const lifetime = AbortSignal.any([this.lifetime.signal, operation.signal]);
    const request: GitHubRequest = async (input) => {
      if (token === null) return failed("loginExpired");
      const result = await send(target, token, input, lifetime);
      if (result.kind === "failed" && result.reason === "loginExpired") token = null;
      return result;
    };
    try {
      const user = await request({ path: "/user" });
      if (user.kind === "failed") return unavailable(user.reason);
      const parsed = v.safeParse(identity, user.body);
      if (!parsed.success || (token && parsed.output.login.includes(token)))
        return unavailable("unexpectedResponse");
      const { id, login } = parsed.output;
      return await run({ account: { id: String(id), login }, request });
    } finally {
      token = null;
      operation.abort();
    }
  }
  private async resolve<T>(
    remote: ForgeRemote,
    run: (found: Session & { repository: ForgeRepository; push: boolean | null }) => Promise<T>,
  ) {
    return this.operate(remote.host, async (session) => {
      const found = await session.request({
        path: `/repos/${remote.owner}/${remote.repository}`,
      });
      if (found.kind === "failed") return unavailable(found.reason);
      const parsed = v.safeParse(
        v.object({
          id: identity.entries.id,
          permissions: v.optional(v.object({ push: v.optional(v.boolean()) })),
        }),
        found.body,
      );
      if (!parsed.success) return unavailable("unexpectedResponse");
      const repository = {
        platform: this.platform,
        host: remote.host,
        id: String(parsed.output.id),
      } as const;
      return run({ ...session, repository, push: parsed.output.permissions?.push ?? null });
    });
  }
  private async remote(projectId: ProjectId, tools = this.tools(this.options.config())) {
    const found = this.options.project(projectId);
    const root = found?.project.root;
    if (!found || !root) return null;
    const { directory } = found;
    const detected = directory === null ? null : await tools.remote(directory);
    const remote = detected && parseForgeRemote(detected);
    const reason =
      directory === null ? "rootUnavailable" : detected ? "unsupportedRemote" : "noRemote";
    return { root, remote, reason } as const;
  }

  account(host: string) {
    return this.track(
      this.operate(host, async ({ account }) => ({ kind: "verified", account }) as const),
    );
  }
  repository(remote: ForgeRemote) {
    return this.track(
      this.resolve(
        remote,
        async ({ account, repository }) => ({ kind: "resolved", account, repository }) as const,
      ),
    );
  }
  accountView(host: string): Promise<ForgeAccountView> {
    const config = this.options.config(),
      tools = this.tools(config);
    return this.track(
      Promise.all([
        tools.versions(),
        this.operate(
          host,
          async ({ account }) => ({ kind: "verified", account }) as const,
          config,
          tools,
        ),
      ]).then(([versions, status]) => ({
        host,
        tools: versions,
        status: status.kind === "verified" ? status : publicStatus(status.reason),
      })),
    );
  }
  repositorySource(projectId: ProjectId): Promise<RepositorySource | null> {
    return this.track(
      (async () => {
        const found = await this.remote(projectId);
        if (!found) return null;
        const { root, remote } = found;
        const status = remote
          ? await this.resolve(
              remote,
              async ({ repository }) => ({ kind: "resolved", repository }) as const,
            )
          : unavailable(found.reason);
        return {
          projectId,
          root,
          remote,
          status: status.kind === "resolved" ? status : publicStatus(status.reason),
        };
      })(),
    );
  }
  lookupRepository(reference: RepositoryReference): Promise<RepositoryLookup> {
    const named = repositoryName(reference);
    if (!named) return Promise.resolve(forgeUnavailableView("unsupportedRemote"));
    return this.track(
      this.operate(named.host, async ({ request }) => {
        const found = await request({
          path: `/repos/${encodeURIComponent(named.owner)}/${encodeURIComponent(named.name)}`,
        });
        if (found.kind === "failed") return unavailable(found.reason);
        const repository = repositorySummary(named.host, found.body);
        return repository
          ? ({ kind: "found", repository } as const)
          : unavailable("unexpectedResponse");
      }),
    ).then((result) => (result.kind === "found" ? result : publicStatus(result.reason)));
  }
  accountRepositories(input: {
    host?: string | undefined;
    filter?: string | undefined;
    after: string | null;
  }): Promise<AccountRepositories> {
    const host = input.host ?? "github.com";
    const page = input.after === null ? 1 : Number(input.after);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100)
      return Promise.resolve(forgeUnavailableView("unexpectedResponse"));
    const filter = input.filter?.trim().toLowerCase() ?? "";
    return this.track(
      this.operate(host, async ({ request }) => {
        const listed = await request({
          path: `/user/repos?sort=pushed&direction=desc&affiliation=owner,collaborator,organization_member&per_page=${filter ? 100 : 30}&page=${page}`,
        });
        if (listed.kind === "failed") return unavailable(listed.reason);
        if (!Array.isArray(listed.body)) return unavailable("unexpectedResponse");
        const repositories = listed.body.flatMap((raw) => {
          const summary = repositorySummary(host, raw);
          return summary &&
            (!filter ||
              `${summary.owner}/${summary.name}`.toLowerCase().includes(filter) ||
              summary.description?.toLowerCase().includes(filter))
            ? [summary]
            : [];
        });
        return {
          kind: "listed",
          repositories,
          next: listed.next ? String(page + 1) : null,
        } as const;
      }),
    ).then((result) => (result.kind === "listed" ? result : publicStatus(result.reason)));
  }
  withGitHubAccount<T>(
    scope: { actor: LocalActor } & Pick<ForgeScope, "projectId"> &
      Partial<Pick<ForgeScope, "repository">>,
    read: (context: GitHubAccountContext) => Promise<T>,
  ): Promise<GitHubAccountRead<T>> {
    return this.track(
      (async (): Promise<GitHubAccountRead<T>> => {
        const visible = scope.actor.allows("thread.view", {
          kind: "project",
          projectId: scope.projectId,
        });
        const found = visible ? await this.remote(scope.projectId) : null;
        if (!found) return { kind: "notFound" };
        if (!found.remote) return unavailable(found.reason);
        const { remote } = found;
        return this.resolve(remote, async ({ account, repository, push, request }) =>
          scope.repository && !sameForgeRepository(scope.repository, repository)
            ? ({ kind: "repositoryChanged", repository } as const)
            : ({
                kind: "completed",
                value: await read({
                  accountId: account.id,
                  login: account.login,
                  repository,
                  remote,
                  push,
                  request,
                }),
              } as const),
        );
      })(),
    );
  }
  stop() {
    this.lifetime.abort();
    return [...this.active].map((work) =>
      work.then(
        () => {},
        () => {},
      ),
    );
  }
}

const repositoryBody = v.object({
  name: text,
  owner: v.object({ login: text }),
  clone_url: text,
  ssh_url: text,
  default_branch: v.optional(v.nullable(v.string())),
  description: v.optional(v.nullable(v.string())),
  private: v.boolean(),
  visibility: v.optional(v.string()),
  fork: v.optional(v.boolean()),
  archived: v.optional(v.boolean()),
  size: v.optional(v.nullable(v.number())),
  pushed_at: v.optional(v.nullable(v.string())),
});
export function repositorySummary(host: string, raw: unknown): RepositorySummary | null {
  const parsed = v.safeParse(repositoryBody, raw);
  if (!parsed.success) return null;
  const r = parsed.output;
  return {
    host,
    owner: r.owner.login,
    name: r.name,
    httpsUrl: r.clone_url,
    sshUrl: r.ssh_url,
    defaultBranch: r.default_branch || null,
    description: r.description ?? null,
    visibility: r.visibility === "internal" ? "internal" : r.private ? "private" : "public",
    fork: r.fork ?? false,
    archived: r.archived ?? false,
    sizeKb:
      typeof r.size === "number" && Number.isSafeInteger(r.size) && r.size >= 0 ? r.size : null,
    pushedAt: r.pushed_at ?? null,
  };
}
const ownerName = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const repoName = /^[A-Za-z0-9._-]+$/;
export function repositoryName(reference: RepositoryReference) {
  let host = "github.com",
    owner: string | undefined,
    name: string | undefined;
  if (reference.kind === "name") {
    host = reference.host ?? host;
    owner = reference.owner;
    name = reference.name.replace(/\.git$/, "");
  } else {
    const typed = reference.url.trim();
    const bare = /^[A-Za-z0-9][A-Za-z0-9_-]*\/[A-Za-z0-9._-]+$/.test(typed);
    const identity = remoteIdentity(
      bare
        ? `https://github.com/${typed}`
        : /^[A-Za-z0-9.-]+\//.test(typed)
          ? `https://${typed}`
          : typed,
    );
    if (!identity || identity.port !== null) return null;
    host = identity.host;
    [owner, name] = identity.path.split("/");
    name = name?.replace(/\.git$/, "");
  }
  return owner && name && ownerName.test(owner) && repoName.test(name) && !/^\.+$/.test(name)
    ? { host, owner, name }
    : null;
}
