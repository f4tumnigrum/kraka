import { ArrowDown } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useReadable } from "../../../hooks/use-readable";
import { cn } from "../../../lib/utils";
import type { Platform } from "../../../platform/contract";
import {
  type AgentPick,
  type Catalog,
  type Block,
  type Measure,
  bulkOf,
  defaultMeasure,
  estimateHeight,
  rangeAround,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { BlockView } from "./BlockView";
import { TimelineContext, useTimelineScope, type TimelineScope } from "./timeline-context";
import { Scroller } from "./scroller";
import type { Held } from "./thread-session";

const screens = 3;
const topInset = 16;

function heightOf(held: Held, block: Block, measure: Measure): number {
  const known = held.heights.get(block.key);
  if (known !== undefined) {
    return known;
  }
  if (block.type !== "turn") {
    return 44;
  }
  return estimateHeight(bulkOf(block.turn), block.turn.prompt?.text ?? "", measure);
}

function initialNear(held: Held, blocks: readonly Block[]): Set<string> {
  const heights = blocks.map((block) => heightOf(held, block, defaultMeasure));
  const anchor =
    held.anchor === null ? -1 : blocks.findIndex((block) => block.key === held.anchor?.key);
  const viewport = typeof window === "undefined" ? 900 : window.innerHeight;
  const range = rangeAround(heights, anchor === -1 ? blocks.length - 1 : anchor, viewport, screens);
  return new Set(blocks.slice(range.from, range.to + 1).map((block) => block.key));
}

const Slot = memo(function Slot({
  block,
  near,
  height,
}: {
  readonly block: Block;
  readonly near: boolean;
  readonly height: number;
}) {
  const scope = useTimelineScope();
  const element = useRef<HTMLDivElement>(null);
  const entry = block.key;
  useLayoutEffect(() => {
    const node = element.current;
    return node === null ? undefined : scope.scroller.watch(entry, node);
  }, [scope.scroller, entry]);
  return (
    <div
      ref={element}
      data-slot="timeline-section"
      data-key={entry}
      data-mounted={near ? "" : undefined}
      className="timeline-section"
      style={
        near
          ? { containIntrinsicBlockSize: `auto ${String(height)}px` }
          : { height: `${String(height)}px` }
      }
    >
      {near ? <BlockView block={block} /> : null}
    </div>
  );
});

export function Timeline({
  id,
  platform,
  catalog,
  held,
  onOpenThread,
  onOpenAgent,
  pickedAgent = null,
  onBringBack = null,
  onRedraft,
  lead,
  side,
  children,
}: {
  readonly id: string;
  readonly platform: Pick<Platform, "language" | "openLink" | "copyText">;
  readonly catalog: Catalog;
  readonly held: Held;
  readonly onOpenThread: (id: string) => void;
  readonly onOpenAgent: (pick: AgentPick | null) => void;
  readonly pickedAgent?: AgentPick | null;
  readonly onBringBack?: ((text: string) => void) | null;
  readonly onRedraft: (text: string) => void;
  readonly lead?: ReactNode;
  readonly side?: ReactNode;
  readonly children: ReactNode;
}) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const timeline = useReadable(held.timeline);
  const snapshot = useReadable(held.session.state);
  const blocks = timeline.blocks;
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const [measure, setMeasure] = useState<Measure>(defaultMeasure);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const near = useRef<Set<string> | null>(null);
  near.current ??= initialNear(held, blocks);
  const paging = useRef(false);
  const older = useRef(snapshot.older);
  older.current = snapshot.older;

  const page = useCallback((): void => {
    if (paging.current || !older.current) {
      return;
    }
    paging.current = true;
    held.session.older().then(
      () => {
        paging.current = false;
      },
      () => {
        paging.current = false;
      },
    );
  }, [held]);

  const scroller = useMemo(
    () =>
      new Scroller({
        heights: held.heights,
        restore: held.anchor,
        inset: topInset,
        screens,
        onNear: (changes) => {
          const set = near.current;
          if (set === null) {
            return;
          }
          let changed = false;
          for (const [key, inside] of changes) {
            if (inside !== set.has(key)) {
              changed = true;
              if (inside) {
                set.add(key);
              } else {
                set.delete(key);
              }
            }
          }
          if (changed) {
            redraw();
          }
        },
        onAway: setAway,
        onTop: page,
        onWidth: (width) => {
          setMeasure((current) =>
            Math.abs(current.width - width) < 8 ? current : { ...current, width },
          );
        },
      }),
    [held, page],
  );

  useLayoutEffect(() => {
    if (
      viewport.current === null ||
      content.current === null ||
      spacer.current === null ||
      sentinel.current === null ||
      dock.current === null
    ) {
      return;
    }
    const detach = scroller.attach({
      viewport: viewport.current,
      content: content.current,
      spacer: spacer.current,
      sentinel: sentinel.current,
      dock: dock.current,
    });
    return () => {
      held.anchor = scroller.anchor();
      detach();
    };
  }, [scroller, held]);

  const order = useMemo(() => blocks.map((block) => block.key), [blocks]);
  const set = near.current;
  for (const key of order.slice(-2)) {
    set.add(key);
  }

  useLayoutEffect(() => {
    const last = order.at(-1);
    if (held.hold !== null && last !== undefined && last !== held.hold.after) {
      held.hold = null;
      scroller.hold(last);
    }
    scroller.commit(order);
  });

  useEffect(() => {
    held.poke = redraw;
    return () => {
      if (held.poke === redraw) {
        held.poke = null;
      }
    };
  }, [held]);

  useEffect(() => {
    if (snapshot.older && scroller.nearTop()) {
      page();
    }
  }, [snapshot.older, order, scroller, page]);

  const scope = useMemo<TimelineScope>(
    () => ({
      id,
      platform,
      held,
      session: held.session,
      scroller,
      language,
      catalog,
      busy: timeline.live !== null,
      openThread: onOpenThread,
      openAgent: onOpenAgent,
      pickedAgent,
      bringBack: onBringBack,
      redraft: onRedraft,
    }),
    [
      id,
      platform,
      held,
      scroller,
      language,
      catalog,
      timeline.live,
      onOpenThread,
      onOpenAgent,
      pickedAgent,
      onBringBack,
      onRedraft,
    ],
  );

  return (
    <TimelineContext value={scope}>
      <div
        className="@container/row relative flex min-h-0 min-w-0 flex-1"
        data-slot="conversation-row"
      >
        <div
          ref={viewport}
          tabIndex={0}
          data-testid="conversation"
          data-slot="timeline-viewport"
          className="page-viewport timeline-viewport relative grid min-w-0 grid-cols-[minmax(0,var(--chat-width))] grid-rows-[1fr_auto] justify-center overflow-x-hidden outline-none"
        >
          <div
            ref={content}
            role="log"
            aria-label={text.timeline.label}
            aria-busy={timeline.live !== null}
            className="pt-2 pb-4"
            data-slot="timeline-content"
          >
            <div ref={sentinel} aria-hidden className="h-px" />
            {lead}
            {!snapshot.ready ? null : snapshot.older ? (
              <p
                role="status"
                className="px-4 py-3 text-center text-ui-caption text-muted-foreground"
              >
                {text.timeline.loadingOlder}
              </p>
            ) : order.length === 0 && timeline.queue.length === 0 ? (
              <p className="px-4 py-16 text-center text-ui-body text-muted-foreground">
                {text.timeline.empty}
              </p>
            ) : null}
            {blocks.map((block) => (
              <Slot
                key={block.key}
                block={block}
                near={set.has(block.key)}
                height={heightOf(held, block, measure)}
              />
            ))}
            <div ref={spacer} aria-hidden data-slot="timeline-spacer" />
          </div>
          <div
            ref={dock}
            className="sticky bottom-0 z-10 px-4 pt-2 pb-4 [overflow-anchor:none] @max-[30rem]/row:px-2 @max-[30rem]/row:pb-2"
            data-slot="composer-dock"
          >
            <button
              type="button"
              aria-label={text.timeline.latest}
              tabIndex={away ? 0 : -1}
              aria-hidden={!away}
              data-slot="timeline-latest"
              className={cn(
                "absolute bottom-[calc(100%+0.25rem)] left-1/2 grid size-8 -translate-x-1/2 place-items-center rounded-full border border-(--section-edge) bg-popover text-foreground shadow-md transition-[opacity,translate,scale] duration-150 outline-none hover:bg-(--control-hover) focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.96]",
                away ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0",
              )}
              onClick={() => {
                scroller.latest();
              }}
            >
              <ArrowDown className="size-4 stroke-[1.9]" aria-hidden />
            </button>
            {children}
          </div>
        </div>
        {side}
      </div>
    </TimelineContext>
  );
}
