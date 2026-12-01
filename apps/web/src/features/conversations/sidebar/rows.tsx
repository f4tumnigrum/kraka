import { ChevronRight, Ellipsis, GitBranch, GitBranchPlus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DropdownMenuTrigger, type DropdownMenuHandle } from "../../../components/ui/dropdown-menu";
import { HoverCardTrigger, type HoverCardHandle } from "../../../components/ui/hover-card";
import { pathOf } from "../../../navigation/route";
import { cn } from "../../../lib/utils";
import {
  type Entry,
  type Group,
  type Language,
  graveMark,
  maxLabel,
  maxTitle,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useReadable } from "../../../hooks/use-readable";
import type { Readable } from "../../../platform/contract";
import { signalInk } from "./state";
import { Tip } from "./Tip";
import type { Target } from "./menus";
import { phrases, timeLabel, titleOf } from "../../../shared/i18n/conversations";

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring/60";
const rowShape =
  "flex w-full min-w-0 flex-col justify-center gap-0.5 rounded-md px-2 text-left text-ui-body select-none";
const rowTall = "min-h-(--row-tall) py-0.5";
const rowShort = "h-(--row-thread)";
const headShape =
  "flex h-(--row) w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-ui-body font-medium text-sidebar-foreground/90 select-none";
const actionButton =
  "grid size-6 place-items-center rounded-sm text-sidebar-foreground/60 sidebar-action aria-disabled:opacity-40 [&_svg]:size-3.5";
const revealed = "transition-opacity duration-100";
const renameInput =
  "min-h-(--type-ui-body-line-height) min-w-0 flex-1 rounded-sm bg-sidebar px-1 text-sidebar-foreground ring-1 ring-sidebar-ring outline-none select-text";

function BranchName({ branch }: { readonly branch: string }) {
  const slash = branch.lastIndexOf("/");
  return (
    <>
      <span className="sr-only">{branch}</span>
      <bdi aria-hidden className="flex min-w-0 items-baseline font-mono">
        {slash < 0 ? null : (
          <span className="flex min-w-0 overflow-hidden">
            <span className="truncate">{branch.slice(0, slash)}</span>/
          </span>
        )}
        <span className="max-w-full shrink-0 truncate">{branch.slice(slash + 1)}</span>
      </bdi>
    </>
  );
}

export function RenameField({
  label,
  value,
  limit,
  className,
  onDone,
}: {
  readonly label: string;
  readonly value: string;
  readonly limit: number;
  readonly className?: string;
  readonly onDone: (next: string | null) => void;
}) {
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const settle = (next: string | null): void => {
    if (!settled.current) {
      settled.current = true;
      onDone(next);
    }
  };
  return (
    <input
      ref={input}
      value={draft}
      maxLength={limit}
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      className={cn(renameInput, className)}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          settle(draft);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          settle(null);
        }
      }}
      onBlur={() => {
        settle(draft);
      }}
    />
  );
}

export type Opening = "here" | "background" | "front";

function openingOf(event: {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
}): Opening {
  if (!event.metaKey && !event.ctrlKey) {
    return "here";
  }
  return event.shiftKey ? "front" : "background";
}

function ActivityTime({
  clock,
  language,
  timestamp,
}: {
  readonly clock: Readable<number>;
  readonly language: Language;
  readonly timestamp: number;
}) {
  const text = useText();
  const now = useReadable(clock);
  return (
    <time
      dateTime={new Date(timestamp).toISOString()}
      className="min-w-10 shrink-0 text-right text-ui-caption whitespace-nowrap text-muted-foreground tabular-nums transition-opacity duration-100 group-hover/row:opacity-0 group-has-focus-visible/row:opacity-0 group-has-data-popup-open/row:opacity-0"
    >
      {timeLabel(text, language, now, timestamp)}
    </time>
  );
}

export interface ConversationRowProps {
  readonly entry: Entry;
  readonly selected: boolean;
  readonly active: boolean;
  readonly named: boolean;
  readonly renaming: boolean;
  readonly clock: Readable<number> | null;
  readonly language: Language;
  readonly card: HoverCardHandle<string>;
  readonly menu: DropdownMenuHandle<Target>;
  readonly onOpen: (id: string, how: Opening) => void;
  readonly onPeek: (id: string, clipped: boolean) => void;
  readonly onRename: (id: string, title: string | null) => void;
}

