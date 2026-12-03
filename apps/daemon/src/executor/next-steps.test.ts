import { expect, test } from "bun:test";
import { installMethodOf, type FamilyProbe } from "@kraka/environment";
import * as registered from "../executor-families/registry";
import { setupView, type SetupFacts } from "./next-steps";

type State = "yes" | "no" | "unknown";
function probe(
  layers: Partial<Record<"installed" | "authenticated" | "model" | "operation", State>>,
  over: Partial<SetupFacts["probe"] & object> = {},
): NonNullable<SetupFacts["probe"]> {
  const layer = (state: State | undefined) => ({ state: state ?? "yes", verifiedAt: 1 });
  return {
    declaration: {
      readiness: {
        configured: layer("yes"),
        installed: layer(layers.installed),
        authenticated: layer(layers.authenticated),
        model: layer(layers.model),
        operation: layer(layers.operation),
      },
    } as FamilyProbe["declaration"],
    authenticationReason: null,
    binaryVersion: "1.0.0",
    compatibilityAdvisory: null,
    ...over,
  };
}
const facts = (family: keyof typeof registered, over: Partial<SetupFacts>): SetupFacts => ({
  enabled: true,
  origin: "discovered",
  executable: "/bin/program",
  present: true,
  checking: false,
  family: registered[family].setup,
  probe: null,
  loginSupported: false,
  installMethod: "npm",
  ...over,
});
const step = (family: keyof typeof registered, over: Partial<SetupFacts>) =>
  setupView(facts(family, over)).nextStep;

test("each family's next step names its own fixed command for every state", () => {
  const signedOut = probe({ authenticated: "no", model: "unknown", operation: "unknown" });
  expect(step("claudeCode", { probe: signedOut })).toEqual({
    kind: "signIn",
    command: "claude",
    inProgram: "/login",
  });
  expect(step("pi", { probe: signedOut })).toEqual({
    kind: "signIn",
    command: "pi auth login",
    inProgram: "/login",
  });
  expect(step("codex", { probe: signedOut })).toEqual({
    kind: "signIn",
    command: "codex login",
    inProgram: null,
  });
  expect(step("codex", { probe: signedOut, loginSupported: true })).toEqual({
    kind: "signInHere",
    interactions: ["browser", "deviceCode"],
    command: "codex login",
    inProgram: null,
  });
  expect(step("opencode", { probe: signedOut, loginSupported: true })).toEqual({
    kind: "signInHere",
    interactions: ["browser"],
    command: "opencode auth login",
    inProgram: "/connect",
  });
  expect(step("claudeCode", { probe: signedOut, loginSupported: true })).toMatchObject({
    kind: "signIn",
  });
  expect(step("codex", { present: false })).toEqual({
    kind: "install",
    command: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
  });
  expect(step("claudeCode", { present: false, probe: probe({}) })).toEqual({
    kind: "install",
    command: "curl -fsSL https://claude.ai/install.sh | bash",
  });
  expect(step("acp", { present: false })).toEqual({ kind: "install", command: null });
  expect(step("codex", {})).toEqual({ kind: "wait" });
  expect(step("codex", { enabled: false, probe: probe({}) })).toEqual({ kind: "enable" });
  expect(step("codex", { probe: probe({}) })).toEqual({ kind: "none" });
}, 5000);

test("a version that is too old asks for the family's update with its minimum", () => {
  const broken = probe(
    { model: "unknown", operation: "no" },
    { compatibilityAdvisory: "broken", binaryVersion: "codex-cli 0.140.0" },
  );
  const view = setupView(facts("codex", { probe: broken }));
  expect(view.versionAdvice).toEqual({ kind: "tooOld", minimum: "0.156.0" });
  expect(view.status.models).toEqual({ state: "no", reason: "versionTooOld" });
  expect(view.programVersion).toBe("0.140.0");
  expect(view.nextStep).toEqual({
    kind: "update",
    command: "npm install -g @openai/codex@latest",
    minimum: "0.156.0",
  });
  const old = setupView(
    facts("codex", { probe: probe({}, { binaryVersion: "codex-cli 0.157.0" }) }),
  );
  expect(old.versionAdvice).toEqual({ kind: "updateRecommended", minimum: "0.159.0" });
  expect(old.nextStep).toEqual({ kind: "none" });
  const silent = probe({ operation: "no" }, { compatibilityAdvisory: "unsupported" });
  expect(step("codex", { probe: silent })).toMatchObject({ kind: "update", minimum: "0.156.0" });
}, 5000);

