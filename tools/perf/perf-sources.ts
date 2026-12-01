import { join } from "node:path";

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

export async function perfSourcePath(root: string, source: PerfSource): Promise<string> {
  const paths = perfSources[source];
  for (const path of paths) if (await Bun.file(join(root, path)).exists()) return path;
  throw new MissingPerfSource(source, root, paths);
}

const reported = new Set<string>();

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
