import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  crossPackageExceptions,
  findBoundaryViolations,
  findCrossPackageImports,
  findPlacementViolations,
  hasRuntimeTranslatorImport,
  loadWorkspacePackages,
  scanCrossPackageImports,
  type ClientRuntimeCompilerOptions,
  type CrossPackageException,
  type WorkspacePackage,
} from "./check-boundaries";
import { repositoryRoot } from "../fixtures/shared/repository";

const validPackages: WorkspacePackage[] = [
  {
    name: "@kraka/protocol",
    kraka: {
      kind: "library",
      runtime: ["browser", "electron-main", "bun"],
      role: "protocol",
    },
  },
  {
    name: "@kraka/client-runtime",
    dependencies: {
      "@kraka/protocol": "workspace:*",
    },
    kraka: {
      kind: "library",
      runtime: ["browser", "electron-main", "bun"],
      role: "client-runtime",
    },
  },
  {
    name: "@kraka/environment",
    dependencies: {
      "@kraka/protocol": "workspace:*",
    },
    kraka: {
      kind: "library",
      runtime: ["bun"],
      role: "environment",
    },
  },
];

const adapterPackages: WorkspacePackage[] = [
  {
    name: "@kraka/adapter-acp",
    dependencies: {
      "@kraka/environment": "workspace:*",
      "@kraka/protocol": "workspace:*",
    },
    kraka: {
      kind: "library",
      runtime: ["bun"],
      role: "executor-adapter",
      executor: "Agent Client Protocol",
    },
  },
  {
    name: "@kraka/adapter-codex",
    dependencies: {
      "@kraka/environment": "workspace:*",
      "@kraka/protocol": "workspace:*",
    },
    kraka: { kind: "library", runtime: ["bun"], role: "executor-adapter", executor: "Codex" },
  },
  {
    name: "@kraka/adapter-antigravity",
    dependencies: {
      "@kraka/adapter-acp": "workspace:*",
      "@kraka/environment": "workspace:*",
      "@kraka/protocol": "workspace:*",
    },
    kraka: { kind: "library", runtime: ["bun"], role: "executor-adapter", executor: "Antigravity" },
  },
];

const clientRuntimeOptions: ClientRuntimeCompilerOptions = {
  lib: ["ES2022"],
  types: [],
};

