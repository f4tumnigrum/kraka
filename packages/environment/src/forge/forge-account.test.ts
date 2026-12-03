import { expect, test } from "bun:test";
import { GitHubAccounts, parseForgeRemote, type GitHubRequest } from "./forge-account";
import { sameForgeRepository } from "./forge";
import { withState } from "../../../../tools/fixtures/shared/replay-process";
import { startForgeFixture } from "../../../../tools/fixtures/shared/forge";
import * as v from "valibot";
import { ProjectSchema, PrincipalIdSchema } from "@kraka/protocol";

const first = "one.example",
  second = "two.example";
const alice = { id: 10, login: "alice", credential: "synthetic-alice-token" };
const bob = { id: 20, login: "bob", credential: "synthetic-bob-token" };
const accounts = { [first]: alice, [second]: bob };
const project = v.parse(ProjectSchema, {
  id: "p",
  environmentId: "env",
  version: "1",
  root: {
    directoryId: "dir",
    generation: "1",
    realPath: "/project",
    repository: null,
    origin: null,
    relativeToCheckout: "",
  },
});
const actor = {
  id: v.parse(PrincipalIdSchema, "owner"),
  environmentId: project.environmentId,
  allows: () => true,
};

test("a token belongs to one configured host", { timeout: 60000 }, () =>
  withState(async (root) => {
    const peer = await startForgeFixture({ root, accounts, routes: () => undefined });
    const driver = new GitHubAccounts({ config: () => peer.config, project: () => null });
    try {
      for (const [host, user] of Object.entries(accounts)) {
        const result = await driver.accountView(host);
        expect(result.status).toEqual({
          kind: "verified",
          account: { id: String(user.id), login: user.login },
        });
        expect(JSON.stringify(result)).not.toContain(user.credential);
      }
      expect(await driver.account("unknown.example")).toEqual({
        kind: "unavailable",
        reason: "hostNotConfigured",
      });
    } finally {
      await Promise.all(driver.stop());
      await peer.close();
    }
    expect(
      peer.ledger.filter((x) => x.kind === "api").map((x) => [x.host, x.path, x.matched]),
    ).toEqual([
      [first, "/user", true],
      [second, "/user", true],
    ]);
    expect(
      peer.ledger
        .filter((x) => x.kind === "helper")
        .filter((x) => x.argv[0] === "auth")
        .map((x) => x.argv),
    ).toEqual([first, second].map((host) => ["auth", "token", "--hostname", host]));
  }),
);

test("a cross-origin redirect receives no token", { timeout: 60000 }, () =>
  withState(async (root) => {
    let destination = "";
    const peer = await startForgeFixture({
      root,
      accounts,
      routes: () => Response.redirect(destination),
    });
    destination = peer.origins.get(second) + "/other";
    const driver = new GitHubAccounts({ config: () => peer.config, project: () => null });
    try {
      const result = await driver.accountView(first);
      expect(result.status).toMatchObject({ kind: "unavailable", reason: "unexpectedResponse" });
      expect(JSON.stringify(result)).not.toContain(alice.credential);
    } finally {
      await Promise.all(driver.stop());
      await peer.close();
    }
    expect(peer.ledger.filter((x) => x.kind === "api").map((x) => [x.host, x.matched])).toEqual([
      [first, true],
    ]);
  }),
);

test("repository names do not replace permanent IDs", { timeout: 60000 }, () =>
  withState(async (root) => {
    let id = 100;
    const peer = await startForgeFixture({
      root,
      accounts,
      routes: ({ path }) => (path === "/repos/team/repo" ? Response.json({ id }) : undefined),
    });
    const driver = new GitHubAccounts({
      config: () => peer.config,
      project: () => ({ project, directory: root }),
      tools: () => ({
        githubToken: async () => alice.credential,
        versions: async () => ({ git: "2.50.1", gh: "2.80.0" }),
        remote: async () => ({ name: "origin", url: "git@" + first + ":team/repo.git" }),
      }),
    });
    let request: GitHubRequest | undefined;
    try {
      const scope = { actor, projectId: project.id };
      const result = await driver.withGitHubAccount(scope, async (ctx) => {
        request = ctx.request;
        expect(ctx.accountId).toBe("10");
        return ctx.repository;
      });
      if (result.kind !== "completed") throw Error("Expected original repository");
      expect(await request?.({ path: "/user" })).toEqual({
        kind: "failed",
        reason: "loginExpired",
      });
      id++;
      const next = await driver.withGitHubAccount(
        { ...scope, repository: result.value },
        async () => {
          throw Error("Stale write target");
        },
      );
      if (next.kind !== "repositoryChanged") throw Error("Expected changed repository");
      expect(sameForgeRepository(result.value, next.repository)).toBe(false);
      expect(parseForgeRemote({ name: "origin", url: "file:///team/repo" })).toBeNull();
    } finally {
      await Promise.all(driver.stop());
      await peer.close();
    }
  }),
);

test(
  "a repository lookup and the account's repositories come back as summaries",
  { timeout: 60000 },
  () =>
    withState(async (root) => {
      const body = (name: string, pushed: string, extra: object = {}) => ({
        name,
        owner: { login: "team" },
        clone_url: `https://${first}/team/${name}.git`,
        ssh_url: `git@${first}:team/${name}.git`,
        default_branch: "main",
        description: `${name} notes`,
        private: false,
        fork: false,
        archived: false,
        size: 12,
        pushed_at: pushed,
        ...extra,
      });
      const peer = await startForgeFixture({
        root,
        accounts,
        routes: ({ path }) => {
          if (path === "/repos/team/repo")
            return Response.json(body("repo", "2026-11-01T00:00:00Z"));
          if (path === "/repos/team/missing") return new Response("{}", { status: 404 });
          if (path.startsWith("/user/repos?"))
            return Response.json([
              body("alpha", "2026-11-02T00:00:00Z", { private: true }),
              body("beta", "2026-11-01T00:00:00Z", { fork: true }),
            ]);
          return undefined;
        },
      });
      const driver = new GitHubAccounts({ config: () => peer.config, project: () => null });
      try {
        const found = await driver.lookupRepository({
          kind: "url",
          url: `https://${first}/team/repo/tree/main/src`,
        });
        expect(found).toEqual({
          kind: "found",
          repository: {
            host: first,
            owner: "team",
            name: "repo",
            httpsUrl: `https://${first}/team/repo.git`,
            sshUrl: `git@${first}:team/repo.git`,
            defaultBranch: "main",
            description: "repo notes",
            visibility: "public",
            fork: false,
            archived: false,
            sizeKb: 12,
            pushedAt: "2026-11-01T00:00:00Z",
          },
        });
        expect(
          await driver.lookupRepository({
            kind: "name",
            host: first,
            owner: "team",
            name: "missing",
          }),
        ).toMatchObject({ kind: "unavailable", reason: "notVisible" });
        expect(
          await driver.lookupRepository({ kind: "url", url: "not a repository" }),
        ).toMatchObject({ kind: "unavailable", reason: "unsupportedRemote" });
        expect(
          await driver.lookupRepository({ kind: "name", owner: "team", name: "repo" }),
        ).toMatchObject({ kind: "unavailable", reason: "hostNotConfigured" });
        const listed = await driver.accountRepositories({
          host: first,
          filter: "ALP",
          after: null,
        });
        expect(listed).toMatchObject({
          kind: "listed",
          next: null,
          repositories: [{ name: "alpha", visibility: "private" }],
        });
        expect(JSON.stringify(listed)).not.toContain(alice.credential);
      } finally {
        await Promise.all(driver.stop());
        await peer.close();
      }
    }),
);
