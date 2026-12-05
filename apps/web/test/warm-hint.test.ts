import { expect, test } from "bun:test";
import type { WarmHint } from "../src/platform/contract";
import { warmHint } from "../src/platform/live/warm-hint";
import {
  type WarmClock,
  WarmTrigger,
  warmRepeat,
  warmTyping,
} from "../src/features/chat/composer/warm-trigger";
import { LinkDouble } from "./link-double";

const TIMEOUT = 5000;

const hint: WarmHint = {
  projectId: "project",
  executor: { instanceId: "claude", model: { id: "claude-haiku-4-5", options: { effort: "low" } } },
  mode: "ask",
};

function triggerSite() {
  let now = 1000;
  const timers = new Set<{ at: number; run: () => void }>();
  const clock: WarmClock = {
    now: () => now,
    after(ms, run) {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => {
        timers.delete(timer);
      };
    },
  };
  const sent: WarmHint[] = [];
  const trigger = new WarmTrigger((next) => {
    sent.push(next);
  }, clock);
  const advance = (ms: number) => {
    now += ms;
    for (const timer of [...timers])
      if (timer.at <= now) {
        timers.delete(timer);
        timer.run();
      }
  };
  return { trigger, sent, advance, timers };
}

test(
  "focusing the new conversation's composer warms its executor at once",
  () => {
    const s = triggerSite();
    s.trigger.offer(hint);
    expect(s.sent).toEqual([]);
    s.trigger.draft({ focused: true, text: "" });
    expect(s.sent).toEqual([hint]);
    s.trigger.draft({ focused: false, text: "" });
    s.trigger.draft({ focused: true, text: "" });
    expect(s.sent).toHaveLength(1);
  },
  TIMEOUT,
);

test(
  "typing warms 300 ms after the last keystroke, at most once a minute for one choice",
  () => {
    const s = triggerSite();
    s.trigger.offer(hint);
    s.trigger.draft({ focused: false, text: "W" });
    s.advance(warmTyping - 1);
    s.trigger.draft({ focused: false, text: "Wr" });
    s.advance(warmTyping - 1);
    expect(s.sent).toEqual([]);
    s.advance(1);
    expect(s.sent).toEqual([hint]);
    s.trigger.draft({ focused: false, text: "Wri" });
    s.advance(warmTyping);
    expect(s.sent).toHaveLength(1);
    s.advance(warmRepeat);
    s.trigger.draft({ focused: false, text: "Writ" });
    s.advance(warmTyping);
    expect(s.sent).toHaveLength(2);
  },
  TIMEOUT,
);

test(
  "a changed executor, model, option, mode or project warms again while the composer is in use",
  () => {
    const s = triggerSite();
    s.trigger.offer(hint);
    s.trigger.offer({ ...hint, mode: "edits" });
    expect(s.sent).toEqual([]);
    s.trigger.draft({ focused: true, text: "" });
    const changes: WarmHint[] = [
      { ...hint, mode: "open" },
      { ...hint, projectId: "elsewhere" },
      { ...hint, executor: { instanceId: "other", model: null } },
      {
        ...hint,
        executor: { instanceId: "claude", model: { id: "claude-sonnet-4-6", options: {} } },
      },
      {
        ...hint,
        executor: {
          instanceId: "claude",
          model: { id: "claude-haiku-4-5", options: { effort: "high" } },
        },
      },
    ];
    for (const next of changes) s.trigger.offer({ ...next });
    expect(s.sent).toEqual([{ ...hint, mode: "edits" }, ...changes]);
    s.trigger.offer({ ...hint, mode: "edits" });
    expect(s.sent).toHaveLength(changes.length + 1);
    s.trigger.draft({ focused: false, text: "Draft" });
    s.trigger.offer(hint);
    expect(s.sent.at(-1)).toEqual(hint);
    s.trigger.draft({ focused: false, text: "" });
    s.advance(warmTyping);
    s.trigger.offer({ ...hint, mode: "open" });
    expect(s.sent).toHaveLength(changes.length + 2);
  },
  TIMEOUT,
);

test(
  "nothing is warmed without a ready choice, and closing cancels a pending keystroke",
  () => {
    const s = triggerSite();
    s.trigger.draft({ focused: true, text: "Hi" });
    s.advance(warmTyping);
    expect(s.sent).toEqual([]);
    s.trigger.offer(hint);
    expect(s.sent).toEqual([hint]);
    s.trigger.offer(null);
    s.trigger.draft({ focused: true, text: "Hi there" });
    s.advance(warmTyping);
    expect(s.sent).toHaveLength(1);
    s.trigger.offer({ ...hint, mode: "edits" });
    s.trigger.draft({ focused: true, text: "Hi there!" });
    s.trigger.close();
    s.advance(warmTyping);
    expect(s.sent).toHaveLength(2);
    expect(s.timers.size).toBe(0);
  },
  TIMEOUT,
);

test(
  "the live client sends executor.warm only from minor 21 and ignores a refusal",
  async () => {
    const old = new LinkDouble();
    old.connect({ minor: 20 });
    old.answer("executor.warm", { kind: "executorWarmed" });
    warmHint(old, hint);
    await Promise.resolve();
    expect(old.calls).toEqual([]);

    const link = new LinkDouble();
    link.connect({ minor: 21 });
    link.answer("executor.warm", { kind: "executorWarmed" });
    warmHint(link, hint);
    warmHint(link, { ...hint, executor: { instanceId: "claude", model: null } });
    expect(link.calls.map((call) => call.payload)).toEqual([
      { projectId: "project", instanceId: "claude", model: hint.executor.model, mode: "ask" },
      { projectId: "project", instanceId: "claude", model: null, mode: "ask" },
    ]);

    const refusing = new LinkDouble();
    refusing.connect({ minor: 21 });
    refusing.reject("executor.warm", { kind: "unsupported" });
    expect(warmHint(refusing, hint)).toBeUndefined();
    const offline = new LinkDouble();
    warmHint(offline, hint);
    await Promise.resolve();
    expect(refusing.calls.map((call) => call.receipt.kind)).toEqual(["rejected"]);
    expect(offline.calls).toEqual([]);
  },
  TIMEOUT,
);
