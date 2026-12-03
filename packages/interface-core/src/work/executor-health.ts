export const executorProblems = [
  "signedOut",
  "updateNeeded",
  "missing",
  "disabled",
  "failing",
] as const;

export type ExecutorProblem = (typeof executorProblems)[number];

export type ExecutorState = "ready" | "unknown" | ExecutorProblem;

export type NextStep =
  | { readonly kind: "install"; readonly command: string | null; readonly url: string | null }
  | {
      readonly kind: "signIn";
      readonly command: string | null;
      readonly inProgram: string | null;
      readonly fromApp: boolean;
    }
  | { readonly kind: "update"; readonly command: string | null; readonly version: string | null }
  | { readonly kind: "enable" }
  | { readonly kind: "check" };

export interface ExecutorReadiness {
  readonly state: ExecutorState;
  readonly step: NextStep | null;
  readonly checkedAt: number | null;
  readonly checking: boolean;
  readonly wasReady: boolean;
}

export interface ExecutorVariable {
  readonly name: string;
  readonly value: string | null;
  readonly secret: boolean;
}

export type SignInWay = "browser" | "deviceCode";

export interface ExecutorDetail {
  readonly source: "found" | "added";
  readonly program: string | null;
  readonly version: string | null;
  readonly account: string | null;
  readonly canForget: boolean;
  readonly canDisable: boolean;
  readonly canEdit: boolean;
  readonly home: string | null;
  readonly launch: readonly string[];
  readonly endpoint: string | null;
  readonly takesEndpoint: boolean;
  readonly variables: readonly ExecutorVariable[];
  readonly defaultModel: {
    readonly id: string;
    readonly options: Readonly<Record<string, string | number | boolean>>;
  } | null;
  readonly hiddenModels: readonly string[];
  readonly signInWays: readonly SignInWay[];
  readonly advisedVersion: string | null;
}

export const readyReadiness: ExecutorReadiness = {
  state: "ready",
  step: null,
  checkedAt: null,
  checking: false,
  wasReady: true,
};

export const plainDetail: ExecutorDetail = {
  source: "found",
  program: null,
  version: null,
  account: null,
  canForget: false,
  canDisable: false,
  canEdit: false,
  home: null,
  launch: [],
  endpoint: null,
  takesEndpoint: false,
  variables: [],
  defaultModel: null,
  hiddenModels: [],
  signInWays: [],
  advisedVersion: null,
};

export function problemOf(readiness: ExecutorReadiness): ExecutorProblem | null {
  const state = readiness.state;
  return state === "ready" || state === "unknown" ? null : state;
}

export function shownInMenu(readiness: ExecutorReadiness): boolean {
  return readiness.state === "missing" ? readiness.wasReady : readiness.state !== "disabled";
}

export type ExecutorGroup = "attention" | "installed" | "absent";

export function groupOf(instance: {
  readonly readiness: ExecutorReadiness;
  readonly detail: Pick<ExecutorDetail, "source">;
}): ExecutorGroup {
  const { readiness, detail } = instance;
  switch (readiness.state) {
    case "ready":
    case "unknown":
    case "disabled":
      return "installed";
    case "missing":
      return readiness.wasReady || detail.source === "added" ? "attention" : "absent";
    default:
      return "attention";
  }
}

export type StepAction = "copy" | "signIn" | "enable" | "check";

export interface StepView {
  readonly kind: NextStep["kind"];
  readonly action: StepAction;
  readonly command: string | null;
  readonly inProgram: string | null;
  readonly url: string | null;
  readonly ownerOnly: boolean;
}

export function stepView(step: NextStep | null, owner: boolean): StepView {
  const plain = { command: null, inProgram: null, url: null, ownerOnly: false };
  if (step === null) {
    return { ...plain, kind: "check", action: "check" };
  }
  switch (step.kind) {
    case "install":
      return {
        ...plain,
        kind: "install",
        action: step.command === null && step.url !== null ? "check" : "copy",
        command: step.command,
        url: step.url,
      };
    case "update":
      return { ...plain, kind: "update", action: "copy", command: step.command };
    case "signIn":
      return {
        ...plain,
        kind: "signIn",
        action: step.fromApp && owner ? "signIn" : "copy",
        command: step.command,
        inProgram: step.inProgram,
        ownerOnly: step.fromApp && !owner,
      };
    case "enable":
      return { ...plain, kind: "enable", action: owner ? "enable" : "check" };
    case "check":
      return { ...plain, kind: "check", action: "check" };
  }
}

export const recheckGapMs = 60_000;

export const recheckSettleMs = 400;

export interface RecheckMemory {
  readonly lastAt: number | null;
}

export function recheckDue(
  memory: RecheckMemory,
  now: number,
  waiting: number,
  gap = recheckGapMs,
): boolean {
  if (waiting === 0) {
    return false;
  }
  return memory.lastAt === null || now - memory.lastAt >= gap;
}

export function waitingIds(
  executors: readonly { readonly id: string; readonly readiness: ExecutorReadiness }[],
): readonly string[] {
  return executors
    .filter((instance) => problemOf(instance.readiness) !== null && shownInMenu(instance.readiness))
    .map((instance) => instance.id);
}

export type SignInPhase =
  | "starting"
  | "open"
  | "verifying"
  | "done"
  | "failed"
  | "cancelled"
  | "expired";

export interface SignInState {
  readonly phase: SignInPhase;
  readonly url: string | null;
  readonly code: string | null;
  readonly instructions: string | null;
  readonly reason: string | null;
  readonly expiresAt: number | null;
}

export const signInStarting: SignInState = {
  phase: "starting",
  url: null,
  code: null,
  instructions: null,
  reason: null,
  expiresAt: null,
};

export function signInSettled(state: SignInState): boolean {
  return (
    state.phase === "done" ||
    state.phase === "failed" ||
    state.phase === "cancelled" ||
    state.phase === "expired"
  );
}
