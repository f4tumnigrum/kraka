import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import type { ExecutorRegistration } from "@kraka/environment";
import { AttemptIdSchema, ExecutorInstanceIdSchema, ObjectVersionSchema } from "@kraka/protocol";
import { antigravityFamily } from "../src/family";
import { antigravitySetup } from "../src/native";
import { antigravityArgs } from "../src/translate";
import { antigravityProfile } from "../src/native";

const peer = join(import.meta.dir, "../../adapter-acp/testing/acp-fixture-peer.ts");
const fixture = (name: string) =>
  join(import.meta.dir, "../../../fixtures/executors/antigravity", name);
const registration = (args: string[], configurationRoot: string | null): ExecutorRegistration => ({
  family: "antigravity",
  instanceId: v.parse(ExecutorInstanceIdSchema, "antigravity-test"),
  version: v.parse(ObjectVersionSchema, "1"),
  displayName: "Antigravity",
  enabled: true,
  driver: {
    executable: process.execPath,
    args,
    endpoint: null,
    configurationRoot,
    historyRoot: null,
    variables: {},
  },
  credential: null,
  model: null,
  permission: { ceiling: "open", selected: "ask" },
});

test("Launch arguments run agy's ACP server and keep its state in the configured directory", () => {
  expect(antigravityArgs(undefined, null, antigravityProfile)).toEqual(["acp"]);
  expect(antigravityArgs([], "/state/.gemini", antigravityProfile)).toEqual([
    "acp",
    "--gemini-dir",
    "/state/.gemini",
  ]);
  expect(antigravityArgs(["acp", "--gemini-dir", "/x"], "/y", antigravityProfile)).toEqual([
    "acp",
    "--gemini-dir",
    "/x",
  ]);
  expect(antigravityArgs(undefined, null, antigravityProfile)).not.toContain(
    "--dangerously-skip-permissions",
  );
  expect(antigravityProfile?.modes).toEqual({
    ask: "default",
    edits: "accept-edits",
    open: "auto",
  });
  expect(antigravitySetup.configurationRoot.fallback("/home/u")).toBe("/home/u/.gemini");
  expect(antigravitySetup.markers("/home/u/.gemini", false, "/home/u")).toEqual([
    "/home/u/.gemini/antigravity-cli/installation_id",
  ]);
}, 30000);

test("The captured agy 1.5.23 handshake probes as signed out with its terminal sign-in", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "agy-probe-"));
  try {
    const probe = await antigravityFamily.probe(
      registration([peer, fixture("handshake.jsonl")], join(scratch, ".gemini")),
      scratch,
      { PATH: process.env.PATH ?? "" },
    );
    expect(probe.binaryVersion).toBe("1.5.23");
    expect(probe.compatibilityAdvisory).toBeNull();
    expect(probe.declaration.readiness.authenticated.state).toBe("no");
    expect(probe.authenticationReason).toBe("Sign in by running: agy acp --login");
    expect(probe.declaration.permission).toMatchObject({
      modes: ["ask", "edits", "open"],
      enforcement: "native",
    });
    const m = probe.declaration.matrix;
    expect({
      resume: m.resumeSessionAfterProcessExit.kind,
      image: m.submitImageInput.kind,
      steer: m.steerCurrentRound.kind,
      history: m.readHistory.kind,
    }).toEqual({ resume: "native", image: "native", steer: "native", history: "native" });
    const opened = await probe.driver(0).open(null, v.parse(AttemptIdSchema, crypto.randomUUID()), {
      workingDirectory: scratch,
      additionalDirectories: [],
      environment: {},
      model: { id: "default", options: {} },
      permission: { ceiling: "open", selected: "ask" },
    });
    expect(opened).toMatchObject({
      kind: "rejected",
      reason: "notAuthenticated",
      message: expect.stringContaining("agy acp --login"),
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}, 30000);

test("Every Antigravity fixture header says whether it was captured", () => {
  const headers = [
    "basic-turn",
    "clear",
    "command-approval",
    "compact",
    "error",
    "handshake",
    "interrupt",
    "resume",
    "steer",
    "terminal-auth",
    "version",
  ].map((name) => {
    const first = readFileSync(fixture(`${name}.jsonl`), "utf8").split("\n")[0] ?? "{}";
    return [name, (JSON.parse(first) as { sourceRevision: string }).sourceRevision];
  });
  for (const [name, source] of headers)
    expect([name, source === "agy 1.5.23" || source?.startsWith("synthetic,")]).toEqual([
      name,
      true,
    ]);
}, 30000);
