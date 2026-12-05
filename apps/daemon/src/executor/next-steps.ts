import type { ExecutorSetup as FamilySetup, FamilyProbe, InstallMethod } from "@kraka/environment";
import type { ExecutorNextStep, ExecutorSetup } from "@kraka/protocol";

type Layer = ExecutorSetup["status"]["installed"];
type Reason = NonNullable<Layer["reason"]>;
export type SetupFacts = {
  enabled: boolean;
  origin: ExecutorSetup["origin"];
  executable: string | null;
  present: boolean | null;
  checking: boolean;
  family: FamilySetup | undefined;
  probe: Pick<
    FamilyProbe,
    | "declaration"
    | "authenticationReason"
    | "binaryVersion"
    | "compatibilityAdvisory"
    | "canStartWithUnknownAccountAndModel"
  > | null;
  loginSupported: boolean;
  installMethod: InstallMethod | null;
};

const layer = (state: Layer["state"], reason: Reason | null = null): Layer => ({ state, reason });
const yes = layer("yes");

const semver = (text: string | null) =>
  text?.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/)?.[0] ?? null;

function versionAdvice(facts: SetupFacts): ExecutorSetup["versionAdvice"] {
  const setup = facts.family;
  const advisory = facts.probe?.compatibilityAdvisory ?? null;
  if (advisory === "broken") return { kind: "tooOld", minimum: setup?.supportedVersion ?? null };
  if (advisory === "unsupported")
    return { kind: "unsupported", minimum: setup?.supportedVersion ?? null };
  const version = semver(facts.probe?.binaryVersion ?? null);
  const recommended = setup?.recommendedVersion ?? null;
  return version && recommended && Bun.semver.order(version, recommended) < 0
    ? { kind: "updateRecommended", minimum: recommended }
    : null;
}

function status(facts: SetupFacts): ExecutorSetup["status"] {
  const probe = facts.probe;
  const missing = facts.present === false;
  if (!probe)
    return {
      installed: missing ? layer("no", "notInstalled") : layer("unknown", "notChecked"),
      authenticated: layer("unknown", facts.enabled ? "notChecked" : "disabled"),
      models: layer("unknown", facts.enabled ? "notChecked" : "disabled"),
    };
  const r = probe.declaration.readiness;
  const installed = missing
    ? layer("no", "notInstalled")
    : r.installed.state === "yes"
      ? yes
      : r.installed.state === "no"
        ? layer("no", facts.present ? "didNotStart" : "notInstalled")
        : layer("unknown", facts.enabled ? "notChecked" : "disabled");
  const authenticated =
    installed.state !== "yes"
      ? layer("unknown", installed.reason === "disabled" ? "disabled" : "notChecked")
      : r.authenticated.state === "yes"
        ? yes
        : r.authenticated.state === "no"
          ? layer(
              "no",
              probe.authenticationReason === "Unexpected account"
                ? "unexpectedAccount"
                : "signedOut",
            )
          : layer(
              "unknown",
              probe.canStartWithUnknownAccountAndModel ? "externalSignIn" : "inconclusive",
            );
  const ready = authenticated.state === "yes" || authenticated.reason === "externalSignIn";
  const models =
    probe.compatibilityAdvisory === "broken"
      ? layer("no", "versionTooOld")
      : !ready
        ? layer("unknown", "notChecked")
        : r.model.state === "no"
          ? layer("no", "noUsableModel")
          : r.operation.state === "no"
            ? layer("no", "didNotAnswer")
            : r.model.state === "yes" && r.operation.state === "yes"
              ? yes
              : layer("unknown", "inconclusive");
  return { installed, authenticated, models };
}

function nextStep(
  facts: SetupFacts,
  layers: ExecutorSetup["status"],
  advice: ExecutorSetup["versionAdvice"],
): ExecutorNextStep {
  const setup = facts.family;
  const commands = setup?.update ?? null;
  const update = (): ExecutorNextStep => ({
    kind: "update",
    command:
      typeof commands === "string" || commands === null
        ? commands
        : facts.installMethod
          ? (commands[facts.installMethod] ?? null)
          : null,
    minimum: advice?.minimum ?? null,
  });
  if (!facts.enabled) return { kind: "enable" };
  if (layers.installed.reason === "notInstalled")
    return { kind: "install", command: setup?.install ?? null };
  if (!facts.probe) return { kind: "wait" };
  if (layers.installed.reason === "didNotStart") return { kind: "checkAgain" };
  if (advice?.kind === "tooOld") return update();
  if (layers.authenticated.state === "no") {
    if (facts.loginSupported && setup?.loginInteractions.length)
      return {
        kind: "signInHere",
        interactions: [...setup.loginInteractions],
        command: setup.signIn?.command ?? null,
        inProgram: setup.signIn?.inProgram ?? null,
      };
    return setup?.signIn
      ? { kind: "signIn", command: setup.signIn.command, inProgram: setup.signIn.inProgram }
      : { kind: "checkAgain" };
  }
  if (layers.authenticated.reason === "inconclusive") return { kind: "checkAgain" };
  if (layers.models.reason === "versionTooOld") return update();
  if (layers.models.reason === "didNotAnswer" && advice?.kind === "unsupported") return update();
  if (layers.models.state !== "yes" && layers.models.reason !== null) return { kind: "checkAgain" };
  return { kind: "none" };
}

export function setupView(facts: SetupFacts): ExecutorSetup {
  const layers = status(facts);
  const advice = versionAdvice(facts);
  const step = nextStep(facts, layers, advice);
  return {
    origin: facts.origin,
    executable: facts.executable,
    programVersion:
      semver(facts.probe?.binaryVersion ?? null) ?? facts.probe?.binaryVersion ?? null,
    status: layers,
    versionAdvice: advice,
    nextStep:
      facts.checking && (step.kind === "checkAgain" || step.kind === "wait")
        ? { kind: "wait" }
        : step,
    checking: facts.checking,
  };
}
