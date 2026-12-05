import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { namedInterface } from "../connection/static-interface";
import { parseInstalledCommand } from "./installed-arguments";
import { run } from "./start";

const dir = mkdtempSync(join(tmpdir(), "kraka-start-arguments-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const state = join(dir, "state");

test("start takes the interface from --interface, then KRAKA_INTERFACE_DIR, the flag winning", () => {
  expect(parseInstalledCommand("start", ["--state-dir", state], {})).toEqual({
    kind: "foreground",
    stateDir: state,
    action: "print",
  });
  expect(
    parseInstalledCommand("start", ["--state-dir", state, "--interface", "built"], {}),
  ).toEqual({
    kind: "foreground",
    stateDir: state,
    action: "print",
    interfaceDirectory: resolve("built"),
  });
  expect(
    parseInstalledCommand("start", ["--state-dir", state, "--print-pairing"], {
      KRAKA_INTERFACE_DIR: "/from/environment",
    }),
  ).toEqual({
    kind: "foreground",
    stateDir: state,
    action: "print",
    interfaceDirectory: "/from/environment",
  });
  expect(
    parseInstalledCommand("start", ["--state-dir", state, "--interface", "/from/flag"], {
      KRAKA_INTERFACE_DIR: "/from/environment",
    }),
  ).toMatchObject({ interfaceDirectory: "/from/flag" });
  expect(
    parseInstalledCommand("start", ["--state-dir", state], { KRAKA_INTERFACE_DIR: "" }),
  ).not.toHaveProperty("interfaceDirectory");
  expect(() =>
    parseInstalledCommand("start", ["--state-dir", state, "--local-owner", "--interface", "x"], {}),
  ).toThrow("--interface needs the foreground host");
  expect(
    parseInstalledCommand("start", ["--state-dir", state, "--local-owner"], {
      KRAKA_INTERFACE_DIR: "/ignored",
    }),
  ).toEqual({ kind: "writer", stateDir: state, recording: null });
});

test("daemon takes the same flag and variable with the same precedence", () => {
  expect(namedInterface(undefined, {})).toBeUndefined();
  expect(namedInterface(undefined, { KRAKA_INTERFACE_DIR: "/env" })).toBe("/env");
  expect(namedInterface("/flag", { KRAKA_INTERFACE_DIR: "/env" })).toBe("/flag");
  expect(namedInterface(undefined, { KRAKA_INTERFACE_DIR: "" })).toBeUndefined();
});

test("start refuses to run when the named directory holds no build, before touching the state", async () => {
  const empty = join(dir, "empty");
  mkdirSync(empty, { recursive: true });
  writeFileSync(join(empty, "notes.txt"), "no page");
  const fresh = join(dir, "untouched");
  await expect(run(["--state-dir", fresh, "--interface", empty])).rejects.toThrow(
    `No built interface at ${empty}`,
  );
  const previous = process.env.KRAKA_INTERFACE_DIR;
  process.env.KRAKA_INTERFACE_DIR = join(dir, "missing");
  try {
    await expect(run(["--state-dir", fresh])).rejects.toThrow(
      `No built interface at ${join(dir, "missing")}`,
    );
  } finally {
    if (previous === undefined) delete process.env.KRAKA_INTERFACE_DIR;
    else process.env.KRAKA_INTERFACE_DIR = previous;
  }
  expect(existsSync(fresh)).toBe(false);
});

test("start runs in the background on request, and names its state directory from the platform when omitted", () => {
  expect(parseInstalledCommand("start", ["--state-dir", state, "--background"], {})).toEqual({
    kind: "foreground",
    stateDir: state,
    action: "background",
  });
  expect(() =>
    parseInstalledCommand("start", ["--state-dir", state, "--background", "--open-browser"], {}),
  ).toThrow();
  expect(parseInstalledCommand("start", [], { KRAKA_STATE_DIR: state })).toMatchObject({
    stateDir: state,
  });
  expect(parseInstalledCommand("identity", ["--json"], { KRAKA_STATE_DIR: state })).toEqual({
    kind: "identity",
    stateDir: state,
  });
  expect(() => parseInstalledCommand("identity", [], {})).toThrow("--json");
});
