import { useCallback, useSyncExternalStore } from "react";
import { type Anchor, type Timeline, deriveTimeline, emptyTimeline } from "@kraka/interface-core";
import type { EnvironmentClient, Readable, ThreadSession } from "../../../platform/contract";

export interface Held {
  readonly session: ThreadSession;
  readonly timeline: Readable<Timeline>;
  readonly heights: Map<string, number>;
  readonly open: Map<string, boolean>;
  anchor: Anchor | null;
  hold: { readonly after: string | null } | null;
  poke: (() => void) | null;
  refs: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const keepFor = 60_000;

type ThreadSource = Pick<EnvironmentClient, "openThread">;

const clients = new WeakMap<ThreadSource, Map<string, Held>>();

function heldBy(client: ThreadSource): Map<string, Held> {
  const known = clients.get(client) ?? new Map<string, Held>();
  clients.set(client, known);
  return known;
}

function derived(session: ThreadSession): Readable<Timeline> {
  let seen = session.state.get();
  let value = deriveTimeline(seen, emptyTimeline);
  return {
    subscribe: session.state.subscribe,
    get: () => {
      const now = session.state.get();
      if (now !== seen) {
        seen = now;
        value = deriveTimeline(now, value);
      }
      return value;
    },
  };
}

function expire(known: Map<string, Held>, id: string, held: Held): void {
  if (held.timer !== null) {
    return;
  }
  held.timer = setTimeout(() => {
    held.timer = null;
    if (held.refs <= 0 && known.get(id) === held) {
      held.session.close();
      known.delete(id);
    }
  }, keepFor);
}

function heldFor(client: ThreadSource, id: string): Held {
  const known = heldBy(client);
  const found = known.get(id);
  if (found !== undefined) {
    return found;
  }
  const session = client.openThread(id);
  const held: Held = {
    session,
    timeline: derived(session),
    heights: new Map(),
    open: new Map(),
    anchor: null,
    hold: null,
    poke: null,
    refs: 0,
    timer: null,
  };
  known.set(id, held);
  expire(known, id, held);
  return held;
}

export function useThread(client: ThreadSource, id: string): Held {
  const read = useCallback(() => heldFor(client, id), [client, id]);
  const subscribe = useCallback(() => {
    const held = heldFor(client, id);
    held.refs += 1;
    if (held.timer !== null) {
      clearTimeout(held.timer);
      held.timer = null;
    }
    return () => {
      held.refs -= 1;
      if (held.refs <= 0) {
        expire(heldBy(client), id, held);
      }
    };
  }, [client, id]);
  return useSyncExternalStore(subscribe, read, read);
}

const nothing = (): string => "";
const never = (): (() => void) => () => undefined;

export function useLiveText(session: ThreadSession, id: string | null): string {
  const subscribe = useCallback(
    (listener: () => void) => (id === null ? never() : session.live.subscribe(id, listener)),
    [session, id],
  );
  const read = useCallback(() => (id === null ? "" : session.live.get(id)), [session, id]);
  return useSyncExternalStore(subscribe, read, nothing);
}
