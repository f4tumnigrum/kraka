import {
  type AddableExecutor,
  type ExecutorAddition,
  type ExecutorChange,
  type SignInState,
  signInSettled,
  signInStarting,
} from "@kraka/interface-core";
import {
  type CommandReceipt,
  EXECUTOR_EDIT_MINOR,
  EXECUTOR_ENABLE_MINOR,
  EXECUTOR_SETUP_MINOR,
  ExecutorInstanceIdSchema,
  type InstanceLoginResult,
  REQUEST_METHODS,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type { ExecutorsClient, SignInFlow } from "../contract";
import type { CatalogFeed, Listing } from "./catalog-feed";
import type { EnvironmentLink } from "./link";
import { refusalOf } from "./refusals";
import {
  type ResultOf,
  minorOf,
  parsed,
  receiptOf,
  refusal,
  requestResult,
  sendableOf,
} from "./work-request";

const pollMs = 1_500;

export function signInStateOf(result: InstanceLoginResult): SignInState {
  const interaction = result.interaction;
  const shown = {
    url: interaction === null || interaction.kind === "nativeCli" ? null : interaction.url,
    code: interaction?.kind === "deviceCode" ? interaction.userCode : null,
    instructions: interaction?.kind === "nativeCli" ? interaction.instructions : null,
    reason: result.reason,
    expiresAt: result.expiresAt,
  };
  switch (result.phase) {
    case "starting":
      return { ...shown, phase: "starting" };
    case "browser":
    case "deviceCode":
    case "nativeCli":
      return { ...shown, phase: "open" };
    case "verifying":
      return { ...shown, phase: "verifying" };
    case "authenticated":
      return { ...shown, phase: "done" };
    case "failed":
      return { ...shown, phase: "failed" };
    case "cancelled":
      return { ...shown, phase: "cancelled" };
    case "expired":
      return { ...shown, phase: "expired" };
  }
}

function instanceIdOf(instanceId: string) {
  const parsed = v.safeParse(ExecutorInstanceIdSchema, instanceId);
  if (!parsed.success) throw refusal("err.binding.executor_unavailable");
  return parsed.output;
}

type Addable = ResultOf<"executorAddable">;

export function editRefusal(receipt: CommandReceipt) {
  if (receipt.kind === "rejected") {
    const failure = receipt.failure;
    if (failure.kind === "idConflict") return refusal("err.log.intervened");
    if (failure.kind === "notFound") return refusal("err.binding.executor_unavailable");
  }
  return refusalOf(receipt);
}

export function changePayload(listed: Listing, change: ExecutorChange) {
  const payload = {
    instanceId: listed.instanceId,
    expectedVersion: listed.configurationVersion,
    ...(change.name === undefined ? {} : { displayName: change.name }),
    ...(change.program === undefined ? {} : { executable: change.program }),
    ...(change.home === undefined ? {} : { configurationRoot: change.home }),
    ...(change.launch === undefined ? {} : { args: [...change.launch] }),
    ...(change.endpoint === undefined ? {} : { endpoint: change.endpoint }),
    ...(change.variables === undefined
      ? {}
      : {
          variables: change.variables.map((variable) =>
            variable.secret
              ? { kind: "secret", name: variable.name, value: variable.value || null }
              : { kind: "literal", name: variable.name, value: variable.value ?? "" },
          ),
        }),
    ...(change.defaultModel === undefined
      ? {}
      : {
          defaultModel:
            change.defaultModel === null
              ? null
              : { id: change.defaultModel.id, options: { ...change.defaultModel.options } },
        }),
    ...(change.ceiling === undefined ? {} : { ceiling: change.ceiling }),
    ...(change.mode === undefined ? {} : { mode: change.mode }),
    ...(change.hiddenModels === undefined ? {} : { hiddenModels: [...change.hiddenModels] }),
  };
  return parsed(REQUEST_METHODS.changeExecutor.schema.entries.payload, payload, "change");
}

export function additionPayload(addition: ExecutorAddition) {
  const base = { configurationRoot: null, ceiling: null };
  const payload =
    addition.kind === "family"
      ? {
          ...base,
          family: addition.family,
          executable: addition.program,
          displayName: addition.name,
          ...(addition.ownAccount ? { ownAccount: true } : {}),
        }
      : addition.kind === "agent"
        ? {
            ...base,
            family: "acp",
            executable: null,
            displayName: addition.name,
            agentId: addition.agentId,
          }
        : {
            ...base,
            family: "acp",
            executable: addition.program,
            displayName: addition.name,
            args: [...addition.launch],
          };
  return parsed(REQUEST_METHODS.registerExecutor.schema.entries.payload, payload, "addition");
}

export function addableOf(result: Addable): readonly AddableExecutor[] {
  return [
    ...result.families.map(
      (entry): AddableExecutor => ({
        id: entry.family,
        kind: "family",
        family: entry.family,
        name: entry.label,
        about: null,
        installed: entry.installed,
        instances: entry.instances,
        ownAccount: entry.ownAccount,
        step:
          entry.install === null
            ? null
            : { kind: "install", command: entry.install.command, url: null },
      }),
    ),
    ...result.agents.map(
      (entry): AddableExecutor => ({
        id: entry.agentId,
        kind: "agent",
        family: "acp",
        name: entry.name,
        about: entry.description,
        installed: entry.installed,
        instances: entry.instances,
        ownAccount: false,
        step:
          entry.install === null
            ? null
            : { kind: "install", command: entry.install.command, url: null },
      }),
    ),
  ];
}

export function executorSetup(link: EnvironmentLink, feed: CatalogFeed): ExecutorsClient {
  const versions = new Map<string, Listing["configurationVersion"]>();
  const queues = new Map<string, Promise<unknown>>();
  const current = (instanceId: string): Listing => {
    const listed = feed.listed(instanceId);
    if (listed === undefined) throw refusal("err.binding.executor_unavailable");
    const known = versions.get(instanceId);
    return known !== undefined && BigInt(known) > BigInt(listed.configurationVersion)
      ? { ...listed, configurationVersion: known }
      : listed;
  };
  const settle = (instanceId: string, version: Listing["configurationVersion"]): void => {
    versions.set(instanceId, version);
    feed.relist();
  };
  const inTurn = <T>(instanceId: string, run: () => Promise<T>): Promise<T> => {
    const next = (queues.get(instanceId) ?? Promise.resolve()).then(run, run);
    queues.set(
      instanceId,
      next.catch(() => undefined),
    );
    return next;
  };
  const fresh = (): boolean => {
    const session = sendableOf(link);
    return session !== null && minorOf(session) >= EXECUTOR_SETUP_MINOR;
  };
  const editing = (): boolean => {
    const session = sendableOf(link);
    return session !== null && minorOf(session) >= EXECUTOR_EDIT_MINOR;
  };
  return {
    recheck: async (instanceIds) => {
      if (instanceIds.length === 0) return;
      if (!fresh()) {
        await feed.reprobe(instanceIds);
        return;
      }
      const [only] = instanceIds;
      await requestResult(
        link,
        "executor.recheck",
        { instanceId: instanceIds.length === 1 && only !== undefined ? instanceIdOf(only) : null },
        "executorRecheck",
      );
      feed.relist();
    },
    change: (instanceId, change) =>
      inTurn(instanceId, async () => {
        const listed = current(instanceId);
        if (!editing()) throw refusal("err.proto.unavailable");
        const receipt = await receiptOf(link, "executor.change", changePayload(listed, change));
        const refused = editRefusal(receipt);
        if (refused !== null) throw refused;
        if (receipt.kind === "accepted" && receipt.result.kind === "executorConfigured")
          settle(instanceId, receipt.result.version);
        else feed.relist();
      }),
    addable: async () => {
      if (!editing()) return [];
      return addableOf(await requestResult(link, "executor.addable", {}, "executorAddable"));
    },
    add: async (addition) => {
      const plain = addition.kind === "family" && !addition.ownAccount;
      if (!(plain ? fresh() : editing())) throw refusal("err.proto.unavailable");
      const receipt = await receiptOf(link, "executor.register", additionPayload(addition));
      const refused = editRefusal(receipt);
      if (refused !== null) throw refused;
      if (receipt.kind !== "accepted" || receipt.result.kind !== "executorRegistered")
        throw refusal("err.generic.final");
      feed.relist();
      return receipt.result.instanceId;
    },
    signIn: (instanceId, way): SignInFlow => {
      const state = new Store<SignInState>(signInStarting);
      let flowId: InstanceLoginResult["flowId"] | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let stopped = false;
      const settle = (next: SignInState): void => {
        state.set(next);
        if (next.phase === "done") {
          feed.relist();
          void feed.reprobe([instanceId]);
        }
      };
      const follow = (result: InstanceLoginResult): void => {
        flowId = result.flowId;
        const next = signInStateOf(result);
        settle(next);
        if (stopped || signInSettled(next)) return;
        timer = setTimeout(() => {
          requestResult(
            link,
            "executor.readLogin",
            { instanceId: result.instanceId, flowId: result.flowId },
            "instanceLogin",
          ).then(follow, () => {
            settle({ ...state.get(), phase: "failed" });
          });
        }, pollMs);
      };
      const interactions = feed.listed(instanceId)?.setup?.nextStep;
      const interaction =
        way ??
        (interactions?.kind === "signInHere"
          ? (interactions.interactions[0] ?? "browser")
          : "browser");
      Promise.resolve()
        .then(() =>
          requestResult(
            link,
            "executor.startLogin",
            { instanceId: instanceIdOf(instanceId), interaction },
            "instanceLogin",
          ),
        )
        .then(follow, () => {
          settle({ ...signInStarting, phase: "failed" });
        });
      return {
        state,
        cancel: () => {
          stopped = true;
          if (timer !== null) clearTimeout(timer);
          if (flowId !== null)
            requestResult(
              link,
              "executor.cancelLogin",
              { instanceId: instanceIdOf(instanceId), flowId },
              "instanceLogin",
            ).catch(() => undefined);
          settle({ ...state.get(), phase: "cancelled" });
        },
      };
    },
    setEnabled: (instanceId, enabled) =>
      inTurn(instanceId, async () => {
        const listed = current(instanceId);
        const session = sendableOf(link);
        if (session === null || minorOf(session) < EXECUTOR_ENABLE_MINOR)
          throw refusal("err.proto.unavailable");
        const result = await requestResult(
          link,
          "executor.setEnabled",
          { instanceId: listed.instanceId, enabled, expectedVersion: listed.configurationVersion },
          "executorConfigured",
        );
        settle(instanceId, result.version);
      }),
    forget: async (instanceId) => {
      await queues.get(instanceId);
      const listed = current(instanceId);
      if (!fresh()) throw refusal("err.proto.unavailable");
      await requestResult(
        link,
        "executor.forget",
        { instanceId: listed.instanceId, expectedVersion: listed.configurationVersion },
        "executorForgotten",
      );
      feed.relist();
    },
  };
}
