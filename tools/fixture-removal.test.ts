import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFixtureState } from "./fixtures/replay-process";
import { settled } from "./fixtures/settled";

async function populated() {
  const dir = await mkdtemp(join(tmpdir(), "kraka-removal-"));
  await mkdir(join(dir, "state"));
  await writeFile(join(dir, "peer.exe"), "image");
  await writeFile(join(dir, "state", "environment.sqlite"), "rows");
  return dir;
}
function busy(path: string) {
  return Object.assign(Error(`EBUSY: resource busy or locked, rm '${path}'`), { code: "EBUSY" });
}
test("fixture removal retries a busy directory until the holder lets go", async () => {
  const dir = await populated();
  let attempts = 0;
  await removeFixtureState(dir, {
    patience: 10000,
    async remove(path) {
      if (++attempts < 3) throw busy(path);
      await rm(path, { recursive: true, force: true });
    },
  });
  expect(attempts).toBe(3);
  expect(existsSync(dir)).toBe(false);
}, 60000);
test("fixture removal reports what is left when the directory stays busy", async () => {
  const dir = await populated();
  let attempts = 0;
  try {
    const removal = removeFixtureState(dir, {
      patience: 120,
      async remove(path) {
        attempts++;
        throw busy(path);
      },
    });
    expect(await settled(removal)).toThrow(
      /^Cannot remove fixture directory .+ after \d+ attempts over \d+ ms\. Remaining entries: \["state"\]\. Blocked files: \[\]\. Processes using it: /,
    );
    expect(attempts).toBeGreaterThan(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);
test("fixture removal does not retry without patience or for a permanent failure", async () => {
  const dir = await populated();
  let attempts = 0;
  try {
    expect(
      await settled(
        removeFixtureState(dir, {
          patience: 0,
          async remove(path) {
            attempts++;
            throw busy(path);
          },
        }),
      ),
    ).toThrow(/after 1 attempts/);
    expect(
      await settled(
        removeFixtureState(dir, {
          patience: 10000,
          async remove() {
            attempts++;
            throw Object.assign(Error("EROFS: read-only file system"), { code: "EROFS" });
          },
        }),
      ),
    ).toThrow(/after 1 attempts/);
    expect(attempts).toBe(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);
