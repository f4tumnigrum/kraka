import type { InputDraft } from "../composer";
import {
  type ExecutorDetail,
  type ExecutorReadiness,
  problemOf,
  shownInMenu,
} from "./executor-health";

export const links = ["offline", "connecting", "connected", "reconnecting"] as const;

export type Link = (typeof links)[number];

export const permissions = [
  "thread.view",
  "thread.send",
  "thread.reply",
  "term.view",
  "term.input",
  "workspace.change",
  "settings.change",
  "access.give",
  "owner.decide",
  "environment.upgrade",
] as const;

export type Permission = (typeof permissions)[number];

export const pairingStages = ["identify", "request", "approve"] as const;

export type PairingStage = (typeof pairingStages)[number];

export interface Pairing {
  readonly stage: PairingStage;
  readonly code: string | null;
  readonly permissions: readonly Permission[];
}

export interface Connection {
  readonly link: Link;
  readonly environmentId: string | null;
  readonly local: boolean;
  readonly version: string | null;
  readonly permissions: readonly Permission[];
  readonly problem: string | null;
  readonly pairing: Pairing | null;
}

export const disconnected: Connection = {
  link: "offline",
  environmentId: null,
  local: false,
  version: null,
  permissions: [],
  problem: null,
  pairing: null,
};

export type Barrier = "offline" | "forbidden";

export function barrierOf(connection: Connection, permission: Permission): Barrier | null {
  if (connection.link !== "connected") {
    return "offline";
  }
  return connection.permissions.includes(permission) ? null : "forbidden";
}

export const permissionModes = ["ask", "edits", "open"] as const;

export type PermissionMode = (typeof permissionModes)[number];

export function withinCeiling(mode: PermissionMode, ceiling: PermissionMode): boolean {
  return permissionModes.indexOf(mode) <= permissionModes.indexOf(ceiling);
}

export const adapterFamilies = [
  "codex",
  "claude-code",
  "opencode",
  "pi",
  "antigravity",
  "acp",
  "replay",
] as const;

export type AdapterFamily = (typeof adapterFamilies)[number];

export interface WorkProject {
  readonly id: string;
  readonly name: string;
  readonly root: string | null;
  readonly repository: boolean;
  readonly scratch: boolean;
}

export type ModelOptionKind = "enum" | "boolean" | "number" | "string";

export interface ModelOption {
  readonly key: string;
  readonly kind: ModelOptionKind;
  readonly values: readonly string[];
}

export interface ExecutorModel {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly contextWindowTokens: number | null;
  readonly options: readonly ModelOption[];
  readonly unavailable: string | null;
}

export type SignedIn = "yes" | "no" | "unknown";

export interface ExecutorInstance {
  readonly id: string;
  readonly family: AdapterFamily;
  readonly name: string;
  readonly enabled: boolean;
  readonly signedIn: SignedIn;
  readonly ceiling: PermissionMode;
  readonly mode: PermissionMode;
  readonly models: readonly ExecutorModel[];
  readonly capabilities: readonly string[];
  readonly readiness: ExecutorReadiness;
  readonly detail: ExecutorDetail;
}

export type OptionValue = string | number | boolean;

export interface ModelPick {
  readonly id: string;
  readonly options: Readonly<Record<string, OptionValue>>;
}

export interface ExecutorPick {
  readonly instanceId: string;
  readonly model: ModelPick | null;
}

export interface Catalog {
  readonly projects: readonly WorkProject[];
  readonly executors: readonly ExecutorInstance[];
}

export const emptyCatalog: Catalog = { projects: [], executors: [] };

export interface ExecutorFace {
  readonly family: AdapterFamily | null;
  readonly label: string | null;
}

export function executorFace(
  catalog: Catalog,
  executor: { readonly instanceId: string; readonly model: string | null } | null,
): ExecutorFace {
  if (executor === null) {
    return { family: null, label: null };
  }
  const instance = catalog.executors.find((known) => known.id === executor.instanceId);
  const model = instance?.models.find((known) => known.id === executor.model);
  return {
    family: instance?.family ?? null,
    label: model?.name ?? executor.model ?? instance?.name ?? null,
  };
}

export function usableExecutor(instance: ExecutorInstance): boolean {
  return instance.enabled && instance.signedIn !== "no" && problemOf(instance.readiness) === null;
}

export function menuExecutors(catalog: Catalog): {
  readonly ready: readonly ExecutorInstance[];
  readonly waiting: readonly ExecutorInstance[];
} {
  const ready = catalog.executors.filter(usableExecutor);
  const waiting = catalog.executors.filter(
    (instance) => instance.enabled && !usableExecutor(instance) && shownInMenu(instance.readiness),
  );
  return { ready, waiting };
}

export function blockingExecutor(catalog: Catalog): ExecutorInstance | null {
  const { ready, waiting } = menuExecutors(catalog);
  return ready.length > 0 ? null : (waiting[0] ?? null);
}

export function supports(instance: ExecutorInstance | undefined, capability: string): boolean {
  return instance?.capabilities.includes(capability) === true;
}

