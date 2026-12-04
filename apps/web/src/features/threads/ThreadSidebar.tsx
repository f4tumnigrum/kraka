import { X } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { MenuSurface } from "../../components/ui/menu-surface";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../components/ui/context-menu";
import {
  createDropdownMenuHandle,
  DropdownMenu,
  DropdownMenuContent,
} from "../../components/ui/dropdown-menu";
import { createHoverCardHandle, HoverCard, HoverCardContent } from "../../components/ui/hover-card";
import { useCommandHandlers } from "../../navigation/command-hub";
import { pathOf, type Route } from "../../navigation/route";
import { conversationOfKey, draftOfKey } from "../machines/keyed-pages";
import type { MachineWorld } from "../machines/machine-world";
import { placeWithMachine, type RowMachine, rowMachineOf } from "../machines/row-machine";
import { useKeys } from "../../hooks/use-keys";
import { useReadable } from "../../hooks/use-readable";
import { wallClock } from "../../lib/clock";
import { neighbor } from "../../lib/roving";
import { cn } from "../../lib/utils";
import type { Machine, Platform, Readable } from "../../platform/contract";
import {
  type Layout,
  type ListChange,
  type ListRow,
  type ListThread,
  type Page,
  type SnoozeChoice,
  type ThreadAction,
  type ThreadShelf,
  type ThreadState,
  barrierOf,
  jumpCommands,
  lifecycleChange,
  machineKey,
  moveThread,
  pageKey,
  placeThread,
  shortcutOf,
  snoozedUntil,
  snoozeUntil,
  splitMachineKey,
  threadOffers,
  threadSections,
  toggleShelf,
} from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { barrierText, explain } from "../../shared/i18n/conversations";
import { SidebarFooter } from "../conversations/sidebar/Footer";
import { UsageButton } from "../usage/UsageButton";
import { ListHeader } from "../conversations/sidebar/ListHeader";
import { Tip } from "../conversations/sidebar/Tip";
import { ScopePicker } from "./ScopePicker";
import { ThreadCard } from "./thread-card";
import { RemoveThreadDialog, SnoozeDialog } from "./thread-dialogs";
import { useThreadDrag, type Dropped } from "./thread-drag";
import {
  ThreadMenuItems,
  snoozeEntries,
  threadEntries,
  type ThreadMenuSections,
} from "./thread-menus";
import { DevicesButton } from "../devices/DevicesButton";
import { useRowMotion } from "./thread-motion";
import { useSteadyOrder } from "./thread-order";
import {
  Heading,
  ShelfHead,
  ShelfLink,
  ThreadRow,
  type Moment,
  type Opening,
  type Picking,
  type QuickAction,
} from "./thread-rows";

export type ThreadSidebarHost = Pick<
  Platform,
  "kind" | "keys" | "os" | "language" | "copyText" | "openLink" | "machines"
>;

export interface ThreadSidebarProps {
  readonly platform: ThreadSidebarHost;
  readonly world: MachineWorld;
  readonly local: Machine;
  readonly route: Route;
  readonly layout: Layout;
  readonly hidden: boolean;
  readonly clock?: Readable<number> | null;
  readonly onLayout: (change: (layout: Layout) => Layout) => void;
  readonly onNavigate: (route: Route) => void;
  readonly onOpenTab?: (page: Page, background: boolean) => void;
  readonly onSettings: () => void;
  readonly onUsage: () => void;
}

type Place = "pinned" | "active" | "working" | "snoozed" | "settled" | "other";

interface Shown {
  readonly thread: ListThread;
  readonly state: ThreadState | null;
  readonly needsHuman: boolean;
  readonly place: Place;
}

interface Search {
  readonly query: string;
  readonly threads: readonly ListThread[];
  readonly complete: boolean;
}

interface Order {
  readonly pinned: readonly string[];
  readonly active: readonly string[];
  readonly working: readonly string[];
  readonly snoozed: readonly string[];
  readonly settled: readonly string[];
}

type Undoable = "settle" | "snooze" | "archive";

interface Undone {
  readonly ids: readonly string[];
  readonly kind: Undoable;
  readonly back: ListChange;
}

const bulk: readonly ThreadAction[] = [
  "pin",
  "unpin",
  "snooze",
  "wake",
  "settle",
  "unsettle",
  "archive",
  "unarchive",
];

const stack = "flex flex-col gap-(--sidebar-item-gap)";
const section = `min-w-0 ${stack}`;
const undoFor = 5000;
const readDelay = 250;
const guardFor = 450;
const back: Readonly<Record<Undoable, ListChange>> = {
  settle: { kind: "reopen" },
  snooze: { kind: "wake" },
  archive: { kind: "unarchive" },
};
const quickPlaces: Readonly<Record<Place, readonly ThreadAction[]>> = {
  pinned: ["snooze", "settle"],
  active: ["snooze", "settle"],
  working: [],
  snoozed: ["wake"],
  settled: ["unsettle"],
  other: [],
};