describe("workspace package boundaries", () => {
  test("accepts the protocol and client-runtime dependency direction", () => {
    expect(findBoundaryViolations(validPackages, clientRuntimeOptions)).toEqual([]);
  });

  test("rejects an interface package that depends on an environment package", () => {
    const packages: WorkspacePackage[] = [
      ...validPackages,
      {
        name: "@kraka/web-interface",
        dependencies: {
          "@kraka/environment": "workspace:*",
          "@kraka/protocol": "workspace:*",
        },
        kraka: {
          kind: "application",
          runtime: ["browser"],
          role: "interface",
        },
      },
    ];

    expect(findBoundaryViolations(packages, clientRuntimeOptions)).toContain(
      "@kraka/web-interface may depend only on @kraka/protocol, @kraka/client-runtime and @kraka/interface-core. Found @kraka/environment.",
    );
  });

  test("rejects a command-line client that depends on the environment package", () => {
    const packages: WorkspacePackage[] = [
      ...validPackages,
      {
        name: "@kraka/cli-client",
        dependencies: {
          "@kraka/environment": "workspace:*",
          "@kraka/client-runtime": "workspace:*",
          "@kraka/protocol": "workspace:*",
        },
        kraka: {
          kind: "library",
          runtime: ["bun"],
          role: "cli-client",
        },
      },
    ];

    expect(findBoundaryViolations(packages, clientRuntimeOptions)).toContain(
      "@kraka/cli-client may depend only on @kraka/protocol and @kraka/client-runtime. Found @kraka/environment.",
    );
  });

  test("rejects a command-line source import of the environment package", () => {
    const packages: WorkspacePackage[] = [
      ...validPackages,
      {
        name: "@kraka/cli-client",
        dependencies: {
          "@kraka/client-runtime": "workspace:*",
          "@kraka/protocol": "workspace:*",
        },
        kraka: {
          kind: "library",
          runtime: ["bun"],
          role: "cli-client",
        },
      },
    ];

    expect(
      findBoundaryViolations(packages, clientRuntimeOptions, {
        "@kraka/cli-client": ["@kraka/environment"],
      }),
    ).toContain(
      "@kraka/cli-client source may import only @kraka/protocol and @kraka/client-runtime. Found @kraka/environment.",
    );
  });

  test("rejects DOM libraries in the client-runtime TypeScript project", () => {
    expect(
      findBoundaryViolations(validPackages, {
        ...clientRuntimeOptions,
        lib: ["ES2022", "DOM"],
      }),
    ).toContain("@kraka/client-runtime must compile without DOM libraries.");
  });

  test("allows Antigravity to share ACP transport and keeps other adapter packages independent", () => {
    expect(
      findBoundaryViolations([...validPackages, ...adapterPackages], clientRuntimeOptions, {
        "@kraka/adapter-antigravity": ["@kraka/adapter-acp"],
      }),
    ).toEqual([]);
  });

  test("rejects a peer adapter package dependency", () => {
    const packages = adapterPackages.map((manifest) =>
      manifest.name === "@kraka/adapter-codex"
        ? {
            ...manifest,
            dependencies: {
              ...manifest.dependencies,
              "@kraka/adapter-opencode": "workspace:*",
            },
          }
        : manifest,
    );

    expect(findBoundaryViolations([...validPackages, ...packages], clientRuntimeOptions)).toContain(
      "@kraka/adapter-codex must not depend on peer adapter packages. Found @kraka/adapter-opencode.",
    );
  });

  test("rejects a peer adapter package source import", () => {
    expect(
      findBoundaryViolations([...validPackages, ...adapterPackages], clientRuntimeOptions, {
        "@kraka/adapter-codex": ["@kraka/adapter-opencode"],
      }),
    ).toContain(
      "@kraka/adapter-codex source must not import peer adapter packages. Found @kraka/adapter-opencode.",
    );
  });

  test("permits only the declared ACP shared package as a peer dependency", () => {
    const packages = adapterPackages.map((manifest) =>
      manifest.name === "@kraka/adapter-antigravity"
        ? {
            ...manifest,
            dependencies: {
              ...manifest.dependencies,
              "@kraka/adapter-codex": "workspace:*",
            },
          }
        : manifest,
    );

    expect(findBoundaryViolations([...validPackages, ...packages], clientRuntimeOptions)).toContain(
      "@kraka/adapter-antigravity must not depend on peer adapter packages. Found @kraka/adapter-codex.",
    );
  });

  test("rejects runtime imports in an adapter translator", () => {
    expect(
      findBoundaryViolations([...validPackages, ...adapterPackages], clientRuntimeOptions, {}, [
        "@kraka/adapter-codex",
      ]),
    ).toContain("@kraka/adapter-codex/src/translate.ts may import types only.");
  });

  test("recognizes type-only imports while rejecting runtime forms", () => {
    expect(hasRuntimeTranslatorImport('import type { Frame } from "./native";')).toBe(false);
    expect(hasRuntimeTranslatorImport('import { normalize } from "./runtime";')).toBe(true);
    expect(hasRuntimeTranslatorImport('const runtime = await import("./runtime");')).toBe(true);
    expect(hasRuntimeTranslatorImport('const runtime = require("./runtime");')).toBe(true);
    expect(hasRuntimeTranslatorImport('export { normalize } from "./runtime";')).toBe(true);
    expect(hasRuntimeTranslatorImport('export type { NativeFrame } from "./native";')).toBe(false);
  });
});

test("only browser-only interface packages compile with DOM, and shared packages cannot import the browser host", () => {
  const host: WorkspacePackage = {
    name: "@kraka/browser-host",
    kraka: { kind: "library", role: "interface", runtime: ["browser"] },
    dependencies: { "@kraka/protocol": "workspace:*", "@kraka/client-runtime": "workspace:*" },
  };
  const page: WorkspacePackage = {
    name: "@kraka/web",
    kraka: { kind: "application", role: "interface", runtime: ["browser"] },
  };
  const dom = { lib: ["ES2022", "DOM"], types: [] };
  const configs = { [host.name]: dom, [page.name]: dom };
  expect(
    findBoundaryViolations([...validPackages, host, page], clientRuntimeOptions, {}, [], configs),
  ).toEqual([]);
  expect(
    findBoundaryViolations(
      [...validPackages, host],
      clientRuntimeOptions,
      { "@kraka/protocol": [host.name] },
      [],
      configs,
    ),
  ).toContain("@kraka/protocol must not import browser host types.");
  expect(
    findBoundaryViolations(validPackages, clientRuntimeOptions, {}, [], {
      "@kraka/protocol": { lib: ["DOM"] },
    }),
  ).toContain("@kraka/protocol must compile without DOM libraries.");
  const shared: WorkspacePackage = {
    ...page,
    kraka: { ...page.kraka, runtime: ["browser", "electron-main"] },
  };
  expect(
    findBoundaryViolations([...validPackages, shared], clientRuntimeOptions, {}, [], configs),
  ).toEqual(["@kraka/web must compile without DOM libraries."]);
});

