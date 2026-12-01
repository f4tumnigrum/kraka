import { join } from "node:path";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { accepted, startWriterFixture } from "../common/writer-fixture";
import { type Fault } from "../writer/replay-writer-scenarios";
import { repositoryRoot } from "../shared/repository";
import { fixtureSigner } from "../common/local-owner-client";
import { seedGit } from "../shared/seed-git";
import { readManaged, openReceiptReader, hashId, confirmWriter } from "@kraka/environment";
import * as v from "valibot";
import { CommandReceiptSchema, REQUEST_METHODS } from "@kraka/protocol";
export async function isolatedFixture(dir: string, point: Fault = "peer", root = repositoryRoot) {
  const repo = seedGit(dir),
    opts = {
      stateDir: join(dir, "state"),
      projectDirectory: repo.path,
      root,
      adapter: "replay" as const,
    };
  const f = await startWriterFixture({ ...opts, point });
  return {
    repo,
    opts,
    f,
    async restart() {
      const next = await startWriterFixture({ ...opts, point: "peer" });
      for (const line of next.stderrTail().split("\n"))
        if (line.startsWith("Writer startup timing ")) console.error(line);
      return next;
    },
  };
}
export type Fixture = Awaited<ReturnType<typeof startWriterFixture>>;
export function readClaim(state: string, id: string) {
  const db = openReceiptReader(state);
  try {
    const m = readManaged(db, id);
    if (!m) throw Error(`Missing worktree ${id}`);
    return m;
  } finally {
    db.close(true);
  }
}
export function setupPolicy(f: Fixture, setup: string[], prefix?: string) {
  const dir = join(f.instance.stateDirectory, "project-policies");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${hashId(f.project.id)}.json`),
    JSON.stringify({
      setup,
      rows: prefix
        ? [
            {
              target: {
                kind: "project",
                projectId: f.project.id,
                environmentId: f.project.environmentId,
              },
              field: "worktreeBranchNaming",
              explicit: { kind: "set", value: { kind: "fixedPrefix", prefix } },
              version: "1",
            },
          ]
        : [],
    }),
  );
}
export async function idle(f: Pick<Fixture, "instance">) {
  const deadline = performance.now() + 30000;
  while (performance.now() < deadline) {
    if (await confirmWriter(f.instance.stateDirectory, deadline, true)) return;
  }
  throw Error("Writer did not become idle");
}
export async function cli(
  f: Fixture,
  key: string,
  checkout:
    | { kind: "shared" }
    | { kind: "isolated"; selection: { branch: string; baseRef: string } | null },
) {
  const state = f.instance.stateDirectory;
  const child = Bun.spawn(
    [process.execPath, join(repositoryRoot, "packages/cli-client/src/command-client.ts")],
    {
      cwd: repositoryRoot,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  try {
    child.stdin.write(
      JSON.stringify({
        instance: f.instance,
        privateKeyPath: join(state, "fixture-private.pem"),
        signer: fixtureSigner,
        key,
        journal: join(state, "cli.sqlite"),
        input: { projectId: f.project.id, content: f.payload.content, checkout },
      }),
    );
    await child.stdin.end();
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (code !== 0) throw Error(stderr);
    const { receipt, request } = v.parse(
      v.object({ receipt: CommandReceiptSchema, request: REQUEST_METHODS.startThread.schema }),
      JSON.parse(stdout),
    );
    return { receipt, request, ids: accepted(receipt, "threadStarted") };
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await child.exited;
  }
}
export function peer(state: string, id: string) {
  return v.parse(
    v.object({ cwd: v.string(), attemptId: v.string(), deliveryId: v.string() }),
    JSON.parse(readFileSync(join(state, `peer-${id}`), "utf8")),
  );
}