test("the update command follows how Codex or Pi was installed and is null when that is unknown", () => {
  const broken = probe(
    { model: "unknown", operation: "no" },
    { compatibilityAdvisory: "broken", binaryVersion: "0.140.0" },
  );
  const command = (family: "codex" | "pi", installMethod: SetupFacts["installMethod"]) => {
    const next = step(family, { probe: broken, installMethod });
    return next.kind === "update" ? next.command : "not an update";
  };
  expect(command("codex", "npm")).toBe("npm install -g @openai/codex@latest");
  expect(command("codex", "homebrew")).toBe("brew upgrade --cask codex");
  expect(command("codex", "bun")).toBe("bun add -g @openai/codex@latest");
  expect(command("codex", "standalone")).toBe(
    "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
  );
  expect(command("codex", null)).toBeNull();
  expect(command("pi", "npm")).toBe(
    "npm install -g --ignore-scripts @earendil-works/pi-coding-agent@latest",
  );
  expect(command("pi", "bun")).toBe("bun add -g @earendil-works/pi-coding-agent@latest");
  expect(command("pi", "homebrew")).toBe("brew upgrade pi-coding-agent");
  expect(command("pi", null)).toBeNull();
  const claude = step("claudeCode", { probe: broken, installMethod: null });
  expect(claude).toMatchObject({ kind: "update", command: "claude update" });
}, 5000);

test("the install method is read from the program's real location", () => {
  const home = "/Users/someone";
  expect(installMethodOf("/opt/homebrew/Cellar/codex/0.159.0/bin/codex", home)).toBe("homebrew");
  expect(installMethodOf("/usr/local/Caskroom/codex/0.159.0/codex", home)).toBe("homebrew");
  expect(installMethodOf("/home/linuxbrew/.linuxbrew/bin/pi", home)).toBe("homebrew");
  expect(
    installMethodOf(`${home}/.bun/install/global/node_modules/@openai/codex/bin/codex.js`, home),
  ).toBe("bun");
  expect(installMethodOf("/usr/local/lib/node_modules/@openai/codex/bin/codex.js", home)).toBe(
    "npm",
  );
  expect(
    installMethodOf(`${home}/.nvm/versions/node/v22.0.0/lib/node_modules/pi/dist/cli.js`, home),
  ).toBe("npm");
  expect(installMethodOf(`${home}/.local/bin/codex`, home)).toBe("standalone");
  expect(
    installMethodOf(
      `${home}/.codex/packages/standalone/releases/0.173.0-aarch64-apple-darwin/bin/codex`,
      home,
    ),
  ).toBe("standalone");
  expect(installMethodOf("/usr/bin/codex", home)).toBeNull();
}, 5000);

test("readiness layers carry a machine-readable reason", () => {
  const external = setupView(
    facts("claudeCode", {
      probe: probe(
        { authenticated: "unknown" },
        {
          canStartWithUnknownAccountAndModel: true,
          authenticationReason:
            "Claude signs in through an external provider that it does not report",
        },
      ),
    }),
  );
  expect(external.status.authenticated).toEqual({ state: "unknown", reason: "externalSignIn" });
  expect(external.nextStep).toEqual({ kind: "none" });
  const wrong = setupView(
    facts("codex", {
      probe: probe(
        { authenticated: "no", model: "unknown" },
        { authenticationReason: "Unexpected account" },
      ),
    }),
  );
  expect(wrong.status.authenticated).toEqual({ state: "no", reason: "unexpectedAccount" });
  const inconclusive = setupView(facts("codex", { probe: probe({ authenticated: "unknown" }) }));
  expect(inconclusive.status.authenticated.reason).toBe("inconclusive");
  expect(inconclusive.nextStep).toEqual({ kind: "checkAgain" });
  expect(
    setupView(facts("codex", { checking: true, probe: probe({ authenticated: "unknown" }) }))
      .nextStep,
  ).toEqual({ kind: "wait" });
  const failedStart = setupView(facts("codex", { probe: probe({ installed: "no" }) }));
  expect(failedStart.status.installed).toEqual({ state: "no", reason: "didNotStart" });
  const noModel = setupView(facts("codex", { probe: probe({ model: "no" }) }));
  expect(noModel.status.models).toEqual({ state: "no", reason: "noUsableModel" });
  const unprobed = setupView(facts("codex", {}));
  expect(unprobed.status).toEqual({
    installed: { state: "unknown", reason: "notChecked" },
    authenticated: { state: "unknown", reason: "notChecked" },
    models: { state: "unknown", reason: "notChecked" },
  });
}, 5000);
