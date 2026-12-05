import type { AccountQuota, Catalog } from "@kraka/interface-core";
import {
  type AccountQuotaSnapshot,
  type ExecutorInstanceId,
  ExecutorInstanceIdSchema,
} from "@kraka/protocol";
import * as v from "valibot";
import { Store } from "../../lib/store";
import type { Readable } from "../contract";
import { ended } from "./catalog-feed";
import { type AccessScope, linkScope } from "./access-scope";
import type { EnvironmentLink } from "./link";
import { parsed, requestResult, sendableOf } from "./work-request";

function standingOf(state: AccountQuotaSnapshot["state"]): AccountQuota["standing"] {
  switch (state.kind) {
    case "neverObserved":
      return "unread";
    case "fresh":
      return "current";
    case "stale":
      return "stale";
    case "unavailable":
      return state.reason === "unsupported" ? "unsupported" : "failed";
  }
}

export function quotaOf(snapshot: AccountQuotaSnapshot, now: number): AccountQuota {
  const credits = snapshot.credits ?? null;
  return {
    instanceId: snapshot.source.instanceId,
    standing: standingOf(snapshot.state),
    windows: snapshot.windows.map((window) => ({
      id: window.id,
      label: window.label ?? null,
      minutes: window.durationMinutes,
      remaining: window.remaining ?? (window.used === null ? null : 100 - window.used),
      resetAt: window.resetAt,
      stale: window.stale || (window.resetAt !== null && window.resetAt <= now),
    })),
    plan: snapshot.planType ?? null,
    credits:
      credits === null || (!credits.hasCredits && !credits.unlimited)
        ? null
        : { unlimited: credits.unlimited, balance: credits.balance },
    observedAt: snapshot.lastSuccessAt,
  };
}

export interface QuotaFeed {
  readonly quotas: Readable<readonly AccountQuota[]>;
  readonly refresh: (instanceId: string) => Promise<void>;
}

export function quotaFeed(
  link: EnvironmentLink,
  catalog: Readable<Catalog>,
  scope: AccessScope = linkScope(link),
): QuotaFeed {
  const store = new Store<readonly AccountQuota[]>([]);
  let observers = 0;
  let generation: number | null = null;
  let environment: string | null = null;
  const held = new Set<ExecutorInstanceId>();

  const instances = (): readonly ExecutorInstanceId[] => {
    const listed = catalog.get().executors.flatMap((executor) => {
      const id = v.safeParse(ExecutorInstanceIdSchema, executor.id);
      return id.success ? [id.output] : [];
    });
    return listed.length > 0
      ? listed
      : (sendableOf(link)?.configuration.executors.map((executor) => executor.instanceId) ?? []);
  };

  const put = (snapshot: AccountQuotaSnapshot): void => {
    const quota = quotaOf(snapshot, Date.now());
    const order: readonly string[] = instances();
    const rank = (id: string) => {
      const at = order.indexOf(id);
      return at < 0 ? order.length : at;
    };
    store.set(
      [...store.get().filter((known) => known.instanceId !== quota.instanceId), quota].sort(
        (a, b) => rank(a.instanceId) - rank(b.instanceId),
      ),
    );
  };

  const read = (instanceId: ExecutorInstanceId, subscribe?: boolean): Promise<void> =>
    requestResult(
      link,
      "executor.readQuota",
      subscribe === undefined ? { instanceId } : { instanceId, subscribe },
      "accountQuota",
    ).then((result) => {
      put(result.snapshot);
    });

  const hold = (): void => {
    const session = sendableOf(link);
    if (observers === 0 || session === null) return;
    if (generation !== session.generation) {
      generation = session.generation;
      held.clear();
    }
    for (const id of instances()) {
      if (held.has(id)) continue;
      held.add(id);
      read(id, true).catch(() => {
        held.delete(id);
      });
    }
  };

  const release = (): void => {
    if (observers > 0) return;
    const session = sendableOf(link);
    const ids = [...held];
    held.clear();
    if (session === null || session.generation !== generation) return;
    for (const id of ids) read(id, false).catch(() => undefined);
  };

  link.state.subscribe(() => {
    const state = link.state.get();
    const id = state.environment?.id ?? null;
    if (ended(state) || (id !== null && environment !== null && id !== environment)) {
      store.set([]);
      held.clear();
      generation = null;
    }
    environment = ended(state) ? null : (id ?? environment);
    hold();
  });

  catalog.subscribe(hold);

  link.notices((message) => {
    if (message.kind !== "executor.quotaChanged" || observers === 0) return;
    read(message.source.instanceId).catch(() => undefined);
  });

  return {
    quotas: {
      get: store.get,
      subscribe: (listener) => {
        const stop = store.subscribe(listener);
        observers += 1;
        hold();
        let done = false;
        return () => {
          if (done) return;
          done = true;
          stop();
          observers -= 1;
          queueMicrotask(release);
        };
      },
    },
    refresh: async (instanceId) => {
      const id = parsed(ExecutorInstanceIdSchema, instanceId, "instanceId");
      if (scope.get() === "project") {
        await read(id);
        return;
      }
      const result = await requestResult(
        link,
        "executor.refreshQuota",
        { instanceId: id },
        "accountQuota",
      );
      put(result.snapshot);
    },
  };
}
