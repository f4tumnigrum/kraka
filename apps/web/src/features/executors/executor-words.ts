import type { StepView, Text } from "@kraka/interface-core";

export function stepSentence(text: Text, step: StepView, version: string | null): string {
  const steps = text.executors.steps;
  switch (step.kind) {
    case "install":
      return step.command === null && step.url !== null ? steps.installUrl : steps.install;
    case "update":
      return version === null ? steps.update : steps.updateTo(version);
    case "signIn":
      if (step.action === "signIn") return steps.signInHere;
      return step.ownerOnly ? steps.signInOwner : steps.signIn;
    case "enable":
      return steps.enable;
    case "check":
      return steps.check;
  }
}