test("only the web interface may depend on and import the browser host", () => {
  const host: WorkspacePackage = {
    name: "@kraka/browser-host",
    kraka: { kind: "library", role: "interface", runtime: ["browser"] },
    dependencies: { "@kraka/protocol": "workspace:*", "@kraka/client-runtime": "workspace:*" },
  };
  const page: WorkspacePackage = {
    name: "@kraka/web",
    kraka: { kind: "application", role: "interface", runtime: ["browser"] },
    dependencies: { "@kraka/browser-host": "workspace:*", "@kraka/client-runtime": "workspace:*" },
  };
  const other: WorkspacePackage = {
    name: "@kraka/other-page",
    kraka: { kind: "application", role: "interface", runtime: ["browser"] },
    dependencies: { "@kraka/browser-host": "workspace:*" },
  };
  const dom = { lib: ["ES2022", "DOM"], types: [] };
  const configs = { [host.name]: dom, [page.name]: dom, [other.name]: dom };
  expect(
    findBoundaryViolations(
      [...validPackages, host, page],
      clientRuntimeOptions,
      { [page.name]: [host.name, "@kraka/client-runtime"] },
      [],
      configs,
    ),
  ).toEqual([]);
  expect(
    findBoundaryViolations(
      [...validPackages, host, page, other],
      clientRuntimeOptions,
      { [other.name]: [host.name] },
      [],
      configs,
    ),
  ).toEqual([
    "@kraka/other-page must not import browser host types.",
    "@kraka/other-page may depend only on @kraka/protocol, @kraka/client-runtime and @kraka/interface-core. Found @kraka/browser-host.",
    "@kraka/other-page source may import only @kraka/protocol, @kraka/client-runtime and @kraka/interface-core. Found @kraka/browser-host.",
  ]);
  expect(
    findBoundaryViolations(
      [...validPackages, { ...host, dependencies: { "@kraka/web": "workspace:*" } }, page],
      clientRuntimeOptions,
      { [host.name]: [page.name] },
      [],
      configs,
    ),
  ).toEqual([
    "@kraka/browser-host may depend only on @kraka/protocol, @kraka/client-runtime and @kraka/interface-core. Found @kraka/web.",
    "@kraka/browser-host source may import only @kraka/protocol, @kraka/client-runtime and @kraka/interface-core. Found @kraka/web.",
  ]);
});

test("the interface core stands alone: no workspace package and no interface framework", () => {
  const core = (dependencies: Record<string, string>): WorkspacePackage => ({
    name: "@kraka/interface-core",
    kraka: { kind: "library", role: "interface-core", runtime: ["browser", "electron-main"] },
    dependencies,
  });
  const page: WorkspacePackage = {
    name: "@kraka/web",
    kraka: { kind: "application", role: "interface", runtime: ["browser"] },
    dependencies: { "@kraka/interface-core": "workspace:*" },
  };
  expect(findBoundaryViolations([...validPackages, core({}), page], clientRuntimeOptions)).toEqual(
    [],
  );
  expect(
    findBoundaryViolations(
      [...validPackages, core({ "@kraka/protocol": "workspace:*", react: "19.3.1" })],
      clientRuntimeOptions,
    ),
  ).toEqual([
    "@kraka/interface-core must not depend on another workspace package. Found @kraka/protocol.",
    "@kraka/interface-core must not depend on interface frameworks. Found react.",
  ]);
});

