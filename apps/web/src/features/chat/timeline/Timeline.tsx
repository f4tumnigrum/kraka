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
  type Fold,
  type Measure,
  type Outline,
  defaultMeasure,
  estimateHeight,
  rangeAround,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { TimelineContext, useTimelineScope, type TimelineScope } from "./timeline-context";
import { FoldView } from "./FoldView";
import { Scroller } from "./scroller";
import { SectionView } from "./SectionView";
import { useOutline, useSection, type Held } from "./timelines";

const screens = 3;
const topInset = 16;

function sampleOf(held: Held, key: string): string {
  const section = held.store.section(key);
  const part =
    section?.input?.row.data.kind === "user_input" ? section.input.row.data.parts[0] : undefined;
  return part?.text?.text ?? "";
}

function heightOf(held: Held, key: string, fold: Fold | undefined, measure: Measure): number {
  const known = held.heights.get(key);
  if (known !== undefined) {
    return known;
  }
  if (fold !== undefined) {
    return 44;
  }
  const section = held.store.section(key);
  return section === null ? 96 : estimateHeight(section.bulk, sampleOf(held, key), measure);
}

function initialNear(held: Held, outline: Outline): Set<string> {
  const order = outline.order;
  const heights = order.map((key) => heightOf(held, key, outline.folds.get(key), defaultMeasure));
  const anchor = held.anchor === null ? -1 : order.indexOf(held.anchor.key);
  const viewport = typeof window === "undefined" ? 900 : window.innerHeight;
  const range = rangeAround(heights, anchor === -1 ? order.length - 1 : anchor, viewport, screens);
  return new Set(order.slice(range.from, range.to + 1));
}

const Slot = memo(function Slot({
  entry,
  fold,
  near,
  height,
}: {
  readonly entry: string;
  readonly fold: Fold | undefined;
  readonly near: boolean;
  readonly height: number;
}) {
  const scope = useTimelineScope();
  const element = useRef<HTMLDivElement>(null);
  const section = useSection(scope.store, fold === undefined ? entry : "");
  useLayoutEffect(() => {
    const node = element.current;
    return node === null ? undefined : scope.scroller.watch(entry, node);
  }, [scope.scroller, entry]);
  const mounted = near && (fold !== undefined || section !== null);
  return (
    <div
      ref={element}
      data-slot="timeline-section"
      data-key={entry}
      data-mounted={mounted ? "" : undefined}
      className="timeline-section"
      style={
        mounted
          ? { containIntrinsicBlockSize: `auto ${String(height)}px` }
          : { height: `${String(height)}px` }
      }
    >
      {!mounted ? null : fold !== undefined ? (
        <FoldView entry={entry} fold={fold} />
      ) : section === null ? null : (
        <SectionView section={section} />
      )}
    </div>
  );
});

export function Timeline({
  id,
  platform,
  held,
  observed,
  children,
}: {
  readonly id: string;
  readonly platform: Pick<Platform, "language" | "openLink" | "copyText">;
  readonly held: Held;
  readonly observed: boolean;
  readonly children: ReactNode;
}) {
  const text = useText();
  const { language } = useReadable(platform.language);
  const outline = useOutline(held.store);
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const [measure, setMeasure] = useState<Measure>(defaultMeasure);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const near = useRef<Set<string> | null>(null);
  near.current ??= initialNear(held, outline);
  const paging = useRef(false);
  const older = useRef(outline.older);
  older.current = outline.older;

  const page = useCallback((): void => {
    if (paging.current || !older.current || held.feed === null) {
      return;
    }
    paging.current = true;
    held.feed.older().then(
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

  const order = outline.order;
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
    if (outline.older && scroller.nearTop()) {
      page();
    }
  }, [outline.older, order, scroller, page]);

  const scope = useMemo<TimelineScope>(
    () => ({
      id,
      platform,
      held,
      store: held.store,
      scroller,
      language,
      observed,
      near: (key) => near.current?.has(key) === true,
    }),
    [id, platform, held, scroller, language, observed],
  );

  return (
    <TimelineContext value={scope}>
      <div
        ref={viewport}
        tabIndex={0}
        data-testid="conversation"
        data-slot="timeline-viewport"
        className="page-viewport timeline-viewport relative grid grid-cols-[minmax(0,var(--chat-width))] grid-rows-[1fr_auto] justify-center overflow-x-hidden outline-none"
      >
        <div
          ref={content}
          role="log"
          aria-label={text.timeline.label}
          aria-busy={outline.running !== null}
          className="pt-2 pb-4"
          data-slot="timeline-content"
        >
          <div ref={sentinel} aria-hidden className="h-px" />
          {!outline.ready ? null : outline.older ? (
            <p
              role="status"
              className="px-4 py-3 text-center text-ui-caption text-muted-foreground"
            >
              {text.timeline.loadingOlder}
            </p>
          ) : order.length === 0 ? (
            <p className="px-4 py-16 text-center text-ui-body text-muted-foreground">
              {text.timeline.empty}
            </p>
          ) : null}
          {order.map((entry) => {
            const fold = outline.folds.get(entry);
            return (
              <Slot
                key={entry}
                entry={entry}
                fold={fold}
                near={set.has(entry)}
                height={heightOf(held, entry, fold, measure)}
              />
            );
          })}
          <div ref={spacer} aria-hidden data-slot="timeline-spacer" />
        </div>
        <div
          ref={dock}
          className="sticky bottom-0 z-10 px-4 pt-2 pb-4 [overflow-anchor:none]"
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
    </TimelineContext>
  );
}
