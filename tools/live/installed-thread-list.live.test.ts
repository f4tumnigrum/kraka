// Live cases 2; required groups ["1.", "2."]
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { hostRelease } from "../fixtures/common/installed";
import { withInstalledThreads } from "../fixtures/service/installed-thread-list";
import { removeFixtureState } from "../fixtures/shared/replay-process";

let dir: string, archive: Awaited<ReturnType<typeof hostRelease>>;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "kraka-installed-list-"));
  archive = await hostRelease(dir);
}, 120_000);
afterAll(async () => {
  if (dir) await removeFixtureState(dir);
}, 60_000);

const page = v.object({
  rows: v.array(
    v.looseObject({ summary: v.looseObject({ threadId: v.string() }), link: v.string() }),
  ),
  continuation: v.nullable(v.string()),
});
type Installed = Parameters<Parameters<typeof withInstalledThreads>[2]>[0];
async function list(f: Installed, after: string | null = null) {
  const result = await f.cli(
    "threads",
    "list",
    "--environment",
    f.environmentId,
    "--endpoint",
    f.endpoint,
    ...(after ? ["--after", after] : []),
  );
  if (result.code !== 0)
    throw Error(
      `kraka threads list failed with exit ${result.code}: ${result.stderr.trim()}; daemon stderr tail: ${f.daemonLog().trim() || "(empty)"}`,
    );
  return v.parse(page, JSON.parse(result.stdout));
}

test("1. kraka threads list reads a known thread from the installed foreground daemon", async () => {
  await withInstalledThreads(archive, 0, async (f) => {
    const first = await list(f);
    expect(first.rows.map((row) => row.summary.threadId)).toEqual([f.threadId]);
    expect(first.rows[0]?.link).toBe(`kraka://thread/${f.environmentId}/${f.threadId}`);
    expect(first.continuation).toBeNull();
    // The same device opens that thread on the same daemon.
    const opened = await f.cli(
      "threads",
      "open",
      first.rows[0]?.link ?? "",
      "--endpoint",
      f.endpoint,
    );
    expect(opened.code).toBe(0);
    expect(JSON.parse(opened.stdout).thread.id).toBe(f.threadId);
    // The subscribed list of the older command reads the same daemon too.
    const subscribed = await f.cli(
      "thread",
      "list",
      "--json",
      "--environment",
      f.environmentId,
      "--endpoint",
      f.endpoint,
      "--device-dir",
      f.deviceDirectory,
    );
    if (subscribed.code !== 0) throw Error(`kraka thread list failed: ${subscribed.stderr}`);
    expect(subscribed.stdout).toContain(f.threadId);
  });
}, 120_000);

test("2. kraka threads list pages through a thousand threads", async () => {
  await withInstalledThreads(archive, 999, async (f) => {
    const seen: string[] = [];
    let after: string | null = null,
      pages = 0;
    do {
      const next = await list(f, after);
      expect(next.rows.length).toBeGreaterThan(0);
      seen.push(...next.rows.map((row) => row.summary.threadId));
      after = next.continuation;
      pages++;
    } while (after && pages < 200);
    expect(after).toBeNull();
    expect(pages).toBeGreaterThan(1);
    expect(seen).toHaveLength(1000);
    expect(new Set(seen).size).toBe(1000);
    expect(seen).toContain(f.threadId);
  });
}, 300_000);
