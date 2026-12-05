import { expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildWeb } from "../build";

test("the production bundle carries nothing from the sample environment", async () => {
  const out = await mkdtemp(join(tmpdir(), "kraka-web-"));
  try {
    const inputs = await buildWeb(out);
    expect(inputs.some((path) => path.includes("src/platform/live/live-platform.ts"))).toBe(true);
    expect(inputs.filter((path) => path.includes("src/dev/"))).toEqual([]);
    const scripts = (await readdir(out)).filter((name) => name.endsWith(".js"));
    const text = (await Promise.all(scripts.map((name) => readFile(join(out, name), "utf8")))).join(
      "\n",
    );
    expect(text).not.toContain("env_sample");
    expect(text).not.toContain("KRAKA_WEB_WORK");
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}, 120_000);
