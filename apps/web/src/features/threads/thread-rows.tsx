import {
  AlarmClock,
  AlarmClockOff,
  BatteryLow,
  Check,
  ChevronRight,
  CircleCheckBig,
  CircleX,
  Hand,
  Hourglass,
  ListTodo,
  MessageCircleQuestionMark,
  TriangleAlert,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { localMachine, splitMachineKey } from "@kraka/interface-core";
import type { CSSProperties, ReactNode } from "react";
import { DropdownMenuTrigger, type DropdownMenuHandle } from "../../components/ui/dropdown-menu";
import { HoverCardTrigger, type HoverCardHandle } from "../../components/ui/hover-card";
import { pathOf } from "../../navigation/route";
import { conversationOfKey } from "../machines/keyed-pages";
import { placeWithMachine, type RowMachine } from "../machines/row-machine";
import { cn } from "../../lib/utils";
import {
  type Language,
  type ListThread,
  type ThreadAction,
  type ThreadState,
  languageTags,
  maxTitle,
} from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { useReadable } from "../../hooks/use-readable";
import type { Readable } from "../../platform/contract";
import { Tip } from "../conversations/sidebar/Tip";
import { RenameField } from "../conversations/sidebar/rows";
import { phrases, timeLabel } from "../../shared/i18n/conversations";

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring/60";
const faint = "text-sidebar-foreground/62";
const rowShape =
  "flex w-full min-w-0 flex-col justify-center rounded-md px-[7px] text-left select-none";
const pairShape = "h-(--row-pair) gap-(--row-pair-gap)";
const slimShape = "h-(--row-slim)";
const lead = "flex h-5 min-w-0 items-baseline gap-2.5";
const sub = "flex h-4 min-w-0 items-center gap-2.5";
const clipped = "min-w-0 truncate";
const quickButton =
  "pointer-events-auto grid h-5 w-[22px] place-items-center rounded-sm text-sidebar-foreground/62 sidebar-action [&_svg]:size-3.5 [&_svg]:stroke-[1.75]";
const revealed =
  "opacity-0 transition-opacity duration-100 group-hover/row:opacity-100 group-has-focus-visible/row:opacity-100 group-has-data-popup-open/row:opacity-100";
const yielding =
  "transition-opacity duration-100 group-hover/row:min-w-(--quick) group-hover/row:opacity-0 group-has-focus-visible/row:min-w-(--quick) group-has-focus-visible/row:opacity-0 group-has-data-popup-open/row:min-w-(--quick) group-has-data-popup-open/row:opacity-0";

export type Opening = "here" | "background";
export type Picking = "toggle" | "range";

type Tone = "you" | "bad" | "new" | "quiet";

interface Mark {
  readonly icon: LucideIcon;
  readonly tone: Tone;
  readonly large?: boolean;
}

type Sweeping = "work" | "preparation";

const marks: Readonly<Record<Exclude<ThreadState, "ready" | Sweeping>, Mark>> = {
  approval: { icon: Hand, tone: "you" },
  answer: { icon: MessageCircleQuestionMark, tone: "you" },
  plan: { icon: ListTodo, tone: "you" },
  check: { icon: CircleCheckBig, tone: "new" },
  failure: { icon: CircleX, tone: "bad" },
  quota: { icon: BatteryLow, tone: "new", large: true },
  unknown: { icon: TriangleAlert, tone: "new" },
  wait: { icon: Hourglass, tone: "quiet" },
};

const held: Mark = { icon: Hand, tone: "you" };

const toneInk: Readonly<Record<Tone, string>> = {
  you: "text-highlight",
  bad: "text-destructive",
  new: "text-sidebar-foreground",
  quiet: faint,
};

export function sweeps(state: ThreadState | null, needsHuman: boolean): boolean {
  return !needsHuman && (state === "work" || state === "preparation");
}

function markOf(state: ThreadState | null, needsHuman: boolean): Mark | null {
  if (state === null || state === "ready") return null;
  if (state === "work" || state === "preparation") return needsHuman ? held : null;
  const mark = marks[state];
  return needsHuman && mark.tone === "quiet" ? held : mark;
}

function inkOf(mark: Mark | null, selected: boolean, sweeping: boolean): string {
  if (sweeping) return "sidebar-busy-title";
  switch (mark?.tone) {
    case "you":
      return "font-semibold text-sidebar-foreground";
    case "new":
    case "bad":
      return "text-sidebar-foreground";
    default:
      return selected ? "text-sidebar-accent-foreground" : "text-muted-foreground";
  }
}

function StateMark({ mark, count }: { readonly mark: Mark; readonly count: number }) {
  const Icon = mark.icon;
  return (
    <span
      className={cn(
        "inline-flex h-4 shrink-0 items-center gap-[5px] self-center text-ui-caption",
        toneInk[mark.tone],
      )}
      aria-hidden
    >
      {count > 1 ? <span className="font-semibold tabular-nums">{count}</span> : null}
      <Icon className={mark.large ? "-mx-px size-4 stroke-[1.55]" : "size-3.5 stroke-[1.75]"} />
    </span>
  );
}

export function ThreadMark({
  state,
  needsHuman,
  count,
}: {
  readonly state: ThreadState | null;
  readonly needsHuman: boolean;
  readonly count: number;
}) {
  const mark = markOf(state, needsHuman);
  return mark === null ? null : <StateMark mark={mark} count={count} />;
}

export type Moment =
  | { readonly kind: "activity"; readonly at: number }
  | { readonly kind: "until"; readonly at: number }
  | { readonly kind: "settled"; readonly at: number };

export function wakeLabel(language: Language, now: number, at: number): string {
  const sameDay = new Date(now).toDateString() === new Date(at).toDateString();
  return new Intl.DateTimeFormat(
    languageTags[language],
    sameDay
      ? { hour: "numeric", minute: "2-digit" }
      : { weekday: "short", hour: "numeric", minute: "2-digit" },
  ).format(at);
}

function MomentLabel({
  clock,
  language,
  moment,
  yields,
}: {
  readonly clock: Readable<number>;
  readonly language: Language;
  readonly moment: Moment;
  readonly yields: boolean;
}) {
  const text = useText();
  const now = useReadable(clock);
  const label =
    moment.kind === "until"
      ? wakeLabel(language, now, moment.at)
      : timeLabel(text, language, now, moment.at);
  return (
    <time
      dateTime={new Date(moment.at).toISOString()}
      title={
        moment.kind === "settled"
          ? text.threads.settledAt(label)
          : moment.kind === "until"
            ? text.threads.until(label)
            : undefined
      }
      className={cn(
        "shrink-0 text-right text-ui-caption whitespace-nowrap tabular-nums",
        faint,
        yields && yielding,
      )}
    >
      {label}
    </time>
  );
}

const tail = 10;

function Where({
  project,
  branch,
}: {
  readonly project: string | null;
  readonly branch: string | null;
}) {
  const split = branch !== null && branch.length > tail * 2;
  return (
    <span className={cn("flex min-w-0 flex-1 items-baseline text-ui-caption", faint)}>
      {project === null ? null : (
        <span className={cn(clipped, branch === null ? "" : "max-w-[55%] shrink-0")}>
          {project}
        </span>
      )}
      {project === null || branch === null ? null : (
        <span className="shrink-0 px-[5px] opacity-55" aria-hidden>
          ·
        </span>
      )}
      {branch === null ? null : (
        <span className={clipped}>{split ? branch.slice(0, -tail) : branch}</span>
      )}
      {split ? <span className="shrink-0 whitespace-nowrap">{branch.slice(-tail)}</span> : null}
    </span>
  );
}

const quickIcons: Partial<Record<ThreadAction, LucideIcon>> = {
  snooze: AlarmClock,
  settle: Check,
  wake: AlarmClockOff,
  unsettle: Undo2,
};

export interface QuickAction {
  readonly action: ThreadAction;
  readonly label: string;
}

export interface ThreadRowProps {
  readonly thread: ListThread;
  readonly machine: RowMachine | null;
  readonly state: ThreadState | null;
  readonly needsHuman: boolean;
  readonly moment: Moment;
  readonly project: string | null | false;
  readonly slim: boolean;
  readonly selected: boolean;
  readonly picked: boolean;
  readonly active: boolean;
  readonly renaming: boolean;
  readonly drag: "pinned" | "active" | null;
  readonly dragging: boolean;
  readonly clock: Readable<number> | null;
  readonly language: Language;
  readonly quick: readonly QuickAction[];
  readonly snoozes: DropdownMenuHandle<string>;
  readonly cards: HoverCardHandle<string>;
  readonly onQuick: (thread: ListThread, action: ThreadAction) => void;
  readonly onOpen: (id: string, how: Opening) => void;
  readonly onPick: (id: string, how: Picking) => void;
  readonly onRename: (thread: ListThread, title: string | null) => void;
}

export function ThreadRow({
  thread,
  machine,
  state,
  needsHuman,
  moment,
  project,
  slim,
  selected,
  picked,
  active,
  renaming,
  drag,
  dragging,
  clock,
  language,
  quick,
  snoozes,
  cards,
  onQuick,
  onOpen,
  onPick,
  onRename,
}: ThreadRowProps) {
  const text = useText();
  const id = thread.threadId;
  const own = splitMachineKey(id) ?? { machine: localMachine, id };
  const mark = markOf(state, needsHuman);
  const title = thread.title === "" ? text.list.untitled : thread.title;
  const told = [
    ...(state === null || state === "ready" ? [] : [text.threads.states[state]]),
    ...(thread.openTodos > 0 ? [text.threads.todos(thread.openTodos)] : []),
  ];
  const branch = thread.branch ?? null;
  const shape = cn(rowShape, slim ? slimShape : pairShape);
  const stateMark = mark === null ? null : <StateMark mark={mark} count={thread.openTodos} />;
  const place =
    project === false
      ? null
      : project === null && branch === null && machine === null
        ? text.list.noProject
        : project;
  const where = slim ? null : (
    <span className={sub}>
      <Where
        project={project === false ? place : placeWithMachine(text, place, machine)}
        branch={branch}
      />
      {stateMark}
    </span>
  );
  if (renaming) {
    return (
      <li data-row={id} data-thread={own.id} data-machine={own.machine}>
        <div className={cn(shape, "bg-(--sidebar-hover)")}>
          <span className="flex h-5 min-w-0 items-center">
            <RenameField
              label={text.list.renameTitle}
              value={thread.title}
              limit={maxTitle}
              className="-ml-1"
              onDone={(next) => {
                onRename(thread, next);
              }}
            />
          </span>
          {where}
        </div>
      </li>
    );
  }
  const offered = quick.length > 0;
  return (
    <li
      className={cn("group/row relative", dragging && "opacity-45")}
      data-row={id}
      data-thread={own.id}
      data-machine={own.machine}
      data-offline={machine?.offline ? "" : undefined}
      data-active={active ? "" : undefined}
      data-drag={drag ?? undefined}
      data-picked={picked ? "" : undefined}
      style={
        offered ? ({ "--quick": `${String(quick.length * 24 - 6)}px` } as CSSProperties) : undefined
      }
    >
      <HoverCardTrigger
        handle={cards}
        payload={id}
        delay={600}
        closeDelay={80}
        href={pathOf(conversationOfKey(id))}
        aria-current={selected ? "page" : undefined}
        draggable={false}
        data-item=""
        className={cn(
          "sidebar-page sidebar-action sidebar-row",
          shape,
          focusRing,
          picked ? "bg-(--sidebar-picked)" : selected && "bg-(--sidebar-selected)",
          (thread.lifecycle.archivedAt !== null || machine?.offline === true) && "opacity-65",
        )}
        onClick={(event) => {
          event.preventDefault();
          if (event.shiftKey) {
            onPick(id, "range");
          } else if (event.metaKey || event.ctrlKey) {
            onPick(id, "toggle");
          } else {
            onOpen(id, "here");
          }
        }}
        onMouseDown={(event) => {
          if (event.button === 1) {
            event.preventDefault();
          }
        }}
        onAuxClick={(event) => {
          if (event.button === 1) {
            event.preventDefault();
            onOpen(id, "background");
          }
        }}
      >
        <span className={lead}>
          <span
            className={cn(
              clipped,
              "flex-1 text-ui-body",
              inkOf(mark, selected, sweeps(state, needsHuman)),
            )}
          >
            {title}
          </span>
          {told.length === 0 ? null : <span className="sr-only">{phrases(language, told)}</span>}
          {slim ? stateMark : null}
          {clock === null ? null : (
            <MomentLabel clock={clock} language={language} moment={moment} yields={offered} />
          )}
        </span>
        {where}
      </HoverCardTrigger>
      {offered ? (
        <span className={cn(shape, "pointer-events-none absolute inset-0")}>
          <span className="flex h-5 items-center justify-end">
            <span className={cn("-mr-1 flex items-center gap-0.5", revealed)}>
              {quick.map(({ action, label }) => {
                const Icon = quickIcons[action] ?? Check;
                return action === "snooze" ? (
                  <Tip key={action} label={label}>
                    <DropdownMenuTrigger
                      handle={snoozes}
                      payload={id}
                      aria-label={label}
                      className={cn(quickButton, focusRing)}
                    >
                      <Icon aria-hidden />
                    </DropdownMenuTrigger>
                  </Tip>
                ) : (
                  <Tip key={action} label={label}>
                    <button
                      type="button"
                      aria-label={label}
                      className={cn(quickButton, focusRing)}
                      onClick={() => {
                        onQuick(thread, action);
                      }}
                    >
                      <Icon aria-hidden />
                    </button>
                  </Tip>
                );
              })}
            </span>
          </span>
          {slim ? null : <span className="h-4" />}
        </span>
      ) : null}
    </li>
  );
}

export function ShelfHead({
  label,
  count,
  open,
  controls,
  onToggle,
}: {
  readonly label: string;
  readonly count: number | null;
  readonly open: boolean;
  readonly controls: string;
  readonly onToggle: (open: boolean) => void;
}) {
  return (
    <button
      type="button"
      data-item=""
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      className={cn(
        "flex h-6 w-full min-w-0 items-center gap-1.5 rounded-md pr-2 pl-[7px] text-left text-ui-caption font-medium select-none",
        faint,
        focusRing,
        "sidebar-action",
      )}
      onClick={() => {
        onToggle(!open);
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          onToggle(event.key === "ArrowRight");
        }
      }}
    >
      <span className={clipped}>{label}</span>
      {count === null ? null : <span className="font-normal tabular-nums">{count}</span>}
      <span className="flex-1" />
      <ChevronRight
        className={cn(
          "size-3 shrink-0 stroke-2 transition-transform duration-150",
          open && "rotate-90",
        )}
        aria-hidden
      />
    </button>
  );
}

export function Heading({ children }: { readonly children: ReactNode }) {
  return (
    <p
      className={cn(
        "flex h-5 w-full min-w-0 items-center pr-2 pl-[7px] text-ui-caption font-medium select-none",
        faint,
      )}
    >
      <span className={clipped}>{children}</span>
    </p>
  );
}

export function ShelfLink({
  label,
  disabled = false,
  onSelect,
}: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      data-item=""
      disabled={disabled}
      className={cn(
        rowShape,
        slimShape,
        focusRing,
        faint,
        "shrink-0 text-ui-caption sidebar-action disabled:pointer-events-none disabled:opacity-60",
      )}
      onClick={onSelect}
    >
      <span className={clipped}>{label}</span>
    </button>
  );
}
