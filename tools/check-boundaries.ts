import { statSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import * as v from "valibot";
import { codeOnly } from "./check-test-timeouts";

const dependencyMapSchema = v.optional(v.record(v.string(), v.string()));
const workspacePackageSchema = v.object({
  name: v.string(),
  exports: v.optional(v.union([v.string(), v.record(v.string(), v.string())])),
  dependencies: dependencyMapSchema,
  devDependencies: dependencyMapSchema,
  peerDependencies: dependencyMapSchema,
  kraka: v.object({
    kind: v.picklist(["application", "library"]),
    runtime: v.array(v.string()),
    role: v.string(),
    executor: v.optional(v.string()),
  }),
});
const clientRuntimeConfigSchema = v.object({
  compilerOptions: v.object({
    lib: v.optional(v.array(v.string())),
    types: v.optional(v.array(v.string())),
  }),
});

export type WorkspacePackage = v.InferOutput<typeof workspacePackageSchema>;
export type ClientRuntimeCompilerOptions = v.InferOutput<
  typeof clientRuntimeConfigSchema
>["compilerOptions"];

const uiFrameworkNames = new Set([
  "@angular/core",
  "@chakra-ui/react",
  "@emotion/react",
  "@mui/material",
  "@radix-ui/react",
  "@types/react",
  "@types/react-dom",
  "lit",
  "preact",
  "react",
  "react-dom",
  "solid-js",
  "svelte",
  "vue",
]);

function allDependencies(manifest: WorkspacePackage): string[] {
  return [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ];
}

function workspaceDependencies(manifest: WorkspacePackage): string[] {
  return allDependencies(manifest).filter((name) => name.startsWith("@kraka/"));
}

export function findBoundaryViolations(
  packages: readonly WorkspacePackage[],
  compilerOptions: ClientRuntimeCompilerOptions,
  sourceImports: Readonly<Record<string, readonly string[]>> = {},
  translatorRuntimeImports: readonly string[] = [],
  packageConfigs: Readonly<Record<string, ClientRuntimeCompilerOptions>> = {},
): string[] {
  const violations: string[] = [];
  const packageNames = new Set(packages.map((manifest) => manifest.name));
  const protocolPackage = packages.find((manifest) => manifest.kraka.role === "protocol");
  const clientRuntime = packages.find((manifest) => manifest.kraka.role === "client-runtime");
  const environment = packages.find((manifest) => manifest.kraka.role === "environment");

  for (const manifest of packages) {
    const browser = manifest.name === "@kraka/browser-host";
    const config = packageConfigs[manifest.name];
    if (
      browser &&
      (manifest.kraka.role !== "interface" ||
        manifest.kraka.kind !== "library" ||
        manifest.kraka.runtime.join() !== "browser" ||
        !config?.lib?.includes("DOM") ||
        config.types?.length)
    ) {
      violations.push("The browser host must be a browser-only interface library with DOM types.");
    }
    if (!browser && config?.lib?.some((lib) => lib.toLowerCase().includes("dom")))
      violations.push(`${manifest.name} must compile without DOM libraries.`);
    if (
      !browser &&
      (workspaceDependencies(manifest).includes("@kraka/browser-host") ||
        sourceImports[manifest.name]?.includes("@kraka/browser-host"))
    ) {
      violations.push(`${manifest.name} must not import browser host types.`);
    }
    if (manifest.kraka.runtime.length === 0) {
      violations.push(`${manifest.name} must declare a runtime.`);
    }
    for (const dependency of workspaceDependencies(manifest)) {
      if (!packageNames.has(dependency)) {
        violations.push(`${manifest.name} depends on unknown workspace package ${dependency}.`);
      }
    }
    if (manifest.kraka.role === "interface" || manifest.kraka.role === "cli-client") {
      const allowed = new Set(["@kraka/client-runtime", "@kraka/protocol"]);
      const forbidden = workspaceDependencies(manifest).filter((name) => !allowed.has(name));
      if (forbidden.length > 0) {
        violations.push(
          `${manifest.name} may depend only on @kraka/protocol and @kraka/client-runtime. Found ${forbidden.join(", ")}.`,
        );
      }
      const forbiddenImports = (sourceImports[manifest.name] ?? []).filter(
        (name) => name !== manifest.name && packageNames.has(name) && !allowed.has(name),
      );
      if (forbiddenImports.length > 0) {
        violations.push(
          `${manifest.name} source may import only @kraka/protocol and @kraka/client-runtime. Found ${forbiddenImports.join(", ")}.`,
        );
      }
    }

    if (manifest.kraka.role === "executor-adapter") {
      const adapterDependencies = workspaceDependencies(manifest).filter((name) =>
        name.startsWith("@kraka/adapter-"),
      );
      const allowed = new Set(
        manifest.kraka.executor === "Antigravity" ? ["@kraka/adapter-acp"] : [],
      );
      const forbiddenDependencies = adapterDependencies.filter((name) => !allowed.has(name));
      if (forbiddenDependencies.length > 0) {
        violations.push(
          `${manifest.name} must not depend on peer adapter packages. Found ${forbiddenDependencies.join(", ")}.`,
        );
      }

      const forbiddenImports = (sourceImports[manifest.name] ?? [])
        .filter((name) => name.startsWith("@kraka/adapter-") && name !== manifest.name)
        .filter((name) => !allowed.has(name));
      if (forbiddenImports.length > 0) {
        violations.push(
          `${manifest.name} source must not import peer adapter packages. Found ${forbiddenImports.join(", ")}.`,
        );
      }

      if (translatorRuntimeImports.includes(manifest.name)) {
        violations.push(`${manifest.name}/src/translate.ts may import types only.`);
      }
    }
  }

  if (protocolPackage && workspaceDependencies(protocolPackage).length > 0) {
    violations.push("@kraka/protocol must not depend on another workspace package.");
  }

  if (clientRuntime) {
    const forbiddenWorkspaceDependencies = workspaceDependencies(clientRuntime).filter(
      (name) => name !== "@kraka/protocol",
    );
    if (forbiddenWorkspaceDependencies.length > 0) {
      violations.push(
        `@kraka/client-runtime may depend only on @kraka/protocol. Found ${forbiddenWorkspaceDependencies.join(", ")}.`,
      );
    }

    const forbiddenFrameworks = allDependencies(clientRuntime).filter((name) =>
      uiFrameworkNames.has(name),
    );
    if (forbiddenFrameworks.length > 0) {
      violations.push(
        `@kraka/client-runtime must not depend on interface frameworks. Found ${forbiddenFrameworks.join(", ")}.`,
      );
    }

    const libraries = compilerOptions.lib ?? [];
    if (libraries.some((library) => library.toLowerCase().includes("dom"))) {
      violations.push("@kraka/client-runtime must compile without DOM libraries.");
    }
    if ((compilerOptions.types ?? []).length > 0) {
      violations.push("@kraka/client-runtime must compile without ambient type packages.");
    }
  }

  if (
    environment &&
    workspaceDependencies(environment).some((name) => name.startsWith("@kraka/adapter-"))
  ) {
    violations.push("@kraka/environment must not depend on executor-adapter packages.");
  }

  return violations;
}

// Packages import each other by package name only. A relative import may not leave the package
// it is written in, and tools/ counts as one package. Directories outside every package
// (fixtures/, docs/) hold shared data that has no package name, so they stay reachable.

export type CrossPackageException = {
  /** Where the import is written: "tools", one "packages/<name>", or "packages" for any of them. */
  from: string;
  /** The imported file, from the repository root. */
  target: string;
  /** What removes the exception. */
  removal: string;
};

const sharedFixtures =
  "Step 4 removes it: shared test support moves to tools/fixtures/shared and gets an import path of its own.";
const crossPackageTest =
  "Step 4 removes it: this test spans two packages and moves to tools/integration.";
const daemonInternals =
  "Removed when the daemon's test entry is decided: tools/ takes more than twenty internal names from it.";

// The list may only shrink. An entry that no import uses any more fails the check.
export const crossPackageExceptions: readonly CrossPackageException[] = [
  { from: "packages", target: "tools/fixtures/browser-cert.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/browser-selection.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/browser.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/claude-adapter-site.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/claude-decision.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/claude-peer-control.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/claude-workflow-peer.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/codex-adapter-site.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/flow-session.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/forge-issue-peer.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/forge-pull-peer.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/forge-review-peer.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/forge.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/isolated-start.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/opencode-adapter-site.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/pi-rpc.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/quota-clock.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/replay-process.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/route-network.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/settled.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/transition-host.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/transition-store.ts", removal: sharedFixtures },
  { from: "packages", target: "tools/fixtures/upload-pack-relay.ts", removal: sharedFixtures },
  {
    from: "packages/client-runtime",
    target: "packages/cli-client/src/routes.ts",
    removal: crossPackageTest,
  },
  { from: "tools", target: "packages/daemon/build.ts", removal: daemonInternals },
  { from: "tools", target: "packages/daemon/package.json", removal: daemonInternals },
  { from: "tools", target: "packages/daemon/src/connection/access.ts", removal: daemonInternals },
  {
    from: "tools",
    target: "packages/daemon/src/terminal/account-shell.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/connection/browser-listener.ts",
    removal: daemonInternals,
  },
  { from: "tools", target: "packages/daemon/src/commands/registry.ts", removal: daemonInternals },
  {
    from: "tools",
    target: "packages/daemon/src/executor-families/registry.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/executor/executor-tool-host.ts",
    removal: daemonInternals,
  },
  { from: "tools", target: "packages/daemon/src/host/writer-host.ts", removal: daemonInternals },
  {
    from: "tools",
    target: "packages/daemon/src/connection/flow-socket.ts",
    removal: daemonInternals,
  },
  { from: "tools", target: "packages/daemon/src/host/host-editor.ts", removal: daemonInternals },
  { from: "tools", target: "packages/daemon/src/connection/identity.ts", removal: daemonInternals },
  { from: "tools", target: "packages/daemon/src/index.ts", removal: daemonInternals },
  {
    from: "tools",
    target: "packages/daemon/src/executor/instance-login.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/preview/preview-host-observer.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/preview/preview-host.ts",
    removal: daemonInternals,
  },
  { from: "tools", target: "packages/daemon/src/service/host.ts", removal: daemonInternals },
  { from: "tools", target: "packages/daemon/src/service/native.ts", removal: daemonInternals },
  {
    from: "tools",
    target: "packages/daemon/src/service/windows-dispatch.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/connection/subscription-writer.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/terminal/terminal-input.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/terminal/terminal-supervisor.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/terminal/terminal-viewer.ts",
    removal: daemonInternals,
  },
  {
    from: "tools",
    target: "packages/daemon/src/connection/thread-connection.ts",
    removal: daemonInternals,
  },
  { from: "tools", target: "packages/daemon/src/work/thread-work.ts", removal: daemonInternals },
];

/** The package a path belongs to: "packages/<name>", "tools", or null for shared data. */
export function owningPackage(path: string): string | null {
  const parts = path.split("/");
  if (parts[0] === "packages" && parts.length > 2) return `packages/${parts[1]}`;
  if (parts[0] === "tools" && parts.length > 1) return "tools";
  return null;
}

// Specifiers are read where real code imports them, so one inside a string or a comment does
// not count. Covers import, export … from, import() and typeof import("…").
const importing = /(?:\bfrom\s*|\bimport\s*\(?\s*)(["'])( +)\1/g;

export function importSpecifiers(source: string): { specifier: string; line: number }[] {
  return Array.from(codeOnly(source).matchAll(importing), (match) => {
    const end = (match.index ?? 0) + match[0].length - 1;
    const start = end - (match[2]?.length ?? 0);
    return { specifier: source.slice(start, end), line: source.slice(0, start).split("\n").length };
  });
}

function declaredSubpaths(manifest: WorkspacePackage): Set<string> {
  if (manifest.exports === undefined || typeof manifest.exports === "string") return new Set(["."]);
  return new Set(Object.keys(manifest.exports));
}

/**
 * Checks every import of every given file. `sources` maps a path from the repository root to the
 * file's text, and `exists` says whether such a path is a file.
 */
export function findCrossPackageImports(
  sources: Readonly<Record<string, string>>,
  packages: readonly WorkspacePackage[],
  exists: (path: string) => boolean,
  exceptions: readonly CrossPackageException[] = crossPackageExceptions,
): { violations: string[]; unused: CrossPackageException[] } {
  const violations: string[] = [];
  const used = new Set<CrossPackageException>();
  const manifests = new Map(packages.map((manifest) => [manifest.name, manifest]));
  for (const [file, source] of Object.entries(sources)) {
    const owner = owningPackage(file);
    for (const { specifier, line } of importSpecifiers(source)) {
      if (specifier.startsWith("@")) {
        const [scope, name, ...rest] = specifier.split("/");
        const manifest = manifests.get(`${scope}/${name}`);
        const subpath = rest.length > 0 ? `./${rest.join("/")}` : ".";
        if (manifest && !declaredSubpaths(manifest).has(subpath))
          violations.push(
            `${file}:${line} imports ${specifier}, but ${manifest.name} declares no "${subpath}" export.`,
          );
        continue;
      }
      if (!/^\.{1,2}(?:\/|$)/.test(specifier)) continue;
      const base = posix.normalize(posix.join(posix.dirname(file), specifier));
      const target =
        [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((path) => exists(path)) ??
        base;
      const targetOwner = owningPackage(target);
      if (targetOwner === null || targetOwner === owner) continue;
      const exception = exceptions.find(
        (entry) =>
          entry.target === target &&
          (entry.from === owner || (entry.from === "packages" && owner?.startsWith("packages/"))),
      );
      if (exception) {
        used.add(exception);
        continue;
      }
      violations.push(
        targetOwner === "tools"
          ? `${file}:${line} imports ${specifier} by relative path. ${target} belongs to tools/, which a package may not reach into.`
          : `${file}:${line} imports ${specifier} by relative path. ${target} belongs to ${targetOwner}; import it by package name, through an entry its package.json declares.`,
      );
    }
  }
  return { violations, unused: exceptions.filter((entry) => !used.has(entry)) };
}

/** Reads every TypeScript file of every package and of tools/ and checks its imports. */
export async function scanCrossPackageImports(
  rootDirectory: string,
  packages: readonly WorkspacePackage[],
): Promise<{ violations: string[]; unused: CrossPackageException[] }> {
  const sources: Record<string, string> = {};
  const fromRoot = (path: string) => relative(rootDirectory, path).split(sep).join("/");
  for (const directory of ["packages", "tools"])
    for (const path of await sourceFiles(join(rootDirectory, directory)))
      sources[fromRoot(path)] = await readFile(path, "utf8");
  const known = new Map<string, boolean>();
  const exists = (path: string) => {
    let found = known.get(path);
    if (found === undefined) {
      found =
        path in sources ||
        (statSync(join(rootDirectory, path), { throwIfNoEntry: false })?.isFile() ?? false);
      known.set(path, found);
    }
    return found;
  };
  return findCrossPackageImports(sources, packages, exists);
}

function parseJson<TSchema extends v.GenericSchema>(
  schema: TSchema,
  source: string,
  path: string,
): v.InferOutput<TSchema> {
  const raw: unknown = JSON.parse(source);
  const parsed = v.safeParse(schema, raw);
  if (!parsed.success) {
    const messages = parsed.issues.map((issue) => issue.message).join(" ");
    throw new Error(`Invalid workspace configuration at ${path}. ${messages}`);
  }
  return parsed.output;
}

async function loadWorkspacePackage(path: string): Promise<WorkspacePackage> {
  const source = await readFile(path, "utf8");
  return parseJson(workspacePackageSchema, source, path);
}

async function sourceFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") files.push(...(await sourceFiles(path)));
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
      files.push(path);
    }
  }
  return files;
}

async function packageSourceImports(
  packageName: string,
  packageDirectory: string,
  workspaceDirectories: ReadonlyMap<string, string>,
): Promise<string[]> {
  const imports = new Set<string>();
  const paths = await sourceFiles(join(packageDirectory, "src"));
  const expression = /\b(?:from\s*|(?:import|require)\s*\(\s*|import\s*)["']([^"']+)["']/g;

  for (const path of paths) {
    const source = await readFile(path, "utf8");
    for (const match of source.matchAll(expression)) {
      const specifier = match[1];
      if (!specifier) continue;
      if (specifier.startsWith("@kraka/")) {
        const importedPackage = [...workspaceDirectories.keys()].find(
          (name) => specifier === name || specifier.startsWith(`${name}/`),
        );
        if (importedPackage) imports.add(importedPackage);
        continue;
      }
      if (!specifier.startsWith(".")) continue;
      const importedPath = resolve(dirname(path), specifier);
      for (const [name, directory] of workspaceDirectories) {
        const relativePath = relative(directory, importedPath);
        if (
          !isAbsolute(relativePath) &&
          relativePath !== ".." &&
          !relativePath.startsWith(`..${sep}`)
        ) {
          imports.add(name);
        }
      }
    }
  }

  imports.delete(packageName);
  return [...imports];
}

export function hasRuntimeTranslatorImport(source: string): boolean {
  const moduleDeclarations = source.match(/^\s*(?:import|export)\b[^\n]*/gm) ?? [];
  return (
    moduleDeclarations.some((statement) =>
      /^\s*import\b/.test(statement)
        ? !/^\s*import\s+type\b/.test(statement)
        : /\bfrom\s*["']/.test(statement) && !/^\s*export\s+type\b/.test(statement),
    ) ||
    /\b(?:await\s+)?import\s*\(/.test(source) ||
    /\brequire\s*\(/m.test(source)
  );
}

async function readTranslatorSource(packageDirectory: string): Promise<string> {
  try {
    return await readFile(join(packageDirectory, "src/translate.ts"), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    throw error;
  }
}

export async function loadWorkspacePackages(
  rootDirectory: string,
): Promise<{ directory: string; manifest: WorkspacePackage }[]> {
  const packagesDirectory = join(rootDirectory, "packages");
  const packageDirectories = await readdir(packagesDirectory, { withFileTypes: true });
  return Promise.all(
    packageDirectories
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => {
        const directory = join(packagesDirectory, entry.name);
        const manifest = await loadWorkspacePackage(join(directory, "package.json"));
        return { directory, manifest };
      }),
  );
}

async function main(): Promise<void> {
  const rootDirectory = resolve(process.argv[2] ?? resolve(import.meta.dir, ".."));
  const loadedPackages = await loadWorkspacePackages(rootDirectory);
  const packages = loadedPackages.map(({ manifest }) => manifest);
  const workspaceDirectories = new Map(
    loadedPackages.map(({ directory, manifest }) => [manifest.name, directory]),
  );
  const sourceImports: Record<string, readonly string[]> = {};
  const translatorRuntimeImports: string[] = [];
  const rootConfigPath = join(rootDirectory, "tsconfig.json");
  const sharedConfig = parseJson(
    clientRuntimeConfigSchema,
    await readFile(rootConfigPath, "utf8"),
    rootConfigPath,
  ).compilerOptions;
  const packageConfigs: Record<string, ClientRuntimeCompilerOptions> = {};
  for (const { directory, manifest } of loadedPackages) {
    sourceImports[manifest.name] = await packageSourceImports(
      manifest.name,
      directory,
      workspaceDirectories,
    );
    packageConfigs[manifest.name] = sharedConfig;
    const configPath = join(directory, "tsconfig.json");
    try {
      packageConfigs[manifest.name] = {
        ...sharedConfig,
        ...parseJson(clientRuntimeConfigSchema, await readFile(configPath, "utf8"), configPath)
          .compilerOptions,
      };
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    if (manifest.kraka.role === "executor-adapter") {
      const translatorSource = await readTranslatorSource(directory);
      if (hasRuntimeTranslatorImport(translatorSource))
        translatorRuntimeImports.push(manifest.name);
    }
  }
  const configPath = join(rootDirectory, "packages/client-runtime/tsconfig.json");
  const configSource = await readFile(configPath, "utf8");
  const config = parseJson(clientRuntimeConfigSchema, configSource, configPath);
  const violations = findBoundaryViolations(
    packages,
    config.compilerOptions,
    sourceImports,
    translatorRuntimeImports,
    packageConfigs,
  );

  const crossPackage = await scanCrossPackageImports(rootDirectory, packages);
  violations.push(...crossPackage.violations);
  for (const entry of crossPackage.unused)
    violations.push(
      `No import from ${entry.from} uses ${entry.target} any more. Delete its entry from crossPackageExceptions.`,
    );

  if (violations.length > 0) {
    for (const violation of violations) {
      console.error(violation);
    }
    process.exitCode = 1;
    return;
  }

  console.log("Workspace package boundaries are valid.");
}

if (import.meta.main) {
  await main();
}
