import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FRESHNESS, fingerprint, probeReason, type Freshness } from "./readiness-freshness";

const state = (over: Partial<Freshness> = {}): Freshness => ({
  version: "1",
  fingerprint: "same",
  probedAt: 0,
  ready: true,
  failures: 0,
  ...over,
});
const at = (
  ms: number,
  over: { fingerprint?: string; asked?: boolean; version?: string } = {},
) => ({
  version: over.version ?? "1",
  fingerprint: over.fingerprint ?? "same",
  at: ms,
  asked: over.asked ?? false,
});

test("the full probe runs on first sight and after a new configuration, and not again while nothing changed", () => {
  expect(probeReason(undefined, at(0))).toBe("firstSight");
  expect(probeReason(state(), at(10, { version: "2" }))).toBe("firstSight");
  expect(probeReason(state(), at(60 * 60_000))).toBeNull();
  expect(probeReason(state(), at(60 * 60_000, { asked: true }))).toBeNull();
  expect(probeReason(state(), at(FRESHNESS.readyMs))).toBe("stale");
}, 5000);

test("a changed program or sign-in file probes a ready instance after a quiet gap, even when asked, and a waiting one soon", () => {
  const changed = { fingerprint: "other" };
  expect(probeReason(state(), at(5 * 60_000, changed))).toBeNull();
  expect(probeReason(state(), at(FRESHNESS.readyChangedMs, changed))).toBe("changed");
  expect(probeReason(state(), at(FRESHNESS.changedGapMs, { ...changed, asked: true }))).toBeNull();
  expect(
    probeReason(state({ ready: false, failures: 9 }), at(FRESHNESS.changedGapMs, changed)),
  ).toBe("changed");
  expect(probeReason(state({ ready: false }), at(1000, { ...changed, asked: true }))).toBe(
    "changed",
  );
  expect(probeReason(state({ ready: false }), at(1000, { asked: true }))).toBeNull();
}, 5000);

test("an instance that is not ready retries on a bounded backoff, and sooner when a person asks", () => {
  const waiting = (failures: number) => state({ ready: false, failures });
  expect(probeReason(waiting(1), at(29_000))).toBeNull();
  expect(probeReason(waiting(1), at(30_000))).toBe("retry");
  expect(probeReason(waiting(3), at(60_000))).toBeNull();
  expect(probeReason(waiting(3), at(120_000))).toBe("retry");
  expect(probeReason(waiting(40), at(29 * 60_000))).toBeNull();
  expect(probeReason(waiting(40), at(30 * 60_000))).toBe("retry");
  expect(probeReason(waiting(40), at(5000, { asked: true }))).toBeNull();
  expect(probeReason(waiting(40), at(FRESHNESS.askedGapMs, { asked: true }))).toBe("asked");
}, 5000);

test("the fingerprint follows a file's time, size and presence without reading it", () => {
  const dir = mkdtempSync(join(tmpdir(), "kraka-freshness-"));
  try {
    const file = join(dir, "auth.json");
    const missing = fingerprint([file]);
    writeFileSync(file, "x");
    utimesSync(file, 1000, 1000);
    const written = fingerprint([file]);
    expect(written).not.toBe(missing);
    expect(fingerprint([file])).toBe(written);
    utimesSync(file, 2000, 2000);
    expect(fingerprint([file])).not.toBe(written);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 5000);
