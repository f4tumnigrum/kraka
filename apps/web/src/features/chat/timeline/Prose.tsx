import { useEffect, useRef, useState } from "react";
import { type Pace, reveal } from "@kraka/interface-core";
import { useTimelineScope } from "./timeline-context";
import { Markdown } from "./Markdown";
import { useLiveText } from "./thread-session";

function boundary(text: string, at: number): number {
  const index = Math.max(0, Math.min(text.length, Math.floor(at)));
  if (index > 0 && index < text.length) {
    const unit = text.charCodeAt(index - 1);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      return index + 1;
    }
  }
  return index;
}

function still(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useRevealed(text: string, live: boolean, visible: boolean): string {
  const [shown, setShown] = useState(() => (live ? 0 : text.length));
  const pace = useRef<Pace>({ shown: live ? 0 : text.length, rate: 0 });
  const target = useRef(text.length);
  target.current = text.length;
  const smooth = live && visible && !still();

  useEffect(() => {
    if (!smooth) {
      pace.current = { shown: target.current, rate: 0 };
      setShown(target.current);
      return;
    }
    let frame = 0;
    let last = performance.now();
    const step = (now: number): void => {
      const next = reveal(pace.current, target.current, Math.min(100, now - last));
      last = now;
      if (Math.floor(next.shown) !== Math.floor(pace.current.shown)) {
        setShown(next.shown);
      }
      pace.current = next;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [smooth]);

  if (!smooth || shown >= text.length) {
    return text;
  }
  return text.slice(0, boundary(text, shown));
}

export function useStreamed(
  base: string,
  id: string | null,
  visible: boolean,
): { text: string; live: boolean } {
  const { session } = useTimelineScope();
  const tail = useLiveText(session, id);
  const live = useRef(id !== null);
  if (id !== null) {
    live.current = true;
  }
  const whole = id !== null && tail.length > base.length ? tail : base;
  const shown = useRevealed(whole, live.current, visible);
  if (id === null && shown.length >= whole.length) {
    live.current = false;
  }
  return { text: shown, live: id !== null || shown.length < whole.length };
}

export function Prose({
  text,
  live,
  muted = false,
}: {
  readonly text: string;
  readonly live: boolean;
  readonly muted?: boolean;
}) {
  return <Markdown text={text} live={live} muted={muted} />;
}
