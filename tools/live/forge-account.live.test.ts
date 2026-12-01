// Live cases 3; required groups ["1. Bound sources","2. Expired account","3. Redirect"]
import { expect, test } from "bun:test";
import type { ProjectId } from "@kraka/protocol";
import { sameForgeRepository } from "@kraka/environment";
import { ghVersion, startForgeFixture } from "../fixtures/shared/forge";
import { forgeForeground } from "../fixtures/forge/forge-foreground";
import { type Client } from "../fixtures/common/paired-project";
import { commandId } from "../fixtures/shared/command-id";
import { accepted } from "../fixtures/common/writer-fixture";
import { withState } from "../fixtures/shared/replay-process";
import { boundedCase, type Stage } from "../fixtures/forge/case-stages";
import { itemLabel } from "../fixtures/shared/journal";

const first = "one.example",
  second = "two.example";
const oldCredential = "synthetic-alice-private",
  newCredential = "synthetic-charlie-private",
  otherCredential = "synthetic-bob-private";
// On Windows these cases take 4 to 6.5 s and 2.5 to 3.6 s when CI is healthy. In the run that
// failed (main at 4a9e458) case 2 passed every assertion in 14.5 s and case 1 was still working
// at 30 s, while the suites around them ran at their usual speed. The budget below is the time
// the case may work; the test timeout adds the time to cancel, unwind and remove its directory.
const limits = { budgetMs: 60000, unwindMs: 25000 };
const caseTimeout = 120000;
type Scope = { stage: Stage; cancelled: AbortSignal; watch(fixture: Fixture): void };
type Fixture = Awaited<ReturnType<typeof setup>>;
// What the fixture saw, for the report of a failed case: route events of both devices and
// every helper and API call with its time since the fixture started.
function observed(f: Fixture) {
  const events = (client: Client) => JSON.stringify(client.events.items.slice(-15).map(itemLabel));
  const calls = f.fixture.ledger.map((call) =>
    call.kind === "helper"
      ? `+${call.at}ms gh ${call.argv.join(" ")}`
      : `+${call.at}ms ${call.method} ${call.host}${call.path}${call.matched ? "" : " (unmatched)"}`,
  );
  return `Owner route events: ${events(f.host.owner)}. Reader route events: ${events(f.host.reader)}. Helper and API calls: ${JSON.stringify(calls)}.`;
}
const liveCase = (name: string, run: (root: string, scope: Scope) => Promise<void>) => () =>
  withState((root) => {
    let fixture: Fixture | undefined;
    return boundedCase(
      "forge-account case " + name,
      limits,
      (stage, cancelled) =>
        run(root, {
          stage,
          cancelled,
          watch(f) {
            fixture = f;
          },
        }),
      () => (fixture ? observed(fixture) : "The fixture had not finished starting."),
    );
  });
const setup = async (root: string, { stage, cancelled }: Omit<Scope, "watch">) => {
  const accounts = {
    [first]: { id: 10, login: "alice", credential: oldCredential },
    [second]: { id: 20, login: "bob", credential: otherCredential },
  };
  const replies = new Map<string, () => Response>();
  stage("issue the certificate and start the HTTPS peers");
  const fixture = await startForgeFixture({
    root,
    accounts,
    routes: (call) => replies.get(call.host + call.path)?.(),
  });
  const host = await forgeForeground(root, fixture.config, { stage, cancelled }).catch(
    async (err) => {
      await fixture.close();
      throw err;
    },
  );
  async function account(name: string) {
    return accepted(
      await host.owner.request({
        method: "forge.account",
        commandId: commandId(),
        payload: { host: name },
      }),
      "forgeAccount",
    ).account;
  }
  async function source(client: Client, projectId: ProjectId) {
    return accepted(
      await client.request({
        method: "project.repositorySource",
        commandId: commandId(),
        payload: { projectId },
      }),
      "repositorySource",
    ).source;
  }
  async function close() {
    stage("close the fixture");
    try {
      await host.close();
    } finally {
      await fixture.close();
    }
    const publicOutput = host.captured() + JSON.stringify(fixture.ledger);
    for (const privateValue of [
      oldCredential,
      newCredential,
      otherCredential,
      "synthetic-gh-private-diagnostic",
      "Bearer ",
    ])
      expect(publicOutput.includes(privateValue)).toBe(false);
    for (const call of fixture.ledger) {
      if (call.kind === "helper") expect(call.overrides).toEqual([]);
      else {
        expect(call.matched).toBe(true);
        expect(call.version).toBe("2026-03-10");
      }
    }
  }
  return { host, account, source, accounts, replies, fixture, close };
};

