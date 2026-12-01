import { readdir, readFile } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import { importSpecifiers } from "./check-boundaries";
import { codeOnly } from "./check-test-timeouts";
import { repositoryRoot } from "../fixtures/shared/repository";

// How a package lays out its src/ directory. A package that is not listed here is not checked.
// Each reorganization step adds the entry of the package it has arranged.

export type PackageLayout = {
  /** The directory name under packages/. */
  package: string;
  /** Every file that may sit directly in src/. */
  rootFiles: readonly string[];
  /** Every domain directory under src/. */
  domains: readonly string[];
  /** "perDomain": each domain directory has an index.ts that lists its public names. */
  barrels: "perDomain" | "none";
  /**
   * How the root entry src/index.ts is written, when it is not what `barrels` implies.
   * By default a "perDomain" package has only `export * from "./<domain>"` there, and a "none"
   * package only named exports (`export { a } from "./x"`, `export type { T } from "./x"`).
   * - "modules": the top level of src/ is one file per domain, and each such file is already
   *   that domain's public list. The entry may `export *` from a root file or a listed domain,
   *   and may name exports where a file holds more than it wants public.
   * - "program": the entry is a main program, not a list of exports, and is not judged.
   */
  entry?: "modules" | "program";
};

// A package with no domain directories is flat: rootFiles lists every file it has in src/. That
// is on purpose. Adding a file to such a package means adding it to its list here, and a list
// that has grown to twenty or so files is the moment to ask whether the package should be split
// into domain directories. A flat package has no domain index files either, so its src/index.ts
// names every public symbol itself instead of using `export *`.
//
// Only src/ is laid out by these lists. Directories beside it (hosts/, test/, testing/) may hold
// any files, and their files are still held to the import rule below: no file of a package
// imports one of the package's own index files.
export const packageLayouts: readonly PackageLayout[] = [
  {
    package: "adapter-acp",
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
    package: "adapter-antigravity",
    // Antigravity runs on the shared ACP transport, so this package is four small files.
    rootFiles: ["adapter.ts", "index.ts", "native.ts", "translate.ts"],
    domains: [],
    barrels: "none",
  },
  {
    package: "adapter-claude-code",
    rootFiles: [
      "adapter.ts",
      "approvals.ts",
      "child-timing.ts",
      "claude-full-rows.test.ts",
      "claude-sdk-turn.test.ts",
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
      "tools-bridge.ts",
      "translate.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "adapter-codex",
    rootFiles: [
      "account-usage.ts",
      "adapter.ts",
      "call-results.ts",
      "codex-full-rows.test.ts",
      "codex-login-adapter.test.ts",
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
    package: "adapter-opencode",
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
    package: "adapter-pi",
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
    package: "adapter-replay",
    rootFiles: [
      "adapter.ts",
      "fixture-credentials.ts",
      "index.ts",
      "jsonl.d.ts",
      "native.ts",
      "recording.test.ts",
      "recording.ts",
      "replay.test.ts",
      "translate.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "browser-host",
    // The tests are in test/, beside src/: this package is type-checked without Bun's types, and a
    // test file in src/ would need them.
    rootFiles: [
      "control-socket.ts",
      "index.ts",
      "page.ts",
      "platform.ts",
      "saved-route.ts",
      "session.ts",
      "storage.ts",
      "terminal.ts",
      "thread-list.ts",
      "thread.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "cli-client",
    rootFiles: [
      "command-client.ts",
      "desktop-open.ts",
      "git-client.ts",
      "identity.ts",
      "index.ts",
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
    package: "client-runtime",
    // The largest flat package. hosts/ beside src/ holds one module per subpath entry, each for
    // one kind of host. The tests are in test/ for the reason given at browser-host.
    rootFiles: [
      "attention.ts",
      "capture-range.ts",
      "git-observations.ts",
      "index.ts",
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
    package: "daemon",
    // The entry of the kraka executable. What belongs to this machine and this process (the
    // foreground process, the upgrade at boot, the writer start) is in host/.
    rootFiles: ["index.ts"],
    domains: ["host", "connection", "executor", "work", "preview", "terminal"],
    // The root entry exports nothing, so its domains have no index files.
    barrels: "none",
    // src/index.ts is the command line of the kraka executable.
    entry: "program",
  },
  {
    package: "desktop",
    // preload.js, thread.html and thread.js are the window's side of the application. build.ts
    // bundles the first and copies the other two. There is no src/index.ts: the package is the
    // Electron main program (main.ts), and what tests need of it leaves through ./testing.
    rootFiles: [
      "bridge.test.ts",
      "bridge.ts",
      "instance.ts",
      "main.ts",
      "open-receiver.test.ts",
      "open-receiver.ts",
      "preload.js",
      "profile.ts",
      "route-switch.ts",
      "saved-routes.ts",
      "ssh-forward.test.ts",
      "ssh-forward.ts",
      "ssh-process.ts",
      "ssh-profiles.ts",
      "thread.html",
      "thread.js",
      "work-host.ts",
      "work-target.test.ts",
      "work-target.ts",
    ],
    domains: [],
    barrels: "none",
  },
  {
    package: "environment",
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
    package: "protocol",
    // One schema file per domain, the files the whole package shares, and their tests.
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
      "device-pairing.ts",
      "device-registration.ts",
      "executor-capabilities.ts",
      "executor-instance.ts",
      "executor-tools.ts",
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
    // One schema file per domain at the top level: the entry re-exports each whole, and names
    // the exports of instance-login, which holds three names that stay private.
    entry: "modules",
  },
];

/**
 * Directories that wire the domains together. They are allowed in any listed package. A file
 * here is named after what it registers, so the file-name rule below leaves these out.
 */
export const registryDirectories: readonly string[] = [
  "signed-requests",
  "writer-features",
  "store-features",
  "commands",
  "executor-families",
  "service",
];

const indexFile = /(?:^|\/)index\.tsx?$/;

// An export of names from another file: `export * from`, `export * as n from`,
// `export { a, b } from`, each optionally `export type`. Matched on code with string contents
// blanked, so the specifier is read back from the source by position.
const exportFrom =
  /\bexport\s+(?:type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*(["'])( *)\2\s*;?/g;

/**
 * Reads an entry file as a list of exports. `other` is the line of the first thing in the
 * file that is not an export from another file (an import, a declaration, a statement), or
 * null when there is none.
 */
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

/**
 * Checks one package. `files` maps each file of the package, as a path from the package
 * directory, to its text. `name` is the package name its own files could import it by.
 */
export function findLayoutViolations(
  layout: PackageLayout,
  name: string,
  files: Readonly<Record<string, string>>,
): string[] {
  const violations: string[] = [];
  const at = `packages/${layout.package}`;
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

  // An entry file is a list of exports and nothing else, so that what a package makes public is
  // read off one file per level. Where names are listed, `export *` would hide them again.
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

  // Inside a package, code imports the module file. Index files are for other packages, and
  // going through one from inside is how import cycles start. The package root index is the one
  // file that imports the domain indexes. A file under testing/ may load the root index: a
  // stand-in main program wraps the real one, and it is not a module the package imports back.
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

/** Checks every listed package of the repository at `rootDirectory`. */
export async function checkLayouts(
  rootDirectory: string,
  layouts: readonly PackageLayout[] = packageLayouts,
): Promise<string[]> {
  const violations: string[] = [];
  for (const layout of layouts) {
    const directory = join(rootDirectory, "packages", layout.package);
    let name: unknown;
    try {
      name = JSON.parse(await readFile(join(directory, "package.json"), "utf8")).name;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    if (typeof name !== "string") {
      violations.push(
        `packages/${layout.package} is listed in packageLayouts but is not a package.`,
      );
      continue;
    }
    violations.push(...findLayoutViolations(layout, name, await packageFiles(directory)));
  }
  return violations;
}

// tools/ is not a package and has no src/. Its rule is about what may sit where: nothing but
// directories at its root, a fixed set of them, and under fixtures/ only the registered domains.
// A new kind of tool or a new fixture domain is added here on purpose, not by dropping a file.

export type DirectoryLayout = {
  /** The directory, from the repository root. */
  directory: string;
  /** Every file that may sit directly in it, or "any". */
  files: readonly string[] | "any";
  /** Every directory that may sit directly in it. */
  directories: readonly string[];
};

export const directoryLayouts: readonly DirectoryLayout[] = [
  {
    directory: "tools",
    files: [],
    directories: ["checks", "fixtures", "integration", "live", "perf", "protocol", "release"],
  },
  {
    // shared/: what package tests may import. common/: harness with no domain of its own. The
    // rest are named after what their fixtures stand in for.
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
      "worktree",
      "writer",
    ],
  },
  // The suites run-live discovers, and dedicated/ for those with a CI step of their own.
  { directory: "tools/live", files: "any", directories: ["dedicated"] },
];

/** `entries` are the names directly in the layout's directory, with whether each is a directory. */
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
        // Files the operating system leaves behind are not part of the layout.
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

// File names. Inside one package a file name is used once, so that the name alone, in an editor
// tab, a search result or a stack trace, says which file is meant, and a new file that would
// shadow an old one gets a name with its domain in front instead.
//
// The rule, in full:
//   - In one package, outside its registry directories, no two files have the same name.
//   - A file of a registry directory is named after what it registers, so it may have the name
//     of a domain file (store-features/forge.ts registers what forge/forge.ts does), and two
//     registry directories may each have a file of one name (signed-requests/forge.ts and
//     writer-features/forge.ts are the request side and the writer side of the same thing).
//   - Different packages may use the same name: every adapter has its adapter.ts.
//   - A name is the whole file name, so x.ts and x.test.ts are two names. index.ts is not
//     counted: it is the same file in every directory on purpose.
//   - Only code is held to it (.ts, .tsx, .js and the like), wherever in the package it is:
//     src/, testing/, test/ and hosts/ are one package.

export type NameScope = {
  /** The directory the rule holds in, from the repository root: "packages/daemon", "tools". */
  directory: string;
  /** The registry directories in it, as paths from it. */
  registries: readonly string[];
};

export const nameScopes: readonly NameScope[] = [
  ...packageLayouts.map((layout) => ({
    directory: `packages/${layout.package}`,
    registries: registryDirectories.map((name) => `src/${name}`),
  })),
  // tools/ is held to the rule as one package. It registers nothing: the scenarios under
  // fixtures/writer/writer-scenarios/ carry names of their own.
  { directory: "tools", registries: [] },
];

const codeFile = /\.[cm]?[jt]sx?$/;

/** `paths` are the files of the scope, each as a path from the scope's directory. */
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