export function modelOf(
  instance: ExecutorInstance | undefined,
  pick: ModelPick | null,
): ExecutorModel | null {
  if (instance === undefined) {
    return null;
  }
  const chosen = pick === null ? undefined : instance.models.find((model) => model.id === pick.id);
  return (
    chosen ??
    instance.models.find((model) => model.isDefault && model.unavailable === null) ??
    instance.models.find((model) => model.unavailable === null) ??
    null
  );
}

export function completePick(catalog: Catalog, pick: ExecutorPick): ExecutorPick {
  const instance = catalog.executors.find((known) => known.id === pick.instanceId);
  const model = modelOf(instance, pick.model);
  if (model === null) {
    return { instanceId: pick.instanceId, model: null };
  }
  const kept = pick.model?.id === model.id ? pick.model.options : {};
  const options: Record<string, OptionValue> = {};
  for (const option of model.options) {
    const value = kept[option.key];
    if (value !== undefined && (option.kind !== "enum" || option.values.includes(String(value)))) {
      options[option.key] = value;
    }
  }
  return { instanceId: pick.instanceId, model: { id: model.id, options } };
}

export function samePick(first: ExecutorPick | null, second: ExecutorPick | null): boolean {
  if (first === null || second === null) {
    return first === second;
  }
  if (first.instanceId !== second.instanceId || first.model?.id !== second.model?.id) {
    return false;
  }
  const left = first.model?.options ?? {};
  const right = second.model?.options ?? {};
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => left[key] === right[key]);
}

export function startPick(catalog: Catalog, recent: ExecutorPick | null): ExecutorPick | null {
  const usable = catalog.executors.filter(usableExecutor);
  if (recent !== null && usable.some((instance) => instance.id === recent.instanceId)) {
    return completePick(catalog, recent);
  }
  const [only] = usable;
  return usable.length === 1 && only !== undefined
    ? completePick(catalog, { instanceId: only.id, model: null })
    : null;
}

export type Missing = "executor" | "unavailable" | "model";

export function missingOf(catalog: Catalog, pick: ExecutorPick | null): Missing | null {
  if (pick === null) {
    return "executor";
  }
  const instance = catalog.executors.find((known) => known.id === pick.instanceId);
  if (instance === undefined || !usableExecutor(instance)) {
    return "unavailable";
  }
  return instance.models.length > 0 && modelOf(instance, pick.model) === null ? "model" : null;
}

export type Checkout = "current" | "new";

export interface ThreadStart {
  readonly projectId: string;
  readonly checkout: Checkout;
  readonly base: string | null;
  readonly executor: ExecutorPick;
  readonly mode: PermissionMode;
  readonly input: InputDraft;
}

export interface FileTarget {
  readonly projectId: string;
  readonly worktreeId: string | null;
}

export interface WorkFile {
  readonly name: string;
  readonly kind: "file" | "directory";
}

export interface FileHit {
  readonly path: string;
  readonly kind: "file" | "directory";
}

export type SwitchKind =
  | "reuseSession"
  | "resumeSession"
  | "changeModel"
  | "createWithHandoff"
  | "reject";

export type SwitchRefusal =
  | "invalidState"
  | "targetUnavailable"
  | "unsupported"
  | "inputTooLarge"
  | "sourceUnavailable";

export interface SwitchPreview {
  readonly id: string;
  readonly kind: SwitchKind;
  readonly executor: ExecutorPick;
  readonly effectiveAt: "now" | "nextTurn" | null;
  readonly refusal: SwitchRefusal | null;
  readonly coverage: "complete" | "partial" | "unknown" | null;
  readonly omitted: number | null;
  readonly carried: number;
  readonly historyTokens: number | null;
  readonly windowTokens: number | null;
}

export interface ThreadFacts {
  readonly projectId: string;
  readonly worktreeId: string | null;
  readonly mode: PermissionMode | null;
  readonly modeChange: boolean;
  readonly executor: ExecutorPick | null;
}

export function startProjectOf(
  catalog: Catalog,
  chosen: string | null,
  recent: string | null,
): string | null {
  const known = (id: string | null): id is string =>
    id !== null && catalog.projects.some((project) => project.id === id);
  if (known(chosen)) {
    return chosen;
  }
  if (known(recent)) {
    return recent;
  }
  return catalog.projects.find((project) => !project.scratch)?.id ?? null;
}

export type RefusalArgs = Readonly<Record<string, string | number>>;

export class Refusal extends Error {
  readonly key: string;
  readonly args: RefusalArgs;

  constructor(key: string, args: RefusalArgs = {}) {
    super(key);
    this.name = "Refusal";
    this.key = key;
    this.args = args;
  }
}

export const maxTitle = 200;

export type Elapsed =
  | { readonly unit: "now" }
  | { readonly unit: "minutes" | "hours" | "days"; readonly value: number }
  | { readonly unit: "date" };

export function elapsed(now: number, then: number): Elapsed {
  const minutes = Math.floor(Math.max(0, now - then) / 60_000);
  if (minutes < 1) {
    return { unit: "now" };
  }
  if (minutes < 60) {
    return { unit: "minutes", value: minutes };
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return { unit: "hours", value: hours };
  }
  const days = Math.floor(hours / 24);
  return days < 7 ? { unit: "days", value: days } : { unit: "date" };
}
