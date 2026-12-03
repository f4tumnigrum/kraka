import { type SignInState, signInSettled, signInStarting } from "@kraka/interface-core";
import {
  EXECUTOR_ENABLE_MINOR,
  EXECUTOR_SETUP_MINOR,
  ExecutorInstanceIdSchema,
  type InstanceLoginResult,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type { ExecutorsClient, SignInFlow } from "../contract";
import type { CatalogFeed } from "./catalog-feed";
import type { EnvironmentLink } from "./link";
import { minorOf, refusal, requestResult, sendableOf } from "./work-request";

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

export function executorSetup(link: EnvironmentLink, feed: CatalogFeed): ExecutorsClient {
  const fresh = (): boolean => {
    const session = sendableOf(link);
    return session !== null && minorOf(session) >= EXECUTOR_SETUP_MINOR;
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
    change: () => Promise.reject(refusal("err.proto.unavailable")),
    addable: () => Promise.resolve([]),
    add: () => Promise.reject(refusal("err.proto.unavailable")),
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
    setEnabled: async (instanceId, enabled) => {
      const listed = feed.listed(instanceId);
      if (listed === undefined) throw refusal("err.binding.executor_unavailable");
      const session = sendableOf(link);
      if (session === null || minorOf(session) < EXECUTOR_ENABLE_MINOR)
        throw refusal("err.proto.unavailable");
      await requestResult(
        link,
        "executor.setEnabled",
        { instanceId: listed.instanceId, enabled, expectedVersion: listed.configurationVersion },
        "executorConfigured",
      );
      feed.relist();
    },
    forget: async (instanceId) => {
      const listed = feed.listed(instanceId);
      if (listed === undefined) throw refusal("err.binding.executor_unavailable");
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