export function ConversationRow({
  entry,
  selected,
  active,
  named,
  renaming,
  clock,
  language,
  card,
  menu,
  onOpen,
  onPeek,
  onRename,
}: ConversationRowProps) {
  const text = useText();
  const heading = useRef<HTMLSpanElement>(null);
  const { conversation, state, signal, blocked, place, marks } = entry;
  const quietInk = selected ? "text-sidebar-accent-foreground" : "text-muted-foreground";
  const ink =
    signal === null
      ? quietInk
      : signal === "asks" && state === "done"
        ? "font-medium text-sidebar-foreground"
        : signalInk[signal];
  const id = conversation.conv_id;
  const title = titleOf(text, conversation);
  const project = named ? (entry.project ?? text.list.noProject) : null;
  const branch = place?.branch ?? null;
  const Branch = place?.role === "worktree" ? GitBranchPlus : GitBranch;
  const told = blocked
    ? [
        text.list.blocked,
        ...marks
          .filter((mark) => graveMark(mark.kind))
          .map((mark) => text.list.mark(mark.kind, mark.count)),
      ]
    : state === null
      ? []
      : [text.list.states[state]];
  const tall = project !== null || branch !== null;
  const shape = cn(rowShape, tall ? rowTall : rowShort);
  const where = tall ? (
    <span className="flex min-w-0 items-baseline gap-2 text-ui-caption text-muted-foreground">
      {branch === null ? null : (
        <span className="flex min-w-0 items-baseline gap-1.5" data-place={place?.role}>
          <Branch className="size-3 shrink-0 self-center stroke-[1.75] opacity-80" aria-hidden />
          {place?.role === "worktree" ? (
            <span className="sr-only">{text.list.worktree}</span>
          ) : null}
          <BranchName branch={branch} />
        </span>
      )}
      {project === null ? null : (
        <span className={cn("truncate", branch !== null && "ml-auto max-w-[35%] shrink-0")}>
          {project}
        </span>
      )}
    </span>
  ) : null;
  const peek = (): void => {
    const element = heading.current;
    const viewport = element?.parentElement;
    if (!element || !viewport) {
      return;
    }
    const overflow = element.scrollWidth - viewport.clientWidth;
    if (overflow > 0) {
      element.style.setProperty(
        "--title-pan-duration",
        `${String(Math.max(400, overflow * 22))}ms`,
      );
    }
    element.toggleAttribute("data-overflow", overflow > 0);
    onPeek(id, overflow > 0);
  };
  if (renaming) {
    return (
      <li data-conversation={id}>
        <div className={cn(shape, "bg-(--sidebar-hover)")}>
          <span className="flex min-w-0 items-center gap-2">
            <RenameField
              label={text.list.renameTitle}
              value={conversation.title ?? ""}
              limit={maxTitle}
              className="-ml-1"
              onDone={(next) => {
                onRename(id, next);
              }}
            />
          </span>
          {where}
        </div>
      </li>
    );
  }
  return (
    <li
      className="group/row relative"
      data-conversation={id}
      data-active={active ? "" : undefined}
      onPointerEnter={peek}
      onFocus={peek}
    >
      <HoverCardTrigger
        handle={card}
        payload={id}
        delay={600}
        closeDelay={160}
        href={pathOf({ kind: "conversation", id })}
        aria-current={selected ? "page" : undefined}
        data-item=""
        className={cn(
          "sidebar-page sidebar-action sidebar-row",
          shape,
          focusRing,
          selected && "bg-(--sidebar-selected)",
          conversation.archived && "opacity-65",
        )}
        onClick={(event) => {
          event.preventDefault();
          onOpen(id, openingOf(event));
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
        <span className="flex min-w-0 items-center gap-2">
          <span className="sidebar-title-viewport flex min-w-0 flex-1 overflow-hidden">
            <span
              ref={heading}
              data-signal={signal ?? undefined}
              className={cn("min-w-0 truncate", ink)}
            >
              {title}
            </span>
            {told.length === 0 ? null : <span className="sr-only">{phrases(language, told)}</span>}
          </span>
          {clock !== null && (
            <ActivityTime
              clock={clock}
              language={language}
              timestamp={conversation.last_activity_ts_ms}
            />
          )}
        </span>
        {where}
      </HoverCardTrigger>
      <span
        className={cn(
          "pointer-events-none absolute inset-y-0 right-1 flex flex-col justify-center gap-(--sidebar-item-gap)",
          tall && "py-0.5",
        )}
      >
        <span className="flex h-(--type-ui-body-line-height) items-center">
          <Tip label={text.list.more}>
            <DropdownMenuTrigger
              handle={menu}
              payload={{ kind: "conversation", id }}
              aria-label={text.list.more}
              className={cn(
                actionButton,
                focusRing,
                revealed,
                "pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-focus-visible/row:pointer-events-auto group-has-focus-visible/row:opacity-100 data-popup-open:pointer-events-auto data-popup-open:opacity-100",
              )}
            >
              <Ellipsis aria-hidden />
            </DropdownMenuTrigger>
          </Tip>
        </span>
        {tall ? <span className="h-(--type-ui-caption-line-height)" /> : null}
      </span>
    </li>
  );
}

export interface GroupHeadProps {
  readonly group: Group;
  readonly name: string;
  readonly open: boolean;
  readonly active: boolean;
  readonly renaming: boolean;
  readonly controls: string;
  readonly newReason: string | null;
  readonly menu: DropdownMenuHandle<Target>;
  readonly onToggle: (key: string, open: boolean) => void;
  readonly onNew: (key: string) => void;
  readonly onRename: (key: string, label: string | null) => void;
}

export function GroupHead({
  group,
  name,
  open,
  active,
  renaming,
  controls,
  newReason,
  menu,
  onToggle,
  onNew,
  onRename,
}: GroupHeadProps) {
  const text = useText();
  const empty = group.entries.length === 0;
  const blocked = empty && newReason !== null;
  const actions = (empty ? 0 : 1) + (group.project === null ? 0 : 1);
  const told = open ? null : group.signal;
  const Lead = empty ? Plus : ChevronRight;
  const slot = (
    <span className="grid size-4 shrink-0 place-items-center" aria-hidden>
      <Lead
        className={cn(
          "size-3 stroke-[1.75] text-muted-foreground transition-transform duration-150",
          !empty && open && "rotate-90",
        )}
      />
    </span>
  );
  if (renaming) {
    return (
      <div className={cn(headShape, "bg-(--sidebar-hover)")} data-project={group.key}>
        <RenameField
          label={text.list.renameProject}
          value={name}
          limit={maxLabel}
          className="-ml-1"
          onDone={(next) => {
            onRename(group.key, next);
          }}
        />
        {slot}
      </div>
    );
  }
  const head = (
    <button
      type="button"
      data-item=""
      aria-expanded={empty ? undefined : open}
      aria-controls={empty || !open ? undefined : controls}
      aria-label={empty ? text.list.newIn(name) : undefined}
      aria-disabled={blocked || undefined}
      className={cn(
        headShape,
        focusRing,
        "sidebar-action sidebar-row aria-disabled:opacity-40",
        group.scratch && "font-normal",
      )}
      onClick={() => {
        if (!empty) {
          onToggle(group.key, !open);
        } else if (!blocked) {
          onNew(group.key);
        }
      }}
      onKeyDown={(event) => {
        if (!empty && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
          event.preventDefault();
          onToggle(group.key, event.key === "ArrowRight");
        }
      }}
    >
      <span className="flex min-w-0 flex-1">
        <span
          data-signal={told ?? undefined}
          className={cn("min-w-0 truncate", told === null ? null : signalInk[told])}
        >
          {name}
        </span>
        {told === null ? null : <span className="sr-only">{text.list.signals[told]}</span>}
      </span>
      {open || empty ? null : (
        <span className="sr-only">{text.list.count(group.entries.length)}</span>
      )}
      {actions === 0 ? null : (
        <span className={cn("shrink-0", actions === 1 ? "w-6" : "w-13")} aria-hidden />
      )}
      {slot}
    </button>
  );
  return (
    <div
      className="group/head relative"
      data-project={group.key}
      data-active={active ? "" : undefined}
    >
      {empty ? (
        <Tip label={newReason ?? text.list.newIn(name)} described={blocked}>
          {head}
        </Tip>
      ) : (
        head
      )}
      <span
        className={cn(
          revealed,
          "pointer-events-none absolute top-1/2 right-6 flex -translate-y-1/2 items-center gap-1 opacity-0 group-hover/head:pointer-events-auto group-hover/head:opacity-100 group-has-focus-visible/head:pointer-events-auto group-has-focus-visible/head:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100",
        )}
      >
        {empty ? null : (
          <Tip label={newReason ?? text.list.newIn(name)} described={newReason !== null}>
            <button
              type="button"
              aria-label={text.list.newIn(name)}
              aria-disabled={newReason !== null || undefined}
              className={cn(actionButton, focusRing)}
              onClick={() => {
                if (newReason === null) {
                  onNew(group.key);
                }
              }}
            >
              <Plus aria-hidden />
            </button>
          </Tip>
        )}
        {group.project === null ? null : (
          <Tip label={text.list.more}>
            <DropdownMenuTrigger
              handle={menu}
              payload={{ kind: "project", key: group.key }}
              aria-label={text.list.more}
              className={cn(actionButton, focusRing)}
            >
              <Ellipsis aria-hidden />
            </DropdownMenuTrigger>
          </Tip>
        )}
      </span>
    </div>
  );
}

export function Heading({ children }: { readonly children: ReactNode }) {
  return (
    <p className="flex h-6 w-full min-w-0 items-center px-2 text-ui-caption font-medium text-muted-foreground select-none">
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </p>
  );
}
