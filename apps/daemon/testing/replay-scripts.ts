import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import type { ExecutorFamily, ExecutorRegistration, FamilyProbe } from "@kraka/environment";
import { parseReplayScript } from "@kraka/adapter-replay";
import { createReplayScriptFamily } from "@kraka/adapter-replay/testing";

const replayScriptDirectory = join(import.meta.dir, "../../../fixtures/replay-scripts");

export type StubHistory = { readonly cwd: string; readonly lastUsedAt?: number };
export type StubOptions = {
  readonly directory: string;
  readonly signedIn?: boolean;
  readonly history?: readonly StubHistory[];
};

function seedStub(options: StubOptions) {
  const executable = join(options.directory, "stub-program");
  const configurationRoot = join(options.directory, "config");
  const sessions = join(configurationRoot, "sessions");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(executable, '#!/bin/sh\necho "stub 1.2.3"\n');
  chmodSync(executable, 0o755);
  const marker = join(configurationRoot, "signed-in");
  if (options.signedIn) writeFileSync(marker, "fake-signed-in\n");
  else rmSync(marker, { force: true });
  for (const [index, entry] of (options.history ?? []).entries()) {
    const folder = join(sessions, `folder-${index + 1}`);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, "session.jsonl");
    writeFileSync(file, `${JSON.stringify({ cwd: entry.cwd })}\n`);
    const at = (entry.lastUsedAt ?? Date.now() - index * 60_000) / 1000;
    utimesSync(file, at, at);
    utimesSync(folder, at, at);
  }
  return { executable, configurationRoot, marker };
}

export function replayScriptExecutor(
  options: {
    scripts?: readonly string[];
    paceMs?: number;
    instanceId?: string;
    stub?: StubOptions;
  } = {},
) {
  const names =
    options.scripts ??
    readdirSync(replayScriptDirectory)
      .filter((file) => file.endsWith(".jsonl"))
      .map((file) => file.slice(0, -".jsonl".length))
      .sort();
  const scripts = names.map((name) =>
    parseReplayScript(
      readFileSync(isAbsolute(name) ? name : join(replayScriptDirectory, `${name}.jsonl`), "utf8"),
    ),
  );
  const replay = createReplayScriptFamily(
    scripts,
    options.paceMs === undefined ? {} : { paceMs: options.paceMs },
  );
  const instanceId = options.instanceId ?? "replay-script";
  const firstModel = scripts[0]?.header.model.id ?? "";
  const seeded = options.stub ? seedStub(options.stub) : null;
  const family: ExecutorFamily = seeded
    ? {
        ...replay.family,
        setup: {
          label: "Stub",
          command: "stub-program",
          installLocations: () => [],
          configurationRoot: {
            variable: "KRAKA_STUB_HOME",
            fallback: () => seeded.configurationRoot,
            stored: "always",
          },
          historyRoot: null,
          markers: (root) => [join(root, "signed-in")],
          history: { layout: "folderPerProject", directory: (root) => join(root, "sessions") },
          install: null,
          signIn: { command: `${seeded.executable} login`, inProgram: null },
          loginInteractions: [],
          update: null,
          supportedVersion: null,
          recommendedVersion: null,
        },
        supports: (reg) =>
          replay.family.supports(reg) ||
          (reg.driver.executable === seeded.executable &&
            reg.driver.endpoint === null &&
            reg.credential === null),
        async probe(reg, cwd, environment, scope) {
          const probe = await replay.family.probe(reg, cwd, environment, scope);
          if (reg.driver.executable !== seeded.executable) return probe;
          return stubProbe(probe, reg);
        },
      }
    : replay.family;
  function stubProbe(probe: FamilyProbe, reg: ExecutorRegistration): FamilyProbe {
    if (!seeded) return probe;
    const at = Date.now();
    const installed = existsSync(seeded.executable);
    const signedIn = existsSync(
      join(reg.driver.configurationRoot ?? seeded.configurationRoot, "signed-in"),
    );
    const layer = (yes: boolean) => ({ state: yes ? "yes" : "no", verifiedAt: at }) as const;
    const unknown = { state: "unknown", verifiedAt: null } as const;
    return {
      ...probe,
      refresh: async (scope) => stubProbe(await probe.refresh(scope), reg),
      binaryVersion: installed ? "1.2.3" : null,
      retryAt: at + 1000,
      declaration: {
        ...probe.declaration,
        readiness: {
          configured: layer(true),
          installed: layer(installed),
          authenticated: installed ? layer(signedIn) : unknown,
          model: installed && signedIn ? layer(true) : unknown,
          operation: installed && signedIn ? layer(true) : unknown,
        },
      },
    };
  }
  const registration = (id: string, executable: string | null, root: string | null) => ({
    family: "replay",
    instanceId: id,
    enabled: true,
    displayName: executable ? "Stub" : "Replay",
    driver: {
      executable,
      endpoint: null,
      historyRoot: null,
      configurationRoot: root,
      variables: {},
    },
    credential: null,
    model: { id: firstModel, options: {} },
    permission: { ceiling: "open", selected: "ask" },
  });
  return {
    family,
    release: replay.release,
    instanceId,
    models: Object.fromEntries(scripts.map((s) => [s.header.scenario, s.header.model.id])),
    configure: (expectedVersion: string | null = null) => ({
      expectedVersion,
      registration: registration(instanceId, null, null),
    }),
    stub: seeded && {
      instanceId: `${instanceId}-stub`,
      executable: seeded.executable,
      configurationRoot: seeded.configurationRoot,
      configure: (expectedVersion: string | null = null) => ({
        expectedVersion,
        registration: registration(
          `${instanceId}-stub`,
          seeded.executable,
          seeded.configurationRoot,
        ),
      }),
      signIn: () => writeFileSync(seeded.marker, "fake-signed-in\n"),
      signOut: () => rmSync(seeded.marker, { force: true }),
    },
  };
}