test("applications live in apps/ and libraries in packages/, each under its own name", () => {
  const at = (path: string, kind: "application" | "library", name: string) => ({
    path,
    manifest: { name, kraka: { kind, runtime: ["bun"], role: "test" } } as WorkspacePackage,
  });
  const workspaces = ["apps/*", "packages/*"];
  expect(
    findPlacementViolations(
      [
        at("apps/daemon", "application", "@kraka/daemon"),
        at("packages/protocol", "library", "@kraka/protocol"),
      ],
      workspaces,
    ),
  ).toEqual([]);
  expect(
    findPlacementViolations(
      [
        at("packages/daemon", "application", "@kraka/daemon"),
        at("apps/protocol", "library", "@kraka/protocol"),
        at("packages/wire", "library", "@kraka/protocol"),
      ],
      ["packages/*"],
    ),
  ).toEqual([
    "The root package.json must list the workspaces apps/*, packages/*. Found packages/*.",
    "@kraka/daemon is an application and belongs in apps/daemon. Found packages/daemon.",
    "@kraka/protocol is a library and belongs in packages/protocol. Found apps/protocol.",
    "@kraka/protocol is a library and belongs in packages/protocol. Found packages/wire.",
  ]);
});

describe("relative imports across packages", () => {
  const packages: WorkspacePackage[] = [
    ...validPackages,
    {
      name: "@kraka/daemon",
      exports: { ".": "./src/index.ts", "./testing": "./src/testing.ts" },
      kraka: { kind: "application", runtime: ["bun"], role: "daemon" },
    },
  ];
  const files = new Set([
    "packages/environment/src/store.ts",
    "packages/environment/src/index.ts",
    "packages/daemon/src/connection/access.ts",
    "packages/daemon/src/host/writer-host.ts",
    "tools/fixtures/peer.ts",
    "fixtures/executors/codex/basic-turn.jsonl",
  ]);
  const check = (
    sources: Record<string, string>,
    exceptions: readonly CrossPackageException[] = [],
  ) => findCrossPackageImports(sources, packages, (path) => files.has(path), exceptions);

  test("a relative import that leaves its package is caught with its line", () => {
    expect(
      check({
        "tools/case.test.ts":
          'import { expect } from "bun:test";\nimport { open } from "../packages/environment/src/store";\n',
      }).violations,
    ).toEqual([
      "tools/case.test.ts:2 imports ../packages/environment/src/store by relative path. packages/environment/src/store.ts belongs to packages/environment; import it by package name, through an entry its package.json declares.",
    ]);
    expect(
      check({
        "packages/daemon/src/case.test.ts":
          'import { peer } from "../../../tools/fixtures/peer";\nimport { open } from "../../environment/src";\n',
      }).violations,
    ).toEqual([
      "packages/daemon/src/case.test.ts:1 imports ../../../tools/fixtures/peer by relative path. tools/fixtures/peer.ts belongs to tools/, and a package's test files may reach only tools/fixtures/shared/ there.",
      "packages/daemon/src/case.test.ts:2 imports ../../environment/src by relative path. packages/environment/src/index.ts belongs to packages/environment; import it by package name, through an entry its package.json declares.",
    ]);
  });

  test("every import form is read: export from, import() and typeof import()", () => {
    const { violations } = check({
      "tools/forms.ts": [
        'export { open } from "../packages/environment/src/store";',
        'const lazy = await import("../packages/environment/src/store");',
        'const typed: typeof import("../packages/daemon/src/connection/access") = lazy;',
        'import "../packages/daemon/src/host/writer-host";',
      ].join("\n"),
    });
    expect(violations.map((violation) => violation.split(" ")[0])).toEqual([
      "tools/forms.ts:1",
      "tools/forms.ts:2",
      "tools/forms.ts:3",
      "tools/forms.ts:4",
    ]);
  });

  test("an import by package name passes", () => {
    expect(
      check({
        "tools/case.test.ts":
          'import { open } from "@kraka/environment";\nimport { run } from "@kraka/daemon";\nimport * as v from "valibot";\n',
      }),
    ).toEqual({ violations: [], unused: [] });
  });

  test("a declared ./testing subpath passes, an undeclared deep path does not", () => {
    expect(
      check({ "tools/case.test.ts": 'import { startWriter } from "@kraka/daemon/testing";\n' })
        .violations,
    ).toEqual([]);
    expect(
      check({
        "tools/case.test.ts":
          'import { startWriter } from "@kraka/daemon/src/host/writer-host";\nimport { open } from "@kraka/environment/testing";\n',
      }).violations,
    ).toEqual([
      'tools/case.test.ts:1 imports @kraka/daemon/src/host/writer-host, but @kraka/daemon declares no "./src/host/writer-host" export.',
      'tools/case.test.ts:2 imports @kraka/environment/testing, but @kraka/environment declares no "./testing" export.',
    ]);
  });

  test("a package that declares no root entry cannot be imported by its bare name", () => {
    const desktop: WorkspacePackage = {
      name: "@kraka/desktop",
      exports: { "./testing": "./testing/index.ts" },
      kraka: { kind: "application", runtime: ["electron-main"], role: "desktop" },
    };
    expect(
      findCrossPackageImports(
        {
          "tools/case.test.ts":
            'import { bridge } from "@kraka/desktop/testing";\nimport { main } from "@kraka/desktop";\n',
        },
        [...packages, desktop],
        (path) => files.has(path),
        [],
      ).violations,
    ).toEqual([
      'tools/case.test.ts:2 imports @kraka/desktop, but @kraka/desktop declares no "." export.',
    ]);
  });

  test("imports inside one package and of shared data outside every package pass", () => {
    expect(
      check({
        "packages/daemon/src/commands/run.ts":
          'import { access } from "../access";\nimport { sibling } from "./sibling";\n',
        "tools/live/case.live.test.ts": 'import { peer } from "../fixtures/peer";\n',
        "packages/daemon/src/replay.test.ts":
          'import sample from "../../../fixtures/executors/codex/basic-turn.jsonl" with { type: "text" };\n',
      }).violations,
    ).toEqual([]);
  });

  test("a specifier inside a string or a comment is not an import", () => {
    expect(
      check({
        "tools/case.test.ts": [
          '// import { open } from "../packages/environment/src/store";',
          "const sample = 'import { open } from \"../packages/environment/src/store\"';",
        ].join("\n"),
      }).violations,
    ).toEqual([]);
  });

  test("a listed exception passes, and only for its own file and importer", () => {
    const exception: CrossPackageException = {
      from: "tools",
      target: "packages/daemon/src/connection/access.ts",
      removal: "Step 4 removes it.",
    };
    const sources = {
      "tools/fixtures/site.ts":
        'import { openAccessHost } from "../../packages/daemon/src/connection/access";\n',
    };
    expect(check(sources, [exception])).toEqual({ violations: [], unused: [] });
    expect(
      check(
        {
          ...sources,
          "tools/fixtures/writer.ts":
            'import { startWriter } from "../../packages/daemon/src/host/writer-host";\n',
        },
        [exception],
      ).violations.map((violation) => violation.split(" ")[0]),
    ).toEqual(["tools/fixtures/writer.ts:1"]);
    expect(
      check(
        {
          "packages/environment/src/case.test.ts":
            'import { openAccessHost } from "../../daemon/src/connection/access";\n',
        },
        [exception],
      ).violations,
    ).toHaveLength(1);
    expect(
      check(
        {
          "packages/daemon/src/case.test.ts":
            'import { peer } from "../../../tools/fixtures/peer";\n',
        },
        [{ from: "packages", target: "tools/fixtures/peer.ts", removal: "Step 4 removes it." }],
      ),
    ).toEqual({ violations: [], unused: [] });
  });

  describe("shared fixtures and the packages a test may import", () => {
    const manifests: WorkspacePackage[] = [
      {
        name: "@kraka/protocol",
        kraka: { kind: "library", runtime: ["neutral"], role: "protocol" },
      },
      {
        name: "@kraka/environment",
        exports: { ".": "./src/index.ts", "./testing": "./testing/index.ts" },
        dependencies: { "@kraka/protocol": "workspace:*" },
        kraka: { kind: "library", runtime: ["bun"], role: "environment" },
      },
      {
        name: "@kraka/adapter-pi",
        dependencies: { "@kraka/protocol": "workspace:*", "@kraka/environment": "workspace:*" },
        kraka: { kind: "library", runtime: ["bun"], role: "executor-adapter", executor: "Pi" },
      },
      {
        name: "@kraka/cli-client",
        dependencies: { "@kraka/protocol": "workspace:*" },
        kraka: { kind: "library", runtime: ["bun"], role: "cli-client" },
      },
    ];
    const present = new Set([
      "tools/fixtures/shared/journal.ts",
      "tools/fixtures/shared/settled.ts",
      "tools/fixtures/common/writer-fixture.ts",
      "packages/environment/testing/store.ts",
    ]);
    const scan = (sources: Record<string, string>) =>
      findCrossPackageImports(sources, manifests, (path) => present.has(path), []).violations.map(
        (violation) => violation.split(" ").slice(0, 3).join(" "),
      );

    test("a package's test files may import tools/fixtures/shared, its other files may not", () => {
      const line = 'import { settled } from "../../../tools/fixtures/shared/settled";\n';
      expect(
        scan({
          "packages/environment/src/case.test.ts": line,
          "packages/environment/test/case.ts": line,
          "packages/environment/testing/store.ts": line,
        }),
      ).toEqual([]);
      expect(scan({ "packages/environment/src/store.ts": line })).toEqual([
        "packages/environment/src/store.ts:1 imports ../../../tools/fixtures/shared/settled",
      ]);
    });

    test("a package's test files may not import a fixture outside shared/", () => {
      expect(
        scan({
          "packages/environment/src/case.test.ts":
            'import { accepted } from "../../../tools/fixtures/common/writer-fixture";\n',
        }),
      ).toEqual([
        "packages/environment/src/case.test.ts:1 imports ../../../tools/fixtures/common/writer-fixture",
      ]);
    });

    test("a shared fixture loads no workspace package at run time but the protocol", () => {
      expect(
        scan({
          "tools/fixtures/shared/journal.ts": [
            'import * as v from "valibot";',
            'import { chromium } from "playwright";',
            'import { ThreadSchema } from "@kraka/protocol";',
            'import type { EnvironmentStore } from "@kraka/environment";',
            'import { type AdapterSession, type LocalActor } from "@kraka/environment";',
            'export type { PeerCall } from "@kraka/environment/testing";',
            'type Store = typeof import("@kraka/environment");',
            "",
          ].join("\n"),
        }),
      ).toEqual([]);
      expect(
        scan({
          "tools/fixtures/shared/journal.ts": [
            'import { CAPTURE_BOUNDARY_TIMEOUT_MS } from "@kraka/environment";',
            'import { openStore, type EnvironmentStore } from "@kraka/environment";',
            'import store, { type LocalActor } from "@kraka/environment";',
            'export { openWriter } from "@kraka/environment";',
            'const late = await import("@kraka/environment");',
            'import "@kraka/environment";',
            "",
          ].join("\n"),
        }),
      ).toEqual(
        [1, 2, 3, 4, 5, 6].map(
          (n) => `tools/fixtures/shared/journal.ts:${n} imports @kraka/environment`,
        ),
      );
    });

    test("a shared fixture imports only files of shared/ at run time", () => {
      expect(
        scan({
          "tools/fixtures/shared/journal.ts":
            'import { settled } from "./settled";\nimport type { Fault } from "../common/writer-fixture";\nimport { accepted } from "../common/writer-fixture";\n',
        }),
      ).toEqual(["tools/fixtures/shared/journal.ts:3 imports ../common/writer-fixture"]);
    });

    test("a package's test files import only the packages their package depends on", () => {
      const lines =
        'import { openStore } from "@kraka/environment";\nimport { connectCommands } from "@kraka/cli-client";\nimport type { Thread } from "@kraka/protocol";\n';
      for (const file of [
        "packages/adapter-pi/src/case.test.ts",
        "packages/adapter-pi/test/case.ts",
        "packages/adapter-pi/testing/site.ts",
      ])
        expect(scan({ [file]: lines })).toEqual([`${file}:2 imports @kraka/cli-client,`]);
      expect(
        scan({
          "packages/environment/src/case.test.ts":
            'import { openStore } from "@kraka/environment";\nimport type { Site } from "@kraka/adapter-pi";\n',
        }),
      ).toEqual(["packages/environment/src/case.test.ts:2 imports @kraka/adapter-pi,"]);
      expect(
        scan({
          "packages/adapter-pi/src/adapter.ts": lines,
          "tools/integration/case.test.ts": lines,
        }),
      ).toEqual([]);
    });
  });

  test("an exception that no import uses is reported, so the list can only shrink", () => {
    const exception: CrossPackageException = {
      from: "tools",
      target: "packages/daemon/src/connection/access.ts",
      removal: "Step 4 removes it.",
    };
    expect(
      check({ "tools/case.test.ts": 'import { run } from "@kraka/daemon";\n' }, [exception]),
    ).toEqual({ violations: [], unused: [exception] });
  });

  test("every listed exception is still used by an import in this repository", async () => {
    const root = repositoryRoot;
    const manifests = (await loadWorkspacePackages(root)).map(({ manifest }) => manifest);
    const { violations, unused } = await scanCrossPackageImports(root, manifests);
    expect(unused).toEqual([]);
    expect(violations).toEqual([]);
    expect(crossPackageExceptions.every((entry) => /\S/.test(entry.removal))).toBe(true);
    expect(crossPackageExceptions).toEqual([]);
  });
});