test(
  "1. Bound sources use the selected host and permanent repository ID",
  liveCase("1", async (root, scope) => {
    const f = await setup(root, scope);
    scope.watch(f);
    try {
      const a = await f.host.project("a", "git@" + first + ":team/widget.git");
      const b = await f.host.project("b", "https://" + second + "/team/widget.git");
      const c = await f.host.project("c", "https://" + first + "/other/widget.git");
      const git = Bun.spawnSync(["git", "--version"]);
      expect(git.exitCode).toBe(0);
      const version = git.stdout.toString().trim().split(/\s+/)[2];
      if (!version) throw Error("Missing Git version");
      console.log(git.stdout.toString().trim());
      for (const [host, user] of Object.entries(f.accounts)) {
        expect(await f.account(host)).toEqual({
          host,
          tools: { git: version, gh: ghVersion },
          status: { kind: "verified", account: { id: String(user.id), login: user.login } },
        });
      }
      for (const [host, path, id] of [
        [first, "team", 101],
        [second, "team", 202],
        [first, "other", 303],
      ] as const)
        f.replies.set(host + "/repos/" + path + "/widget", () => Response.json({ id }));
      const denied = async (projectId: ProjectId) =>
        f.host.reader.request({
          method: "project.repositorySource",
          commandId: commandId(),
          payload: { projectId },
        });
      const before = f.fixture.ledger.length;
      expect(await denied(b.id)).toMatchObject({
        kind: "rejected",
        failure: { kind: "notFound" },
      });
      expect(
        await f.host.reader.request({
          method: "forge.account",
          commandId: commandId(),
          payload: { host: first },
        }),
      ).toMatchObject({ kind: "rejected" });
      expect(f.fixture.ledger.length).toBe(before);
      accepted(
        await f.host.owner.request({
          method: "access.grant",
          commandId: commandId(),
          payload: {
            principalId: f.host.reader.principal.id,
            target: { kind: "project", projectId: a.id },
            permission: "thread.view",
            modeCeiling: "ask",
            inheritance: "children",
          },
        }),
        "accessChanged",
      );
      const sourceA = await f.source(f.host.reader, a.id),
        sourceB = await f.source(f.host.owner, b.id),
        sourceC = await f.source(f.host.owner, c.id);
      for (const [source, project, host, owner, id] of [
        [sourceA, a, first, "team", "101"],
        [sourceB, b, second, "team", "202"],
        [sourceC, c, first, "other", "303"],
      ] as const)
        expect(source).toEqual({
          projectId: project.id,
          root: project.root,
          remote: { name: "origin", host, owner, repository: "widget" },
          status: { kind: "resolved", repository: { platform: "github", host, id } },
        });
      if (sourceA.status.kind !== "resolved" || sourceC.status.kind !== "resolved")
        throw Error("Missing repository identity");
      expect(sameForgeRepository(sourceA.status.repository, sourceC.status.repository)).toBe(false);
      f.replies.set(first + "/repos/other/widget", () => new Response(null, { status: 404 }));
      expect((await f.source(f.host.owner, c.id)).status).toMatchObject({
        kind: "unavailable",
        reason: "notVisible",
      });
      expect(await f.source(f.host.reader, a.id)).toEqual(sourceA);
    } finally {
      await f.close();
    }
    const borrows = f.fixture.ledger
      .filter((x) => x.kind === "helper")
      .filter((x) => x.argv[0] === "auth");
    expect(borrows.map((x) => x.argv)).toEqual(
      [first, second, first, second, first, first, first].map((host) => [
        "auth",
        "token",
        "--hostname",
        host,
      ]),
    );
  }),
  caseTimeout,
);

test(
  "2. Expired account is reverified after a login change",
  liveCase("2", async (root, scope) => {
    const f = await setup(root, scope);
    scope.watch(f);
    try {
      expect((await f.account(first)).status).toMatchObject({
        kind: "verified",
        account: { id: "10" },
      });
      f.replies.set(first + "/user", () => new Response(oldCredential, { status: 401 }));
      expect((await f.account(first)).status).toMatchObject({
        kind: "unavailable",
        reason: "loginExpired",
      });
      f.accounts[first] = { id: 30, login: "charlie", credential: newCredential };
      f.replies.delete(first + "/user");
      expect((await f.account(first)).status).toEqual({
        kind: "verified",
        account: { id: "30", login: "charlie" },
      });
      f.accounts[first].credential = "";
      expect((await f.account(first)).status).toMatchObject({
        kind: "unavailable",
        reason: "notLoggedIn",
      });
    } finally {
      await f.close();
    }
    expect(f.fixture.ledger.filter((x) => x.kind === "api").map((x) => x.path)).toEqual([
      "/user",
      "/user",
      "/user",
    ]);
  }),
  caseTimeout,
);

test(
  "3. Redirect stops before reaching the other origin",
  liveCase("3", async (root, scope) => {
    const f = await setup(root, scope);
    scope.watch(f);
    try {
      f.replies.set(first + "/user", () =>
        Response.redirect(f.fixture.origins.get(second) + "/user"),
      );
      expect((await f.account(first)).status).toMatchObject({
        kind: "unavailable",
        reason: "unexpectedResponse",
      });
    } finally {
      await f.close();
    }
    expect(
      f.fixture.ledger
        .filter((x) => x.kind === "api")
        .map((x) => [x.host, x.path, x.method, x.matched]),
    ).toEqual([[first, "/user", "GET", true]]);
  }),
  caseTimeout,
);
