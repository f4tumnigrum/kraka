import { readdir, readFile } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import { importSpecifiers } from "./check-boundaries";
import { codeOnly } from "./check-test-timeouts";
import { repositoryRoot } from "../fixtures/shared/repository";

export type PackageLayout = {
  package: string;
  rootFiles: readonly string[];
  domains: readonly string[];
  barrels: "perDomain" | "none";
  entry?: "modules" | "program";
};

export const packageLayouts: readonly PackageLayout[] = [
  {
    package: "packages/adapter-acp",
    rootFiles: [
      "acp-session-actions.test.ts",
      "acp-stdio-turn.test.ts",
      "acp.ts",
      "adapter.ts",
      "attachments.ts",
      "compact.ts",
      "family.ts",
      "history.ts",
      "index.ts",
      "native.ts",
      "negotiation.ts",
      "profiles.ts",
      "rpc.ts",
      "session.ts",
      "tools-bridge.ts",
      "tools-relay-entry.ts",
      "tools-relay.ts",
      "translate.ts",
      "transport.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/adapter-antigravity",
    rootFiles: ["family.ts", "index.ts", "native.ts", "translate.ts"],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/adapter-claude-code",
    rootFiles: [
      "adapter.ts",
      "approvals.ts",
      "child-timing.ts",
      "claude-full-rows.test.ts",
      "claude-recorded.test.ts",
      "claude-sdk-drift.test.ts",
      "claude-sign-in.test.ts",
      "claude-spares.ts",
      "claude-version.test.ts",
      "claude-workflow-stop.test.ts",
      "family.ts",
      "history-actions.ts",
      "history-entry.ts",
      "history-worker.ts",
      "history.ts",
      "index.ts",
      "instance-services.ts",
      "native.ts",
      "session.ts",
      "spare-adoption.test.ts",
      "spare-memory.ts",
      "spare-pool.test.ts",
      "spare-pool.ts",
      "tools-bridge.ts",
      "translate.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/adapter-codex",
    rootFiles: [
      "account-usage.ts",
      "adapter.ts",
      "call-results.ts",
      "codex-discovery.test.ts",
      "codex-login-adapter.test.ts",
      "codex-recorded.test.ts",
      "codex-resilience.test.ts",
      "codex-schema-drift.test.ts",
      "codex-session-actions.test.ts",
      "discovery.ts",
      "family.ts",
      "history.ts",
      "index.ts",
      "input.ts",
      "login.ts",
      "native-numbers.ts",
      "native.ts",
      "requests.test.ts",
      "requests.ts",
      "rollback.ts",
      "session-actions.ts",
      "session-handle.ts",
      "stdio.ts",
      "tools-bridge.ts",
      "translate.test.ts",
      "translate.ts",
      "usage-history.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/adapter-opencode",
    rootFiles: [
      "adapter.ts",
      "capabilities.ts",
      "family.ts",
      "index.ts",
      "instance.ts",
      "native.ts",
      "opencode-correlation.test.ts",
      "opencode-full-rows.test.ts",
      "opencode-history-recovery.test.ts",
      "recovery.ts",
      "service.ts",
      "session.ts",
      "tools-bridge.ts",
      "translate.ts",
      "wire.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/adapter-pi",
    rootFiles: [
      "adapter.ts",
      "discovery.ts",
      "family.ts",
      "history-boundary.ts",
      "history.ts",
      "index.ts",
      "launch.ts",
      "native.ts",
      "pi-rpc-turn.test.ts",
      "pi-session-actions.test.ts",
      "rpc.ts",
      "session.ts",
      "tools-bridge.ts",
      "translate.ts",
      "windows-process.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/adapter-replay",
    rootFiles: [
      "adapter.ts",
      "fixture-credentials.ts",
      "index.ts",
      "jsonl.d.ts",
      "native.ts",
      "recording.test.ts",
      "recording.ts",
      "replay.test.ts",
      "script.ts",
      "translate.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/browser-host",
    rootFiles: [
      "control-socket.ts",
      "index.ts",
      "linked-pairing.ts",
      "machines.ts",
      "page.ts",
      "platform.ts",
      "saved-route.ts",
      "session.ts",
      "storage.ts",
      "terminal.ts",
      "thread-list.ts",
      "thread.ts",
      "work-link.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/cli-client",
    rootFiles: [
      "command-client.ts",
      "desktop-open.ts",
      "device-client.ts",
      "executor-client.test.ts",
      "executor-client.ts",
      "git-client.ts",
      "identity.ts",
      "index.ts",
      "owner-bootstrap.ts",
      "owner-session.ts",
      "pairing.ts",
      "routes.ts",
      "settings.ts",
      "terminal-client.ts",
      "terminal-detach.ts",
      "thread-cache.ts",
      "thread-follow.ts",
      "thread-list.ts",
      "thread-pages.ts",
      "thread-search.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "packages/client-runtime",
    rootFiles: [
      "attention.ts",
      "capture-range.ts",
      "device-renewal.ts",
      "git-observations.ts",
      "index.ts",
      "linked-machines.ts",
      "list-connection.ts",
      "new-work.ts",
      "outbox.ts",
      "platform.ts",
      "preview-observations.ts",
      "queue-draft.ts",
      "registration.ts",
      "review-drafts.ts",
      "rollback.ts",
      "route-attempt.ts",
      "route-timers.ts",
      "routes.ts",
      "saved-route.ts",
      "scheduled-tasks.ts",
      "session.ts",
      "setting-batch.ts",
      "setting-storage.ts",
      "settings.ts",
      "subscription-session.ts",
      "terminal-observations.ts",
      "terminal.ts",
      "thread-installation.ts",
      "thread-link.ts",
      "thread-list.ts",
      "thread-pass.ts",
      "thread-replica.ts",
      "thread-search.ts",
      "tool-activity.ts",
      "workspace-files.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "apps/daemon",
    rootFiles: ["index.ts"],
    domains: ["host", "connection", "executor", "work", "preview", "terminal"],
    barrels: "none",
    entry: "program",
  },
  {
    package: "apps/desktop",
    rootFiles: [
      "bridge.test.ts",
      "bridge.ts",
      "device-key.test.ts",
      "device-key.ts",
      "instance.ts",
      "main.ts",
      "open-receiver.test.ts",
      "open-receiver.ts",
      "preload.js",
      "profile.ts",
      "route-switch.ts",
      "saved-routes.ts",
      "ssh-command.ts",
      "ssh-forward.test.ts",
      "ssh-forward.ts",
      "ssh-hosts.test.ts",
      "ssh-hosts.ts",
      "ssh-process.ts",
      "ssh-profiles.ts",
      "thread.html",
      "thread.js",
      "work-host.ts",
      "work-target.test.ts",
      "work-target.ts",
    ],
    domains: ["interface"],
    barrels: "none",
  },
  {
    package: "packages/environment",
    rootFiles: ["index.ts"],
    domains: [
      "access",
      "checkpoint",
      "executor",
      "forge",
      "git",
      "host",
      "preview",
      "project",
      "schedule",
      "session",
      "settings",
      "store",
      "terminal",
      "thread",
      "worktree",
    ],
    barrels: "perDomain",
  },
  {
    package: "packages/interface-core",
    rootFiles: [
      "index.ts",
      "appearance.ts",
      "behavior.ts",
      "brand.ts",
      "color.ts",
      "commands.ts",
      "composer.ts",
      "desktop-bridge.ts",
      "desktop-channels.ts",
      "desktop-checks.ts",
      "fonts.ts",
      "host.ts",
      "image.ts",
      "keys.ts",
      "language.ts",
      "layout.test.ts",
      "tabs.test.ts",
      "layout.ts",
      "styles.ts",
      "tabs.ts",
      "theme.ts",
      "typography.ts",
      "window.ts",
    ],
    domains: [
      "devices",
      "machines",
      "projects",
      "repo",
      "text",
      "threads",
      "timeline",
      "tweakcn",
      "work",
    ],
    barrels: "none",
  },
  {
    package: "packages/protocol",
    rootFiles: [
      "access-management.ts",
      "access.test.ts",
      "access.ts",
      "account-usage.ts",
      "attachments.test.ts",
      "attachments.ts",
      "attention.ts",
      "canonical-json.ts",
      "checkpoints.ts",
      "child-work.test.ts",
      "common-fields.ts",
      "context-operations.test.ts",
      "context-operations.ts",
      "desktop-ipc.ts",
      "desktop-open.ts",
      "desktop-work-ipc.test.ts",
      "desktop-work-ipc.ts",
      "device-admin.ts",
      "device-pairing.ts",
      "device-registration.ts",
      "executor-capabilities.ts",
      "executor-instance.ts",
      "executor-setup.ts",
      "executor-tools.ts",
      "executor-warm.test.ts",
      "executor-warm.ts",
      "forge-issues.ts",
      "forge-pulls.ts",
      "forge-review.ts",
      "forge-watch.ts",
      "forge.ts",
      "git-branches.ts",
      "git-types.ts",
      "handoffs.test.ts",
      "handoffs.ts",
      "handshake.ts",
      "ids.test.ts",
      "ids.ts",
      "index.ts",
      "input-content.ts",
      "instance-login.ts",
      "link-facts.ts",
      "lifecycle.ts",
      "native-sessions.ts",
      "objects.ts",
      "origins.test.ts",
      "origins.ts",
      "ports.ts",
      "preview.test.ts",
      "preview.ts",
      "private-secrets.ts",
      "projects.ts",
      "queue-changes.ts",
      "route-catalog.test.ts",
      "route-diagnostics.ts",
      "routes.test.ts",
      "routes.ts",
      "scheduled-tasks.ts",
      "schemas.ts",
      "session-transitions.ts",
      "settings.ts",
      "ssh-profiles.ts",
      "terminal.ts",
      "thread-list.ts",
      "thread-mode.test.ts",
      "thread-mode.ts",
      "thread-pages.ts",
      "thread-search.ts",
      "timeline.ts",
      "tool-activity.ts",
      "upgrades.ts",
      "web-crypto.ts",
      "workflows.ts",
      "workspace-contracts.test.ts",
      "workspace-moves.ts",
      "workspace.ts",
      "worktrees.ts",
      "writing.ts",
    ],
    domains: ["requests", "wire"],
    barrels: "none",
    entry: "modules",
  },
  {
    package: "apps/web",
    rootFiles: ["assets.d.ts", "index.html", "main.tsx", "markdown-it.d.ts"],
    domains: [
      "app",
      "components",
      "design-system",
      "dev",
      "features",
      "hooks",
      "lib",
      "navigation",
      "platform",
      "shared",
      "styles",
    ],
    barrels: "none",
    entry: "program",
  },
];

export const registryDirectories: readonly string[] = [
  "signed-requests",
  "writer-features",
  "store-features",
  "commands",
  "executor-families",
  "service",
];

const indexFile = /(?:^|\/)index\.tsx?$/;

const exportFrom =
  /\bexport\s+(?:type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*(["'])( *)\2\s*;?/g;

export function entryExports(source: string): {
  exports: { star: boolean; specifier: string; line: number }[];
  other: number | null;
} {
  const code = codeOnly(source);
  const exports: { star: boolean; specifier: string; line: number }[] = [];
  let rest = code;
  for (const match of code.matchAll(exportFrom)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const close = code.lastIndexOf(match[2] ?? '"', end - 1);
    exports.push({
      star: (match[1] ?? "").startsWith("*"),
      specifier: source.slice(close - (match[3]?.length ?? 0), close),
      line: source.slice(0, start).split("\n").length,
    });
    rest = rest.slice(0, start) + " ".repeat(end - start) + rest.slice(end);
  }
  const leftover = rest.search(/\S/);
  return { exports, other: leftover === -1 ? null : source.slice(0, leftover).split("\n").length };
}

export function findLayoutViolations(
  layout: PackageLayout,
  name: string,
  files: Readonly<Record<string, string>>,
): string[] {
  const violations: string[] = [];
  const at = layout.package;
  const paths = Object.keys(files).sort();
  const directories = new Set<string>();

  for (const path of paths) {
    const parts = path.split("/");
    if (parts[0] !== "src") continue;
    if (parts.length === 2) {
      if (!layout.rootFiles.includes(parts[1] ?? ""))
        violations.push(
          `${at}/${path} is not a listed root file. Move it into a domain directory, or list it in rootFiles.`,
        );
    } else if (parts[1]) directories.add(parts[1]);
  }
  for (const directory of [...directories].sort())
    if (!layout.domains.includes(directory) && !registryDirectories.includes(directory))
      violations.push(
        `${at}/src/${directory}/ is neither a listed domain nor a registry directory.`,
      );
  if (layout.barrels === "perDomain")
    for (const domain of layout.domains)
      if (!(`src/${domain}/index.ts` in files))
        violations.push(`${at}/src/${domain}/ has no index.ts.`);

  const listsNames = (path: string, what: string) => {
    const source = files[path];
    if (source === undefined) return;
    const { exports, other } = entryExports(source);
    if (other !== null)
      violations.push(
        `${at}/${path}:${other} is not an export from another file. ${what} holds only export statements.`,
      );
    for (const item of exports)
      if (item.star)
        violations.push(
          `${at}/${path}:${item.line} uses export * from ${item.specifier}. ${what} lists each exported name.`,
        );
  };
  const style = layout.entry ?? (layout.barrels === "perDomain" ? "domains" : "named");
  const root = files["src/index.ts"];
  if (style === "named")
    listsNames("src/index.ts", "The root entry of a package without domain indexes");
  else if (root !== undefined && style !== "program") {
    const { exports, other } = entryExports(root);
    if (other !== null)
      violations.push(
        `${at}/src/index.ts:${other} is not an export from another file. The root entry holds only export statements.`,
      );
    const wholes = new Set([
      ...layout.domains.map((domain) => `./${domain}`),
      ...(style === "modules"
        ? layout.rootFiles.map((file) => `./${file.replace(/\.tsx?$/, "")}`)
        : []),
    ]);
    for (const item of exports) {
      if (item.star && !wholes.has(item.specifier))
        violations.push(
          style === "domains"
            ? `${at}/src/index.ts:${item.line} uses export * from ${item.specifier}, which is not a listed domain.`
            : `${at}/src/index.ts:${item.line} uses export * from ${item.specifier}, which is neither a listed root file nor a listed domain.`,
        );
      if (!item.star && style === "domains")
        violations.push(
          `${at}/src/index.ts:${item.line} names exports from ${item.specifier}. The root entry of a package with domain indexes has only export * from "./<domain>"; list the name in the domain's index.ts.`,
        );
    }
  }
  if (layout.barrels === "perDomain")
    for (const domain of layout.domains) listsNames(`src/${domain}/index.ts`, "A domain index");

  for (const path of paths) {
    if (!/\.tsx?$/.test(path)) continue;
    for (const { specifier, line } of importSpecifiers(files[path] ?? "")) {
      if (specifier === name) {
        violations.push(
          `${at}/${path}:${line} imports ${specifier}, its own package. Import the module file itself.`,
        );
        continue;
      }
      if (!/^\.{1,2}(?:\/|$)/.test(specifier)) continue;
      const base = posix.normalize(posix.join(posix.dirname(path), specifier));
      const target = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}/index.ts`,
        `${base}/index.tsx`,
      ].find((candidate) => candidate in files);
      if (!target || !indexFile.test(target)) continue;
      const domain = /^src\/([^/]+)\/index\.ts$/.exec(target)?.[1];
      if (path === "src/index.ts" && domain && layout.domains.includes(domain)) continue;
      if (path.startsWith("testing/") && target === "src/index.ts") continue;
      violations.push(
        `${at}/${path}:${line} imports ${specifier}, which is ${at}/${target}. Import the module file itself; an index file is for other packages.`,
      );
    }
  }
  return violations;
}

async function packageFiles(directory: string, prefix = ""): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules")
        Object.assign(files, await packageFiles(join(directory, entry.name), path));
    } else if (entry.isFile()) {
      files[path] = /\.tsx?$/.test(entry.name)
        ? await readFile(join(directory, entry.name), "utf8")
        : "";
    }
  }
  return files;
}

export async function checkLayouts(
  rootDirectory: string,
  layouts: readonly PackageLayout[] = packageLayouts,
): Promise<string[]> {
  const violations: string[] = [];
  for (const layout of layouts) {
    const directory = join(rootDirectory, layout.package);
    let name: unknown;
    try {
      name = JSON.parse(await readFile(join(directory, "package.json"), "utf8")).name;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    if (typeof name !== "string") {
      violations.push(`${layout.package} is listed in packageLayouts but is not a package.`);
      continue;
    }
    violations.push(...findLayoutViolations(layout, name, await packageFiles(directory)));
  }
  return violations;
}

export type DirectoryLayout = {
  directory: string;
  files: readonly string[] | "any";
  directories: readonly string[];
};

export const directoryLayouts: readonly DirectoryLayout[] = [
  {
    directory: "tools",
    files: [],
    directories: ["checks", "fixtures", "integration", "live", "perf", "protocol", "release"],
  },
  {
    directory: "tools/fixtures",
    files: [],
    directories: [
      "acp",
      "browser",
      "claude",
      "codex",
      "common",
      "desktop",
      "executor",
      "forge",
      "opencode",
      "pi",
      "preview",
      "project",
      "replay",
      "route",
      "service",
      "session",
      "shared",
      "ssh",
      "terminal",
      "thread",
      "web",
      "worktree",
      "writer",
    ],
  },
  { directory: "tools/live", files: "any", directories: ["dedicated"] },
];

export function findDirectoryViolations(
  layout: DirectoryLayout,
  entries: readonly { name: string; directory: boolean }[],
): string[] {
  const violations: string[] = [];
  for (const entry of entries) {
    const path = `${layout.directory}/${entry.name}`;
    if (entry.directory) {
      if (!layout.directories.includes(entry.name))
        violations.push(
          `${path}/ is not a listed directory of ${layout.directory}/. Listed: ${layout.directories.join(", ")}.`,
        );
    } else if (layout.files !== "any" && !layout.files.includes(entry.name)) {
      violations.push(
        layout.files.length === 0
          ? `${path} sits directly in ${layout.directory}/, which holds only directories. Put it in one of: ${layout.directories.join(", ")}.`
          : `${path} is not a listed file of ${layout.directory}/.`,
      );
    }
  }
  return violations;
}

export async function checkDirectories(
  rootDirectory: string,
  layouts: readonly DirectoryLayout[] = directoryLayouts,
): Promise<string[]> {
  const violations: string[] = [];
  for (const layout of layouts) {
    let entries: { name: string; directory: boolean }[];
    try {
      entries = (await readdir(join(rootDirectory, layout.directory), { withFileTypes: true }))
        .filter((entry) => !entry.name.startsWith("."))
        .map((entry) => ({ name: entry.name, directory: entry.isDirectory() }));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      violations.push(`${layout.directory} is listed in directoryLayouts but is not a directory.`);
      continue;
    }
    violations.push(...findDirectoryViolations(layout, entries));
  }
  return violations;
}

export type NameScope = {
  directory: string;
  registries: readonly string[];
};

export const nameScopes: readonly NameScope[] = [
  ...packageLayouts.map((layout) => ({
    directory: layout.package,
    registries: registryDirectories.map((name) => `src/${name}`),
  })),
  { directory: "tools", registries: [] },
];

const codeFile = /\.[cm]?[jt]sx?$/;

export function findNameViolations(scope: NameScope, paths: readonly string[]): string[] {
  const named = new Map<string, string[]>();
  for (const path of [...paths].sort()) {
    const name = posix.basename(path);
    if (!codeFile.test(name) || /^index\.tsx?$/.test(name)) continue;
    if (scope.registries.some((registry) => path.startsWith(`${registry}/`))) continue;
    named.set(name, [...(named.get(name) ?? []), path]);
  }
  const violations: string[] = [];
  for (const [name, same] of named) {
    if (same.length < 2) continue;
    const listed = same.map((path) => `${scope.directory}/${path}`);
    violations.push(
      `${listed.slice(0, -1).join(", ")} and ${listed.at(-1)} have the same file name. Inside ${scope.directory} a file name is used once, outside the registry directories. Give the one that was added later a name with its domain in front: <domain>-${name}.`,
    );
  }
  return violations;
}

async function codePaths(directory: string, prefix = ""): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules")
        paths.push(...(await codePaths(join(directory, entry.name), path)));
    } else if (entry.isFile()) paths.push(path);
  }
  return paths;
}

export async function checkNames(
  rootDirectory: string,
  scopes: readonly NameScope[] = nameScopes,
): Promise<string[]> {
  const violations: string[] = [];
  for (const scope of scopes) {
    let paths: string[];
    try {
      paths = await codePaths(join(rootDirectory, scope.directory));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      violations.push(`${scope.directory} is listed in nameScopes but is not a directory.`);
      continue;
    }
    violations.push(...findNameViolations(scope, paths));
  }
  return violations;
}

if (import.meta.main) {
  const root = resolve(process.argv[2] ?? repositoryRoot);
  const violations = [
    ...(await checkLayouts(root)),
    ...(await checkDirectories(root)),
    ...(await checkNames(root)),
  ];
  for (const violation of violations) console.error(violation);
  if (violations.length > 0) process.exit(1);
  console.log(
    `Source layout verified in ${packageLayouts.length} listed packages and ${directoryLayouts.length} listed directories; file names are used once in each of ${nameScopes.length} packages`,
  );
}
