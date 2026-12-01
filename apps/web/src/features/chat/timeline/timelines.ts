import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { ConversationFeed, EnvironmentClient } from "../../../platform/contract";
import {
  type Anchor,
  type Flush,
  type Outline,
  type OutputTail,
  type Progress,
  type Section,
  TimelineStore,
} from "@kraka/interface-core";

export interface Held {
  readonly store: TimelineStore;
  feed: ConversationFeed | null;
  readonly heights: Map<string, number>;
  readonly open: Map<string, boolean>;
  anchor: Anchor | null;
  hold: { readonly after: string | null } | null;
  poke: (() => void) | null;
  refs: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const keepFor = 60_000;

const perFrame: Flush = (run) => {
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(run);
  } else {
    queueMicrotask(run);
  }
};

type TimelineSource = Pick<EnvironmentClient, "openConversation">;

const clients = new WeakMap<TimelineSource, Map<string, Held>>();

function heldBy(client: TimelineSource): Map<string, Held> {
  const known = clients.get(client) ?? new Map<string, Held>();
  clients.set(client, known);
  return known;
}

function expire(known: Map<string, Held>, id: string, held: Held): void {
  if (held.timer !== null) {
    return;
  }
  held.timer = setTimeout(() => {
    held.timer = null;
    if (held.refs <= 0 && known.get(id) === held) {
      held.feed?.close();
      held.feed = null;
      known.delete(id);
    }
  }, keepFor);
}

function emptyTimeline(): Held {
  return {
    store: new TimelineStore(perFrame),
    feed: null,
    heights: new Map(),
    open: new Map(),
    anchor: null,
    hold: null,
    poke: null,
    refs: 0,
    timer: null,
  };
}

function retain(held: Held): void {
  held.refs += 1;
  if (held.timer !== null) {
    clearTimeout(held.timer);
    held.timer = null;
  }
}

function release(client: TimelineSource, id: string, held: Held): void {
  held.refs -= 1;
  if (held.refs <= 0) {
    expire(heldBy(client), id, held);
  }
}

export function useTimeline(client: TimelineSource, id: string): Held {
  const initial = useMemo(() => clients.get(client)?.get(id) ?? emptyTimeline(), [client, id]);
  const read = useCallback(() => clients.get(client)?.get(id) ?? initial, [client, id, initial]);
  const subscribe = useCallback(() => {
    const known = heldBy(client);
    const held = known.get(id) ?? initial;
    if (held.feed === null) {
      held.feed = client.openConversation(id, (events) => {
        held.store.apply(events);
      });
      known.set(id, held);
      held.store.settle();
    }
    retain(held);
    return () => {
      release(client, id, held);
    };
  }, [client, id, initial]);
  return useSyncExternalStore(subscribe, read, read);
}

export function useOutline(store: TimelineStore): Outline {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe("outline", listener),
    [store],
  );
  return useSyncExternalStore(subscribe, store.outline, store.outline);
}

export function useSection(store: TimelineStore, key: string): Section | null {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(`s:${key}`, listener),
    [store, key],
  );
  const read = useCallback(() => store.section(key), [store, key]);
  return useSyncExternalStore(subscribe, read, read);
}

const never = (): (() => void) => () => undefined;
const nothing = (): string => "";

export function useLiveText(store: TimelineStore, block: string | null): string {
  const subscribe = useCallback(
    (listener: () => void) => (block === null ? never() : store.subscribe(`b:${block}`, listener)),
    [store, block],
  );
  const read = useCallback(() => (block === null ? "" : store.text(block)), [store, block]);
  return useSyncExternalStore(subscribe, read, nothing);
}

export function useOutput(store: TimelineStore, block: string | null): OutputTail | null {
  const subscribe = useCallback(
    (listener: () => void) => (block === null ? never() : store.subscribe(`o:${block}`, listener)),
    [store, block],
  );
  const read = useCallback(() => (block === null ? null : store.output(block)), [store, block]);
  return useSyncExternalStore(subscribe, read, () => null);
}

export function useProgress(store: TimelineStore, block: string | null): Progress | null {
  const subscribe = useCallback(
    (listener: () => void) => (block === null ? never() : store.subscribe(`p:${block}`, listener)),
    [store, block],
  );
  const read = useCallback(() => (block === null ? null : store.progress(block)), [store, block]);
  return useSyncExternalStore(subscribe, read, () => null);
}