function move(event: KeyboardEvent<HTMLElement>, search: HTMLInputElement | null): void {
  if (!(event.target instanceof HTMLElement) || !event.target.matches("[data-item]")) {
    return;
  }
  const matching = search !== null && event.target.matches("a[data-item]");
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      matching ? "a[data-item]" : "[data-item]:not(:disabled)",
    ),
  ];
  if (
    matching &&
    (event.key === "Escape" || (event.key === "ArrowUp" && items[0] === event.target))
  ) {
    event.preventDefault();
    event.stopPropagation();
    search.focus();
    return;
  }
  const next = neighbor(items, items.indexOf(event.target), event.key);
  if (next !== undefined) {
    event.preventDefault();
    next.focus();
  }
}

function momentOf(thread: ListThread, now: number): Moment {
  const until = snoozedUntil(thread, now);
  if (until !== null) return { kind: "until", at: until };
  const state = thread.lifecycle.state;
  return state.kind === "settled"
    ? { kind: "settled", at: state.at }
    : { kind: "activity", at: thread.lastActivityAt };
}

const ids = (rows: readonly ListRow[]): readonly string[] =>
  rows.map((row) => row.summary.threadId);

export function ThreadSidebar({
  platform,
  world,
  local,
  route,
  layout,
  hidden,
  clock = wallClock,
  onLayout,
  onNavigate,
  onOpenTab,
  onSettings,
  onUsage,
}: ThreadSidebarProps) {
  const text = useText();
  const client = world.threads;
  const list = useReadable(client.state);
  const states = useReadable(world.states);
  const catalogs = useReadable(world.catalogs);
  const connection = useReadable(local.work.connection);
  const catalog = useReadable(local.work.catalog);
  const quotas = useReadable(local.work.quotas);
  const access = useReadable(local.work.projects.access);
  const { language } = useReadable(platform.language);
  const now = useReadable(wallClock);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search | null>(null);
  const [archived, setArchived] = useState<readonly ListThread[] | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ListThread | null>(null);
  const [snoozing, setSnoozing] = useState<ListThread | null>(null);
  const [paging, setPaging] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const [undone, setUndone] = useState<Undone | null>(null);
  const [snoozes] = useState(() => createDropdownMenuHandle<string>());
  const [cards] = useState(() => createHoverCardHandle<string>());
  const [carded, setCarded] = useState(false);
  const [picks, setPicks] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const guard = useRef(0);
  const [lingering, setLingering] = useState(false);
  const keys = useKeys(platform);
  const searchRef = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [seek, setSeek] = useState(0);
  const chosen = useRef<(() => void) | null>(null);
  const searching = query.trim() !== "";
  const { threads: settings } = layout;
  const shelves = useMemo(() => new Set(settings.shelves), [settings.shelves]);

  const projects = useMemo(
    () =>
      new Map(
        catalogs.flatMap(({ machine, catalog: held }) =>
          held.projects.flatMap((project) =>
            project.scratch ? [] : [[machineKey(machine.id, project.id), project.name] as const],
          ),
        ),
      ),
    [catalogs],
  );
  const unfiled = catalogs.some(({ catalog: held }) =>
    held.projects.some((project) => project.scratch),
  );
  const stateOf = (key: string) => {
    const parts = splitMachineKey(key);
    return parts === null ? undefined : states.find((state) => state.machine.id === parts.machine);
  };
  const executorsOf = (key: string) => {
    const parts = splitMachineKey(key);
    return (
      catalogs.find((entry) => entry.machine.id === parts?.machine)?.catalog.executors ??
      catalog.executors
    );
  };
  const scopes = useMemo(
    () => [...projects].sort(([, a], [, b]) => a.localeCompare(b)),
    [projects],
  );
  const scope = settings.scope !== null && projects.has(settings.scope) ? settings.scope : null;
  const within = (thread: ListThread): boolean => scope === null || thread.projectId === scope;

  const [touched, touch] = useReducer((count: number) => count + 1, 0);
  const listed = useMemo(
    () =>
      [...list.rows.map((row) => row.summary), ...list.earlier]
        .map((thread) => `${thread.threadId}:${thread.version}`)
        .join(","),
    [list],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: results are read again whenever a listed thread changes
  useEffect(() => {
    if (!searching) {
      setSearch(null);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      client.search(query).then(
        (found) => {
          if (current) setSearch({ query, ...found });
        },
        (error: unknown) => {
          if (current) setFailure({ error });
        },
      );
    }, readDelay);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [client, query, searching, listed, touched]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: results are read again whenever a listed thread changes
  useEffect(() => {
    if (!layout.archived) {
      setArchived(null);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      client.readArchived().then(
        (threads) => {
          if (current) setArchived(threads);
        },
        (error: unknown) => {
          if (current) setFailure({ error });
        },
      );
    }, readDelay);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [client, layout.archived, listed, touched]);

  const sections = useMemo(() => threadSections(list.rows, now, scope), [list, now, scope]);
  const live = useMemo(
    (): Order => ({
      pinned: ids(sections.pinned),
      active: ids(sections.active),
      working: ids(sections.working),
      snoozed: ids(sections.snoozed),
      settled: ids(sections.settled),
    }),
    [sections],
  );
  const steady = useSteadyOrder(live, results);
  const found = searching ? (search?.threads ?? []).filter(within) : [];
  const stored = layout.archived ? (archived ?? []).filter(within) : [];
  const earlier = list.earlier.filter(within);

  const shown = useMemo(() => {
    const map = new Map<string, Shown>();
    const put = (rows: readonly ListRow[], place: Place) => {
      for (const row of rows)
        map.set(row.summary.threadId, {
          thread: row.summary,
          state: row.state,
          needsHuman: row.needsHuman,
          place,
        });
    };
    put(sections.pinned, "pinned");
    put(sections.active, "active");
    put(sections.working, "working");
    put(sections.snoozed, "snoozed");
    put(sections.settled, "settled");
    const other = (threads: readonly ListThread[]) => {
      for (const thread of threads)
        if (!map.has(thread.threadId))
          map.set(thread.threadId, { thread, state: null, needsHuman: false, place: "other" });
    };
    other(list.earlier);
    other(search?.threads ?? []);
    other(archived ?? []);
    return map;
  }, [sections, list.earlier, search, archived]);

  const order = useMemo((): readonly string[] => {
    if (searching) return found.map((thread) => thread.threadId);
    if (layout.archived) return stored.map((thread) => thread.threadId);
    return [
      ...steady.order.pinned,
      ...steady.order.active,
      ...(shelves.has("working") ? steady.order.working : []),
      ...(shelves.has("snoozed") ? steady.order.snoozed : []),
      ...(shelves.has("settled")
        ? [...steady.order.settled, ...earlier.map((thread) => thread.threadId)]
        : []),
    ].filter((id) => shown.has(id));
  }, [searching, found, layout.archived, stored, steady.order, shelves, earlier, shown]);

  useRowMotion(results, `${order.join(" ")}|${String(searching)}|${String(layout.archived)}`);

  const selected = route.kind === "conversation" ? pageKey(route) : null;
  const opened = selected === null ? undefined : shown.get(selected);
  const newReason = states.some((state) => barrierOf(state.connection, "thread.send") === null)
    ? null
    : barrierText(text, barrierOf(connection, "thread.send"));
  const renamed = renaming !== null && shown.has(renaming) ? renaming : null;
  const named = scope === null && scopes.length + (unfiled ? 1 : 0) > 1;
  const visible = useRef(selected);

  useEffect(() => {
    visible.current = selected;
    if (selected !== null && !hidden) {
      results.current
        ?.querySelector('a[aria-current="page"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [selected, hidden]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the scope widens only when another thread is opened
  useEffect(() => {
    if (scope === null || selected === null) return;
    const row = list.rows.find((candidate) => candidate.summary.threadId === selected);
    if (row !== undefined && row.summary.projectId !== scope) {
      onLayout((current) => ({ ...current, threads: { ...current.threads, scope: null } }));
    }
  }, [selected]);

  useEffect(() => {
    if (seek > 0 && searchRef.current !== null) {
      searchRef.current.focus();
      searchRef.current.select();
    }
  }, [seek]);

  useEffect(() => {
    if (undone === null || lingering) return;
    const timer = setTimeout(() => {
      setUndone(null);
    }, undoFor);
    return () => {
      clearTimeout(timer);
    };
  }, [undone, lingering]);

  const explainError = (error: unknown): string => explain(text, language, error);
  const attempt = (work: Promise<void>): void => {
    steady.release();
    work.then(
      () => {
        setFailure(null);
      },
      (error: unknown) => {
        setFailure({ error });
      },
    );
  };
  const choose = (run: () => void): void => {
    chosen.current = run;
  };
  const settle = (open: boolean): void => {
    if (!open) {
      const run = chosen.current;
      chosen.current = null;
      run?.();
    }
  };

  const pins = sections.pinned.map((row) => row.summary);
  const movable = (place: Place) => !searching && !layout.archived && place === "pinned";
  const drag = useThreadDrag(results, ({ id, from, to }: Dropped): void => {
    const entry = shown.get(id);
    if (entry === undefined) return;
    if (to.kind === "inbox") {
      if (from === "pinned") put([entry.thread], { kind: "unpin" }, null);
      return;
    }
    attempt(
      (async () => {
        for (const placement of placeThread(pins, entry.thread, to.index, true)) {
          await client.change(placement.thread, placement.change);
        }
      })(),
    );
  });
  const rearrange = async (entry: Shown, step: -1 | 1) => {
    for (const placement of moveThread(pins, entry.thread.threadId, step, true)) {
      await client.change(placement.thread, placement.change);
    }
  };
  const picked = useMemo(() => new Set([...picks].filter((id) => shown.has(id))), [picks, shown]);
  const unpick = (): void => {
    anchor.current = null;
    setPicks((current) => (current.size === 0 ? current : new Set()));
  };
  const gather = (id: string, how: Picking): void => {
    setCarded(false);
    if (how === "toggle") {
      anchor.current = id;
      setPicks((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      });
      return;
    }
    const from = anchor.current ?? selected ?? order[0] ?? id;
    const start = order.indexOf(from);
    const end = order.indexOf(id);
    if (start < 0 || end < 0) {
      anchor.current = id;
      setPicks(new Set([id]));
      return;
    }
    anchor.current = from;
    setPicks(new Set(order.slice(Math.min(start, end), Math.max(start, end) + 1)));
  };
  const groupOf = (entry: Shown): readonly Shown[] =>
    picked.size > 1 && picked.has(entry.thread.threadId)
      ? [...picked].flatMap((id) => shown.get(id) ?? [])
      : [entry];
  const open = (id: string, how: Opening) => {
    setCarded(false);
    unpick();
    const page = conversationOfKey(id);
    if (how === "here" || onOpenTab === undefined) {
      onNavigate(page);
    } else {
      onOpenTab(page, true);
    }
  };
  const leave = (gone: readonly string[]): void => {
    const id = visible.current;
    if (id === null || !gone.includes(id)) return;
    const inbox = [...live.pinned, ...live.active];
    const at = inbox.indexOf(id);
    const rest = inbox.filter((other) => !gone.includes(other));
    const next =
      at < 0 ? undefined : (inbox.slice(at).find((other) => rest.includes(other)) ?? rest.at(-1));
    onNavigate(next === undefined ? { kind: "home" } : conversationOfKey(next));
  };
  const focusRow = (id: string): void => {
    requestAnimationFrame(() => {
      results.current
        ?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"] a[data-item]`)
        ?.focus();
    });
  };
  const focused = (): string | null =>
    document.activeElement instanceof Element
      ? (document.activeElement.closest<HTMLElement>("[data-row]")?.dataset["row"] ?? null)
      : null;
  const put = (threads: readonly ListThread[], change: ListChange, kind: Undoable | null): void => {
    const ids = threads.map((thread) => thread.threadId);
    const held = focused();
    const at = held === null ? -1 : order.indexOf(held);
    const next =
      at < 0 || held === null || !ids.includes(held)
        ? null
        : kind === null
          ? held
          : (order.slice(at + 1).find((id) => !ids.includes(id)) ??
            order
              .slice(0, at)
              .reverse()
              .find((id) => !ids.includes(id)) ??
            null);
    attempt(
      (async () => {
        for (const thread of threads) await client.change(thread, change);
        guard.current = performance.now() + guardFor;
        unpick();
        if (next !== null) focusRow(next);
        if (kind === null) return;
        setUndone({ ids, kind, back: back[kind] });
        if (kind !== "archive" || !layout.archived) leave(ids);
      })(),
    );
  };
  const undo = (): void => {
    if (undone === null) return;
    const { ids, back: change } = undone;
    setUndone(null);
    attempt(
      (async () => {
        const rows = client.state.get().rows;
        const stored =
          rows.length === 0 || undone.kind === "archive" ? await client.readArchived() : [];
        for (const id of ids) {
          const known =
            rows.find((row) => row.summary.threadId === id)?.summary ??
            stored.find((thread) => thread.threadId === id);
          if (known !== undefined) await client.change(known, change);
        }
      })(),
    );
  };
  const run = (entry: Shown, action: ThreadAction): void => {
    const { thread } = entry;
    switch (action) {
      case "rename":
        setRenaming(thread.threadId);
        return;
      case "remove":
        setRemoving(thread);
        return;
      case "copyLink":
        attempt(
          platform.copyText(
            new URL(pathOf(conversationOfKey(thread.threadId)), location.href).href,
          ),
        );
        return;
      case "copyId":
        attempt(platform.copyText(splitMachineKey(thread.threadId)?.id ?? thread.threadId));
        return;
      case "moveUp":
      case "moveDown":
        attempt(rearrange(entry, action === "moveUp" ? -1 : 1));
        return;
      default: {
        const change = lifecycleChange(action);
        if (change !== null)
          put(
            groupOf(entry).map((member) => member.thread),
            change,
            action === "settle" || action === "archive" ? action : null,
          );
      }
    }
  };
  const snooze = (entry: Shown, choice: SnoozeChoice | "custom"): void => {
    if (choice === "custom") {
      setSnoozing(entry.thread);
    } else {
      put(
        groupOf(entry).map((member) => member.thread),
        { kind: "snooze", until: snoozeUntil(choice, Date.now()) },
        "snooze",
      );
    }
  };
  const offersOf = (entry: Shown) => {
    const at = pins.findIndex((thread) => thread.threadId === entry.thread.threadId);
    const can = movable(entry.place);
    const owner = stateOf(entry.thread.threadId);
    return threadOffers(entry.thread, entry.state, {
      canSend: owner !== undefined && barrierOf(owner.connection, "thread.send") === null,
      now,
      up: can && at > 0,
      down: can && at >= 0 && at < pins.length - 1,
    });
  };
  const labelOf = (action: ThreadAction, size: number): string =>
    size > 1 ? text.threads.many(text.threads.actions[action], size) : text.threads.actions[action];
  const quickOf = (entry: Shown): readonly QuickAction[] => {
    const wanted = quickPlaces[entry.place];
    if (wanted.length === 0 || searching || layout.archived) return [];
    const group = groupOf(entry);
    return wanted.flatMap((action) =>
      group.every((member) =>
        offersOf(member).some((offer) => offer.action === action && offer.reason === null),
      )
        ? [{ action, label: labelOf(action, group.length) }]
        : [],
    );
  };
  const sectionsFor = (id: string | null): ThreadMenuSections => {
    const entry = id === null ? undefined : shown.get(id);
    if (entry === undefined) return [];
    const group = groupOf(entry);
    if (group.length > 1) {
      const shared = bulk.filter((action) =>
        group.every((member) =>
          offersOf(member).some((offer) => offer.action === action && offer.reason === null),
        ),
      );
      return [
        shared.map((action) => ({
          id: action,
          label: labelOf(action, group.length),
          reason: null,
          destructive: false,
          run: () => {
            choose(() => {
              run(entry, action);
            });
          },
          ...(action === "snooze"
            ? {
                choices: snoozeEntries(text, (choice) => {
                  choose(() => {
                    snooze(entry, choice);
                  });
                }),
              }
            : {}),
        })),
      ];
    }
    const own = threadEntries(
      text,
      offersOf(entry),
      (action) => {
        choose(() => {
          run(entry, action);
        });
      },
      (choice) => {
        choose(() => {
          snooze(entry, choice);
        });
      },
    );
    if (onOpenTab === undefined) return own;
    return [
      [
        {
          id: "open_tab",
          label: text.tabs.open,
          reason: null,
          destructive: false,
          run: () => {
            choose(() => {
              onOpenTab(conversationOfKey(entry.thread.threadId), false);
            });
          },
        },
      ],
      ...own,
    ];
  };
  const snoozesFor = (id: string | undefined): ThreadMenuSections => {
    const entry = id === undefined ? undefined : shown.get(id);
    return entry === undefined
      ? []
      : [
          snoozeEntries(text, (choice) => {
            choose(() => {
              snooze(entry, choice);
            });
          }),
        ];
  };

  const rescope = (next: string | null): void => {
    steady.release();
    onLayout((current) => ({ ...current, threads: { ...current.threads, scope: next } }));
  };
  const reveal = (id: string): void => {
    const entry = shown.get(id);
    if (entry !== undefined && !searching) {
      const shelf: ThreadShelf | null =
        entry.place === "working" || entry.place === "snoozed" || entry.place === "settled"
          ? entry.place
          : null;
      if (shelf !== null && !shelves.has(shelf)) {
        onLayout((current) => ({ ...current, threads: toggleShelf(current.threads, shelf, true) }));
      }
    }
    onNavigate(conversationOfKey(id));
  };
  const step = (by: -1 | 1): void => {
    if (order.length === 0) return;
    const at = selected === null ? -1 : order.indexOf(selected);
    const next =
      at < 0
        ? by === 1
          ? order[0]
          : order.at(-1)
        : order[(at + by + order.length) % order.length];
    if (next !== undefined) reveal(next);
  };
  const waiting = (): void => {
    const all = [...shown.values()].filter((entry) => entry.place !== "other");
    const at = all.findIndex((entry) => entry.thread.threadId === selected);
    const next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((entry) => entry.needsHuman);
    if (next !== undefined) reveal(next.thread.threadId);
  };
  const actOnOpen = (choices: readonly ThreadAction[]): void => {
    if (opened === undefined) return;
    const offer = offersOf(opened).find(
      (item) => choices.includes(item.action) && item.reason === null,
    );
    if (offer !== undefined) run(opened, offer.action);
  };
  useCommandHandlers({
    "list.search": () => {
      setSeek((count) => count + 1);
    },
    "conversation.newInProject": () => {
      onNavigate(
        opened !== undefined
          ? draftOfKey(opened.thread.projectId)
          : route.kind === "draft"
            ? route
            : draftOfKey(scope),
      );
    },
    "conversation.previous": () => {
      step(-1);
    },
    "conversation.next": () => {
      step(1);
    },
    "conversation.attention": waiting,
    ...Object.fromEntries(
      jumpCommands.map((id, index) => [
        id,
        () => {
          const next = order[index];
          if (next !== undefined) reveal(next);
        },
      ]),
    ),
    "conversation.pin": () => {
      actOnOpen(["pin", "unpin"]);
    },
    "conversation.archive": () => {
      actOnOpen(["archive", "unarchive"]);
    },
    "conversation.settle": () => {
      actOnOpen(["settle", "unsettle"]);
    },
  });

  const searchKeys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    if (event.key === "Escape" && query !== "") {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      return;
    }
    if (event.key !== "ArrowDown" && !(searching && event.key === "Enter")) {
      return;
    }
    const first = results.current?.querySelector<HTMLAnchorElement>("a[data-item]");
    if (first) {
      event.preventDefault();
      if (event.key === "Enter") {
        first.click();
      } else {
        first.focus();
      }
    }
  };
  const pick = (event: MouseEvent<HTMLElement>): void => {
    if (!(event.target instanceof Element)) {
      return;
    }
    if (event.target.closest("input, textarea") !== null) {
      event.stopPropagation();
      return;
    }
    const id = event.target.closest<HTMLElement>("[data-row]")?.dataset["row"] ?? null;
    if (id === null || !picked.has(id)) unpick();
    setCarded(false);
    setTarget(id);
  };
  const readEarlier = (): void => {
    setPaging(true);
    client.readEarlier().then(
      () => {
        setPaging(false);
        setFailure(null);
      },
      (error: unknown) => {
        setPaging(false);
        setFailure({ error });
      },
    );
  };
  const rename = (thread: ListThread, next: string | null): void => {
    setRenaming(null);
    focusRow(thread.threadId);
    const title = next?.trim() ?? "";
    if (title !== "" && title !== thread.title) attempt(client.rename(thread, title).then(touch));
  };

  const nameOf = (thread: ListThread): string | null => projects.get(thread.projectId) ?? null;
  const machineOf = (thread: ListThread): RowMachine | null =>
    rowMachineOf(text, states, thread.threadId);
  const placeOf = (thread: ListThread): string | null =>
    placeWithMachine(text, nameOf(thread), machineOf(thread));
  const row = (id: string, slim: boolean) => {
    const entry = shown.get(id);
    if (entry === undefined) return null;
    const name = nameOf(entry.thread);
    const origin =
      (entry.place === "pinned" || entry.place === "active") &&
      !searching &&
      !layout.archived &&
      offersOf(entry).some(
        (offer) => (offer.action === "pin" || offer.action === "unpin") && offer.reason === null,
      )
        ? entry.place
        : null;
    return (
      <ThreadRow
        key={id}
        thread={entry.thread}
        machine={machineOf(entry.thread)}
        state={entry.state}
        needsHuman={entry.needsHuman}
        moment={momentOf(entry.thread, now)}
        project={named ? name : false}
        slim={slim || (!named && (entry.thread.branch ?? null) === null)}
        selected={id === selected}
        picked={picked.has(id)}
        active={menuOpen && target === id}
        renaming={renamed === id}
        drag={origin}
        dragging={drag?.id === id}
        clock={hidden ? null : clock}
        language={language}
        quick={quickOf(entry)}
        snoozes={snoozes}
        cards={cards}
        onQuick={(thread, action) => {
          if (performance.now() >= guard.current) run({ ...entry, thread }, action);
        }}
        onOpen={open}
        onPick={gather}
        onRename={rename}
      />
    );
  };
  const shelf = (
    kind: ThreadShelf,
    label: string,
    count: number | null,
    members: readonly string[],
    extra: ReactNode = null,
  ) => {
    const isOpen = shelves.has(kind);
    const controls = `${listId}-${kind}`;
    const kept = !isOpen && selected !== null && members.includes(selected) ? selected : null;
    return (
      <li key={kind} className={section}>
        <ShelfHead
          label={label}
          count={count}
          open={isOpen}
          controls={controls}
          onToggle={(next) => {
            onLayout((current) => ({
              ...current,
              threads: toggleShelf(current.threads, kind, next),
            }));
          }}
        />
        {isOpen ? (
          <ul id={controls} className={stack}>
            {members.map((id) => row(id, true))}
          </ul>
        ) : kept === null ? null : (
          <ul className={stack}>{row(kept, true)}</ul>
        )}
        {isOpen ? extra : null}
      </li>
    );
  };

  const { pinned, active, working, snoozed, settled } = steady.order;
  const done = settled.length + earlier.length > 0 || list.moreEarlier || list.counts.archived > 0;
  const shelved = working.length + snoozed.length > 0 || done;
  const inbox = pinned.length + active.length;
  const body = searching ? (
    <>
      {search !== null && !search.complete ? (
        <p className="px-2 pb-1 text-ui-caption text-muted-foreground">{text.threads.partial}</p>
      ) : null}
      {search !== null && found.length === 0 ? (
        <p className="px-2 py-(--sidebar-section-gap) text-center text-ui-body font-medium text-foreground/70">
          {text.list.noMatch}
        </p>
      ) : (
        <ul className={stack} aria-label={text.home.title}>
          {found.map((thread) => row(thread.threadId, false))}
        </ul>
      )}
    </>
  ) : layout.archived ? (
    <div className={section}>
      <div className="flex items-center">
        <Heading>{text.threads.archived}</Heading>
        <Tip label={text.list.dismiss}>
          <button
            type="button"
            aria-label={text.list.dismiss}
            className="mr-0.5 grid size-6 shrink-0 place-items-center rounded-sm text-sidebar-foreground/62 sidebar-action outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            onClick={() => {
              onLayout((current) => ({ ...current, archived: false }));
            }}
          >
            <X className="size-3.5 stroke-[1.75]" aria-hidden />
          </button>
        </Tip>
      </div>
      {archived !== null && stored.length === 0 ? (
        <p className="px-2 py-1 text-ui-caption text-muted-foreground">
          {text.threads.archivedEmpty}
        </p>
      ) : (
        <ul className={stack}>{stored.map((thread) => row(thread.threadId, false))}</ul>
      )}
    </div>
  ) : (
    <ul className="flex flex-1 flex-col" aria-label={text.home.title}>
      {active.length === 0 ? null : (
        <li
          className={cn(
            section,
            "rounded-md",
            drag?.from === "pinned" &&
              drag.to?.kind === "inbox" &&
              "ring-1 ring-highlight/60 ring-inset",
          )}
        >
          <ul className={stack}>{active.map((id) => row(id, false))}</ul>
        </li>
      )}
      {inbox > 0 ? null : (
        <li className="flex flex-1 flex-col items-center justify-center gap-1 px-5 py-(--sidebar-section-gap) text-center">
          <p className="text-ui-body font-semibold text-sidebar-foreground">
            {shelved ? text.threads.clear : text.home.nothing}
          </p>
          <p className="text-ui-caption text-sidebar-foreground/62">
            {working.length > 0
              ? text.threads.clearWorking(working.length)
              : text.home.navigationHint}
          </p>
        </li>
      )}
    </ul>
  );
  const pinBlock =
    searching || layout.archived || (pinned.length === 0 && drag?.from !== "active") ? null : (
      <section className="flex min-w-0 flex-col" data-pins="" aria-label={text.list.pinned}>
        <Heading>{text.list.pinned}</Heading>
        {pinned.length === 0 ? (
          <div
            className={cn(
              "h-(--row-pair) rounded-md border border-dashed",
              drag?.to?.kind === "pinned" ? "border-highlight" : "border-sidebar-foreground/20",
            )}
          />
        ) : (
          <ul className={stack}>{pinned.map((id) => row(id, false))}</ul>
        )}
      </section>
    );
  const groups =
    searching || layout.archived || !shelved ? null : (
      <ul className="flex flex-col gap-0.5">
        {working.length === 0
          ? null
          : shelf("working", text.threads.working, working.length, working)}
        {snoozed.length === 0
          ? null
          : shelf("snoozed", text.threads.snoozed, snoozed.length, snoozed)}
        {done
          ? shelf(
              "settled",
              text.threads.settled,
              null,
              [...settled, ...earlier.map((thread) => thread.threadId)],
              <>
                {list.moreEarlier ? (
                  <ShelfLink
                    label={paging ? text.list.loading : text.threads.earlier}
                    disabled={paging}
                    onSelect={readEarlier}
                  />
                ) : null}
                {list.counts.archived > 0 ? (
                  <ShelfLink
                    label={text.threads.showArchived}
                    onSelect={() => {
                      onLayout((current) => ({ ...current, archived: true }));
                    }}
                  />
                ) : null}
              </>,
            )
          : null}
      </ul>
    );

  return (
    <div hidden={hidden} className="flex min-h-0 flex-1 flex-col" data-testid="thread-list">
      <ListHeader
        query={query}
        scope={scope === null ? null : (projects.get(scope) ?? null)}
        scopeControl={
          <ScopePicker
            platform={platform}
            world={world}
            home={local}
            language={language}
            scope={scope}
            onScope={rescope}
            onPending={(machine, project) => {
              onNavigate({ kind: "draft", machine, project });
            }}
          />
        }
        newReason={newReason}
        shortcut={shortcutOf(keys, "conversation.new")}
        searchShortcut={shortcutOf(keys, "list.search")}
        searchRef={searchRef}
        resultsId={listId}
        onQuery={setQuery}
        onSearchKeyDown={searchKeys}
        onNew={() => {
          onNavigate(draftOfKey(scope));
        }}
      />
      {failure === null ? null : (
        <div
          role="alert"
          className="mx-2 mb-2 flex items-start gap-2 rounded-md bg-destructive/10 p-2 text-ui-caption text-destructive"
        >
          <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {text.list.failed(explainError(failure.error))}
          </p>
          <button
            type="button"
            aria-label={text.list.dismiss}
            className="grid size-4 shrink-0 place-items-center rounded-sm sidebar-action outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            onClick={() => {
              setFailure(null);
            }}
          >
            <X className="size-3" aria-hidden />
          </button>
        </div>
      )}
      <ContextMenu onOpenChange={setMenuOpen} onOpenChangeComplete={settle}>
        <ContextMenuTrigger
          id={listId}
          ref={results}
          className={cn("flex min-h-0 flex-1 flex-col", drag !== null && "cursor-grabbing")}
          onContextMenuCapture={pick}
          onKeyDown={(event) => {
            if (event.key === "Escape" && picked.size > 0) {
              event.preventDefault();
              event.stopPropagation();
              unpick();
              return;
            }
            if (event.key === "F2" && event.target instanceof Element) {
              const id = event.target.closest<HTMLElement>("[data-row]")?.dataset["row"];
              const entry = id === undefined ? undefined : shown.get(id);
              if (
                entry !== undefined &&
                offersOf(entry).some((offer) => offer.action === "rename" && offer.reason === null)
              ) {
                event.preventDefault();
                setCarded(false);
                setRenaming(entry.thread.threadId);
              }
              return;
            }
            move(event, searching ? searchRef.current : null);
          }}
          onClick={(event) => {
            if (
              event.target instanceof Element &&
              event.target.closest("[data-row], button, input") === null
            ) {
              unpick();
            }
          }}
          onScrollCapture={() => {
            setCarded(false);
          }}
        >
          {pinBlock === null ? null : (
            <div
              data-scroll="pins"
              className="scrollbar-none relative max-h-[40%] shrink-0 overflow-y-auto px-2 pt-1 pb-1.5"
            >
              {pinBlock}
              {drag === null || drag.line === null ? null : (
                <span
                  className="pointer-events-none absolute right-2 left-2 h-0.5 -translate-y-1/2 rounded-full bg-highlight"
                  style={{ top: drag.line }}
                  aria-hidden
                />
              )}
            </div>
          )}
          <div
            data-scroll="inbox"
            className="scrollbar-none scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pt-0.5 pb-(--sidebar-section-gap)"
          >
            {body}
          </div>
          {groups === null ? null : (
            <div
              data-scroll="shelves"
              className="scrollbar-none max-h-[55%] shrink-0 overflow-y-auto px-2 pb-1"
            >
              {groups}
            </div>
          )}
          <p role="status" className="sr-only">
            {searching && search !== null ? text.list.count(found.length) : ""}
          </p>
        </ContextMenuTrigger>
        <ContextMenuContent
          render={<MenuSurface />}
          className="w-max min-w-[112px]"
          finalFocus={renamed === null}
        >
          {target === null ? null : (
            <ThreadMenuItems kind="context" sections={sectionsFor(target)} />
          )}
        </ContextMenuContent>
      </ContextMenu>
      <HoverCard
        handle={cards}
        open={carded && !menuOpen && drag === null && renamed === null}
        onOpenChange={setCarded}
      >
        {({ payload }) => {
          const entry = payload === undefined ? undefined : shown.get(payload);
          return entry === undefined ? null : (
            <HoverCardContent
              render={<MenuSurface />}
              side="right"
              align="start"
              sideOffset={10}
              alignOffset={0}
              className="w-64"
            >
              <div className="p-2.5">
                <ThreadCard
                  thread={entry.thread}
                  state={entry.state}
                  project={placeOf(entry.thread)}
                  executors={executorsOf(entry.thread.threadId)}
                  language={language}
                />
              </div>
            </HoverCardContent>
          );
        }}
      </HoverCard>
      <DropdownMenu handle={snoozes} onOpenChangeComplete={settle}>
        {({ payload }) => (
          <DropdownMenuContent align="end" sideOffset={3} className="w-max min-w-[112px]">
            <ThreadMenuItems kind="dropdown" sections={snoozesFor(payload)} />
          </DropdownMenuContent>
        )}
      </DropdownMenu>
      <RemoveThreadDialog
        thread={removing}
        onClose={() => {
          setRemoving(null);
        }}
        onConfirm={(thread) => {
          attempt(
            client.remove(thread).then(() => {
              touch();
              if (visible.current === thread.threadId) {
                onNavigate({ kind: "home" });
              }
            }),
          );
        }}
      />
      <SnoozeDialog
        thread={snoozing}
        now={now}
        onClose={() => {
          setSnoozing(null);
        }}
        onConfirm={(thread, until) => {
          const entry = shown.get(thread.threadId);
          put(
            entry === undefined ? [thread] : groupOf(entry).map((member) => member.thread),
            { kind: "snooze", until },
            "snooze",
          );
        }}
      />
      <SidebarFooter
        connection={connection}
        undo={undone === null ? null : { label: text.threads.undone[undone.kind], run: undo }}
        onLinger={setLingering}
        settingsShortcut={shortcutOf(keys, "settings.open")}
        usage={
          <UsageButton catalog={catalog} quotas={quotas} language={language} onOpen={onUsage} />
        }
        devices={(trigger, tip) => (
          <DevicesButton
            trigger={trigger}
            tip={tip}
            client={local.work.devices}
            owner={access.administer}
            language={language}
            place={tip}
            copy={platform.copyText}
            open={platform.openLink}
          />
        )}
        onSettings={onSettings}
      />
    </div>
  );
}
