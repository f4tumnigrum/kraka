import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";
import { StoredRegistrationSchema } from "@kraka/protocol";
import { codexVersionOf, probeCodex } from "./discovery";
import { codexDynamicTools } from "./tools-bridge";

test("the version is read from what codex --version prints", () => {
  expect(codexVersionOf("codex-cli 0.171.0\n")).toBe("0.171.0");
  expect(codexVersionOf("codex-cli 0.159.2-alpha.1\n")).toBe("0.159.2-alpha.1");
  expect(Bun.semver.order(codexVersionOf("codex-cli 0.159.0-alpha.12") ?? "", "0.159.0")).toBe(-1);
  expect(codexVersionOf("codex-cli 0.161.0-alpha.13.1 (build)")).toBe("0.161.0-alpha.13.1");
  expect(codexVersionOf("env: node: No such file or directory\n")).toBeNull();
}, 5000);

test("every dynamic tool name is accepted by the Responses API", () => {
  expect(codexDynamicTools.length).toBeGreaterThan(0);
  for (const tool of codexDynamicTools) expect(tool.name).toMatch(/^[a-zA-Z0-9_-]+$/);
  expect(codexDynamicTools.map((tool) => tool.name)).toContain("port_observe");
}, 5000);

test.skipIf(process.platform === "win32")(
  "a launcher whose interpreter is missing from PATH is reported as not installed",
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "kraka-codex-launcher-"));
    try {
      const launcher = join(directory, "codex");
      writeFileSync(
        launcher,
        "#!/usr/bin/env kraka-missing-interpreter\nconsole.log('codex-cli 0.171.0')\n",
      );
      chmodSync(launcher, 0o755);
      const reg = v.parse(StoredRegistrationSchema, {
        family: "codex",
        instanceId: "codex",
        displayName: "Codex",
        version: "1",
        enabled: true,
        driver: {
          executable: launcher,
          endpoint: null,
          configurationRoot: null,
          historyRoot: null,
          variables: {},
        },
        credential: null,
        model: null,
        permission: { ceiling: "ask", selected: "ask" },
      });
      const probe = await probeCodex(reg, {
        executable: launcher,
        cwd: directory,
        env: { PATH: "/usr/bin:/bin" },
      });
      expect(probe.binaryVersion).toBeNull();
      expect(probe.declaration.readiness.installed.state).toBe("no");
      expect(probe.declaration.readiness.authenticated.state).toBe("unknown");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  15_000,
);
