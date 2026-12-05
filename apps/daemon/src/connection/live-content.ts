import type { AttemptId, NativeItemId, RoundId, RoundLiveFrame, ThreadId } from "@kraka/protocol";

export type LiveDelta = Omit<RoundLiveFrame, "kind" | "subscriptionId">;
type Listener = (delta: LiveDelta) => void;
type Item = {
  threadId: ThreadId;
  roundId: RoundId;
  attemptId: AttemptId;
  itemId: NativeItemId;
  role: LiveDelta["role"];
  length: number;
  text: string | null;
};

export const LIVE_ITEM_REPLAY_LIMIT = 32_768;

export class LiveContent {
  private readonly listeners = new Map<ThreadId, Set<Listener>>();
  private readonly items = new Map<string, Item>();
  publish(part: {
    threadId: ThreadId;
    roundId: RoundId;
    attemptId: AttemptId;
    itemId: NativeItemId;
    role: LiveDelta["role"];
    text: string;
    finalText: string | null;
  }) {
    const { text, finalText, ...address } = part;
    const key = JSON.stringify([part.attemptId, part.role, part.itemId]);
    if (finalText !== null) {
      this.items.delete(key);
      this.send({ ...address, offset: 0, text: finalText, final: true });
      return;
    }
    if (!text) return;
    const item = this.items.get(key) ?? { ...address, length: 0, text: "" };
    this.items.set(key, item);
    const offset = item.length;
    item.length += text.length;
    if (item.text !== null)
      item.text = item.length > LIVE_ITEM_REPLAY_LIMIT ? null : item.text + text;
    this.send({ ...address, offset, text, final: false });
  }
  end(attemptId: AttemptId) {
    for (const [key, item] of this.items) if (item.attemptId === attemptId) this.items.delete(key);
  }
  subscribe(threadId: ThreadId, listener: Listener) {
    const listeners = this.listeners.get(threadId) ?? new Set<Listener>();
    this.listeners.set(threadId, listeners);
    listeners.add(listener);
    for (const { length: _length, text, ...address } of this.items.values())
      if (address.threadId === threadId && text)
        this.deliver(listener, { ...address, offset: 0, text, final: false });
    return () => {
      listeners.delete(listener);
      if (!listeners.size && this.listeners.get(threadId) === listeners)
        this.listeners.delete(threadId);
    };
  }
  private send(delta: LiveDelta) {
    for (const listener of this.listeners.get(delta.threadId) ?? []) this.deliver(listener, delta);
  }
  private deliver(listener: Listener, delta: LiveDelta) {
    try {
      listener(delta);
    } catch {}
  }
}
