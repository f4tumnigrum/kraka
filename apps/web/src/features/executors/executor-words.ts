import type { ExecutorInstance, StepView, Text } from "@kraka/interface-core";
import { problemOf, stepView } from "@kraka/interface-core";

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

export function executorStatus(text: Text, instance: ExecutorInstance): string {
  return text.executors.states[problemOf(instance.readiness) ?? instance.readiness.state];
}

export function executorSummary(
  text: Text,
  instance: ExecutorInstance,
  plan: string | null,
  owner: boolean,
): string {
  const { readiness, detail } = instance;
  if (problemOf(readiness) !== null) {
    const version = readiness.step?.kind === "update" ? readiness.step.version : null;
    return stepSentence(text, stepView(readiness.step, owner), version);
  }
  const facts = [detail.account, plan].filter((part) => part !== null);
  return facts.length > 0 ? facts.join(" · ") : (detail.program ?? "");
}
