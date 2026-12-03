import { expect, test } from "bun:test";
import { executorHostEnvironment } from "./host-environment";

test("executor children inherit the account, path, locale and network settings but no other variables", () => {
  expect(
    executorHostEnvironment({
      HOME: "/Users/someone",
      USER: "someone",
      LOGNAME: "someone",
      PATH: "/usr/bin:/bin:/Users/someone/.local/bin",
      TMPDIR: "/var/folders/x/T/",
      LANG: "en_US.UTF-8",
      HTTPS_PROXY: "http://127.0.0.1:8080",
      NODE_EXTRA_CA_CERTS: "/Users/someone/ca.pem",
      ANTHROPIC_API_KEY: "sk-ant-not-inherited",
      OPENAI_API_KEY: "sk-not-inherited",
      GITHUB_TOKEN: "ghp_not_inherited",
      CLAUDE_CONFIG_DIR: "/Users/someone/elsewhere",
      CODEX_HOME: "/Users/someone/codex",
      CLAUDECODE: "1",
      EMPTY: "",
      SHELL: "",
    }),
  ).toEqual({
    HOME: "/Users/someone",
    USER: "someone",
    LOGNAME: "someone",
    PATH: "/usr/bin:/bin:/Users/someone/.local/bin",
    TMPDIR: "/var/folders/x/T/",
    LANG: "en_US.UTF-8",
    HTTPS_PROXY: "http://127.0.0.1:8080",
    NODE_EXTRA_CA_CERTS: "/Users/someone/ca.pem",
  });
}, 5000);
