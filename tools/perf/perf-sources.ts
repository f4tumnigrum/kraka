import { join } from "node:path";

// A probe decides whether it applies to a product tree by whether one source file is there. A
// file that moves would turn the probe off without a word, so every such path lives in this one
// table, and a tree that has none of a source's paths is reported, not passed over.
//
// Each list runs from the newest path to the oldest. When a file moves, put its new path in
// front and keep the old ones: a probe also measures older trees.
export const perfSources = {
  inputCommand: [
    "packages/environment/src/thread/input-command.ts",
    "packages/environment/src/input-command.ts",
  ],
  durableWriter: ["packages/daemon/src/host/writer-host.ts", "packages/daemon/src/first-send.ts"],
  threadSubscriptions: [
    "packages/daemon/src/connection/thread-connection.ts",
    "packages/daemon/src/thread-connection.ts",
  ],
  toolActivity: ["packages/protocol/src/tool-activity.ts"],
  captureBoundary: [
    "packages/environment/src/checkpoint/capture-boundary.ts",
    "packages/environment/src/capture-boundary.ts",
  ],
  codexBindings: ["packages/environment/src/codex-bindings.ts"],
  browserDaemon: [
    "packages/daemon/src/connection/browser-daemon.ts",
    "packages/daemon/src/browser-daemon.ts",
  ],
  worktreePrepare: [
    "packages/environment/src/worktree/worktree-prepare.ts",
    "packages/environment/src/worktree-prepare.ts",
  ],
  listPass: [
    "packages/environment/src/thread/list-pass.ts",
    "packages/environment/src/list-pass.ts",
  ],
  localInputs: ["packages/client-runtime/hosts/sqlite.ts"],
  codexInstances: ["packages/daemon/src/codex-instances.ts"],
  flowSocket: [
    "packages/daemon/src/connection/flow-socket.ts",
    "packages/daemon/src/flow-socket.ts",
  ],
  releasePackager: ["tools/release/package-release.ts", "tools/package-release.ts"],
  ownerProvisioner: ["tools/perf/provision-owner.ts", "tools/fixtures/provision-owner.ts"],
  daemonManifest: ["packages/daemon/package.json"],
  protocolEntry: ["packages/protocol/src/index.ts"],
} as const satisfies Record<string, readonly string[]>;

export type PerfSource = keyof typeof perfSources;

// These had no existing path at 9d5265e already. Their probes have been reading the current
// tree as one without the feature since the files went away. The paths are kept as they were:
// which file took over each role is a question for whoever resumes the measurements.
export const perfSourcesAbsentHere: readonly PerfSource[] = ["codexBindings", "codexInstances"];

export class MissingPerfSource extends Error {
  constructor(
    readonly source: PerfSource,
    readonly root: string,
    readonly paths: readonly string[],
  ) {
    super(`${root} has no ${source} source (looked for ${paths.join(", ")})`);
    this.name = "MissingPerfSource";
  }
}

/** The first listed path of `source` that exists under `root`. Throws MissingPerfSource. */
export async function perfSourcePath(root: string, source: PerfSource): Promise<string> {
  const paths = perfSources[source];
  for (const path of paths) if (await Bun.file(join(root, path)).exists()) return path;
  throw new MissingPerfSource(source, root, paths);
}

const reported = new Set<string>();

/**
 * For a probe that reads a missing source as "this tree does not have the feature": whether the
 * source is there, with one line of reason when it is not. The caller then records the probe as
 * not applicable, or throws if the tree was required to have it.
 */
export async function perfSourcePresent(
  root: string,
  source: PerfSource,
  probe: string,
  report: (line: string) => void = console.error,
): Promise<boolean> {
  try {
    await perfSourcePath(root, source);
    return true;
  } catch (error) {
    if (!(error instanceof MissingPerfSource)) throw error;
    const line = `${probe}: ${error.message}`;
    if (!reported.has(line)) {
      reported.add(line);
      report(line);
    }
    return false;
  }
}
