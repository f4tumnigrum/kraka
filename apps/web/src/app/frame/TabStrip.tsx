import { Plus, X } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import { RenameField } from "../../features/conversations/sidebar/rows";
import { restingInk } from "../../features/conversations/sidebar/state";
import { RemoveThreadDialog, SnoozeDialog } from "../../features/threads/thread-dialogs";
import {
  ThreadMenuItems,
  threadEntries,
  type ThreadMenuEntry,
  type ThreadMenuSections,
} from "../../features/threads/thread-menus";
import { ThreadMark, sweeps } from "../../features/threads/thread-rows";
import { explain, phrases } from "../../shared/i18n/conversations";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { useReadable } from "../../hooks/use-readable";
import { wallClock } from "../../lib/clock";
import { cn } from "../../lib/utils";
import { pathOf } from "../../navigation/route";
import type { Platform } from "../../platform/contract";
import { conversationOfKey } from "../../features/machines/keyed-pages";
import type { MachineWorld } from "../../features/machines/machine-world";
import { placeWithMachine, rowMachineOf } from "../../features/machines/row-machine";
import {
  type Keys,
  type ListThread,
  type SnoozeChoice,
  type Tab,
  type Tabs,
  type Text,
  type ThreadAction,
  type ThreadState,
  barrierOf,
  lifecycleChange,
  machineKey,
  pageKey,
  splitMachineKey,
  maxTitle,
  shortcutOf,
  snoozeUntil,
  threadOffers,
} from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { TitleButton } from "./TitleButton";

type TabsHost = Pick<Platform, "copyText" | "language">;

interface Entry {
  readonly thread: ListThread;
  readonly state: ThreadState | null;
  readonly needsHuman: boolean;
}
export const tabPanel = "tab-panel";

export function tabId(key: string): string {
  return `tab-${key}`;
}

export interface TabStripProps {
  readonly platform: TabsHost;
  readonly world: MachineWorld;
  readonly tabs: Tabs;
  readonly keys: Keys;
  readonly onSelect: (key: string) => void;
  readonly onClose: (key: string) => void;
  readonly onCloseOthers: (key: string) => void;
  readonly onCloseAfter: (key: string) => void;
  readonly onNew: () => void;
  readonly onMove: (key: string, index: number) => void;
}

interface Dragging {
  readonly key: string;
  readonly x: number;
  moved: boolean;
}

function labelOf(text: Text, tab: Tab, entry: Entry | undefined): string {
  switch (tab.page.kind) {
    case "home":
    case "draft":
      return text.home.newConversation;
    case "conversation":
      return entry === undefined || entry.thread.title === ""
        ? text.list.untitled
        : entry.thread.title;
  }
}

function plain(id: string, label: string, run: () => void): ThreadMenuEntry {
  return { id, label, reason: null, destructive: false, run };
}

export function TabStrip({
  platform,
  world,
  tabs,
  keys,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseAfter,
  onNew,
  onMove,
}: TabStripProps) {
  const text = useText();
  const client = world.threads;
  const threads = useReadable(client.state);
  const catalogs = useReadable(world.catalogs);
  const states = useReadable(world.states);
  const canSendOn = (key: string): boolean => {
    const parts = splitMachineKey(key);
    const owner = states.find((state) => state.machine.id === parts?.machine);
    return owner !== undefined && barrierOf(owner.connection, "thread.send") === null;
  };
  const { language } = useReadable(platform.language);
  const now = useReadable(wallClock);
  const [stored, setStored] = useState<readonly ListThread[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ListThread | null>(null);
  const [snoozing, setSnoozing] = useState<ListThread | null>(null);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const chosen = useRef<(() => void) | null>(null);
  const dragging = useRef<Dragging | null>(null);
  const live = useRef({ tabs, onMove });
  useEffect(() => {
    live.current = { tabs, onMove };
  }, [tabs, onMove]);

  const entries = useMemo(() => {
    const map = new Map<string, Entry>();
    for (const thread of stored)
      map.set(thread.threadId, { thread, state: null, needsHuman: false });
    for (const thread of threads.earlier)
      map.set(thread.threadId, { thread, state: null, needsHuman: false });
    for (const row of threads.rows)
      map.set(row.summary.threadId, {
        thread: row.summary,
        state: row.state,
        needsHuman: row.needsHuman,
      });
    return map;
  }, [threads, stored]);
  const entryOf = (tab: Tab): Entry | undefined =>
    tab.page.kind === "conversation" ? entries.get(pageKey(tab.page) ?? "") : undefined;
  const missing = tabs.list.some((tab) => {
    if (tab.page.kind !== "conversation") return false;
    const id = pageKey(tab.page);
    return (
      !threads.rows.some((row) => row.summary.threadId === id) &&
      !threads.earlier.some((thread) => thread.threadId === id)
    );
  });
  const projects = useMemo(
    () =>
      new Map(
        catalogs.flatMap(({ machine, catalog }) =>
          catalog.projects.flatMap((project) =>
            project.scratch ? [] : [[machineKey(machine.id, project.id), project.name] as const],
          ),
        ),
      ),
    [catalogs],
  );
  const whereOf = (entry: Entry | undefined): string | null => {
    if (entry === undefined) {
      return null;
    }
    const machine = rowMachineOf(text, states, entry.thread.threadId);
    const project = projects.get(entry.thread.projectId) ?? null;
    const parts = [
      machine === null && project === null ? null : placeWithMachine(text, project, machine),
      entry.thread.branch ?? null,
    ].filter((part) => part !== null && part !== "");
    return parts.length === 0 ? null : parts.join(" · ");
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the stored threads are read again whenever the list changes
  useEffect(() => {
    if (!missing) {
      setStored((current) => (current.length === 0 ? current : []));
      return;
    }
    let current = true;
    client.readArchived().then(
      (found) => {
        if (current) setStored(found);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client, missing, threads]);

  useEffect(() => {
    const element = list.current?.querySelector<HTMLElement>(`[data-tab="${tabs.active}"]`);
    element?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (list.current?.contains(document.activeElement) === true) {
      element?.querySelector<HTMLElement>("[role=tab]")?.focus();
    }
  }, [tabs.active]);

  useEffect(() => {
    if (failure === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      setFailure(null);
    }, 6000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [failure]);

  useEffect(() => {
    const move = (event: globalThis.PointerEvent): void => {
      const drag = dragging.current;
      const element = list.current;
      if (drag === null || element === null) {
        return;
      }
      if (!drag.moved && Math.abs(event.clientX - drag.x) < 5) {
        return;
      }
      if (!drag.moved) {
        drag.moved = true;
        setDragged(drag.key);
      }
      const { tabs: current, onMove: reorder } = live.current;
      const others = [...element.querySelectorAll<HTMLElement>("[data-tab]")].filter(
        (node) => node.dataset["tab"] !== drag.key,
      );
      const index = others.filter((node) => {
        const box = node.getBoundingClientRect();
        return event.clientX > box.left + box.width / 2;
      }).length;
      if (current.list[index]?.key !== drag.key) {
        reorder(drag.key, index);
      }
    };
    const end = (): void => {
      if (dragging.current !== null) {
        dragging.current = null;
        setDragged(null);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, []);

  const attempt = (work: Promise<void>): void => {
    setFailure(null);
    work.catch((error: unknown) => {
      setFailure({ error });
    });
  };
  const runThread = (tab: Tab, entry: Entry, action: ThreadAction): void => {
    const { thread } = entry;
    switch (action) {
      case "rename":
        setRenaming(tab.key);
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
      default: {
        const change = lifecycleChange(action);
        if (change !== null) attempt(client.change(thread, change));
      }
    }
  };
  const snooze = (entry: Entry, choice: SnoozeChoice | "custom"): void => {
    if (choice === "custom") {
      setSnoozing(entry.thread);
    } else {
      attempt(
        client.change(entry.thread, { kind: "snooze", until: snoozeUntil(choice, Date.now()) }),
      );
    }
  };
  const rename = (tab: Tab, next: string | null): void => {
    setRenaming(null);
    const thread = entryOf(tab)?.thread;
    const title = next?.trim() ?? "";
    if (thread !== undefined && title !== "" && title !== thread.title) {
      attempt(client.rename(thread, title));
    }
    window.requestAnimationFrame(() => {
      list.current?.querySelector<HTMLElement>(`#${tabId(tab.key)}`)?.focus();
    });
  };
  const startRename = (tab: Tab): void => {
    if (entryOf(tab) !== undefined) {
      setRenaming(tab.key);
    }
  };

  const later = (run: () => void) => () => {
    chosen.current = run;
  };
  const settle = (open: boolean): void => {
    if (!open) {
      const run = chosen.current;
      chosen.current = null;
      run?.();
    }
  };
  const sectionsFor = (key: string | null): ThreadMenuSections => {
    const tab = tabs.list.find((known) => known.key === key);
    if (tab === undefined) {
      return [];
    }
    const at = tabs.list.indexOf(tab);
    const entry = entryOf(tab);
    const own =
      entry === undefined
        ? []
        : threadEntries(
            text,
            threadOffers(entry.thread, entry.state, {
              canSend: canSendOn(entry.thread.threadId),
              now,
              up: false,
              down: false,
            }),
            (action) => {
              chosen.current = () => {
                runThread(tab, entry, action);
              };
            },
            (choice) => {
              chosen.current = () => {
                snooze(entry, choice);
              };
            },
          );
    const closing = [
      plain(
        "tab.close",
        text.commands["tab.close"],
        later(() => {
          onClose(tab.key);
        }),
      ),
      ...(tabs.list.length > 1
        ? [
            plain(
              "tab.others",
              text.tabs.closeOthers,
              later(() => {
                onCloseOthers(tab.key);
              }),
            ),
          ]
        : []),
      ...(at < tabs.list.length - 1
        ? [
            plain(
              "tab.after",
              text.tabs.closeAfter,
              later(() => {
                onCloseAfter(tab.key);
              }),
            ),
          ]
        : []),
    ];
    return [...own, closing];
  };

  const pick = (event: MouseEvent<HTMLElement>): void => {
    const element =
      event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tab]") : null;
    if (element === null || event.target instanceof HTMLInputElement) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    setTarget(element.dataset["tab"] ?? null);
  };
  const press = (event: PointerEvent<HTMLElement>, tab: Tab): void => {
    if (event.button !== 0 || renaming === tab.key) {
      return;
    }
    dragging.current = { key: tab.key, x: event.clientX, moved: false };
    onSelect(tab.key);
  };
  const keyDown = (event: KeyboardEvent<HTMLElement>, tab: Tab): void => {
    const at = tabs.list.indexOf(tab);
    const step = (to: number): void => {
      const next = tabs.list[(to + tabs.list.length) % tabs.list.length];
      if (next !== undefined) {
        event.preventDefault();
        onSelect(next.key);
      }
    };
    switch (event.key) {
      case "ArrowLeft":
        step(at - 1);
        return;
      case "ArrowRight":
        step(at + 1);
        return;
      case "Home":
        step(0);
        return;
      case "End":
        step(tabs.list.length - 1);
        return;
      case "F2":
        event.preventDefault();
        startRename(tab);
        return;
    }
  };
  const wheel = (event: WheelEvent<HTMLElement>): void => {
    const element = list.current;
    if (element !== null && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      element.scrollLeft += event.deltaY;
    }
  };

  return (
    <div className="flex min-w-0 flex-1 gap-1 self-stretch" data-tabs="">
      <ContextMenu onOpenChangeComplete={settle}>
        <ContextMenuTrigger
          ref={list}
          role="tablist"
          aria-label={text.tabs.label}
          className="scrollbar-none relative z-10 -mb-[2px] ml-(--tabs-lead,-0.5rem) flex min-w-0 shrink overflow-x-auto pr-2"
          onContextMenuCapture={pick}
          onWheel={wheel}
        >
          {tabs.list.map((tab) => {
            const entry = entryOf(tab);
            const label = labelOf(text, tab, entry);
            const where = whereOf(entry);
            const active = tab.key === tabs.active;
            const told =
              entry === undefined
                ? []
                : [
                    ...(entry.state === null || entry.state === "ready"
                      ? []
                      : [text.threads.states[entry.state]]),
                    ...(entry.thread.openTodos > 0
                      ? [text.threads.todos(entry.thread.openTodos)]
                      : []),
                  ];
            return (
              <div
                key={tab.key}
                data-tab={tab.key}
                data-active={active ? "" : undefined}
                data-dragged={dragged === tab.key ? "" : undefined}
                className="tab group/tab relative flex w-56 min-w-24 shrink items-center data-active:min-w-40"
              >
                <span className="tab-separator" aria-hidden />
                {renaming === tab.key ? (
                  <RenameField
                    label={text.list.renameTitle}
                    value={entry?.thread.title ?? ""}
                    limit={maxTitle}
                    className="relative mx-2 mb-[3px] h-6 text-ui-body"
                    onDone={(next) => {
                      rename(tab, next);
                    }}
                  />
                ) : (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          role="tab"
                          id={tabId(tab.key)}
                          aria-selected={active}
                          aria-controls={active ? tabPanel : undefined}
                          tabIndex={active ? 0 : -1}
                          className="relative flex h-full w-full min-w-0 items-center gap-1.5 rounded-t-[calc(var(--radius)-1px)] pr-2.5 pb-[3px] pl-[11px] text-left text-ui-body outline-none select-none group-data-active/tab:pr-8 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
                          onPointerDown={(event) => {
                            press(event, tab);
                          }}
                          onClick={() => {
                            onSelect(tab.key);
                          }}
                          onDoubleClick={() => {
                            startRename(tab);
                          }}
                          onMouseDown={(event) => {
                            if (event.button === 1) {
                              event.preventDefault();
                            }
                          }}
                          onAuxClick={(event) => {
                            if (event.button === 1) {
                              event.preventDefault();
                              onClose(tab.key);
                            }
                          }}
                          onKeyDown={(event) => {
                            keyDown(event, tab);
                          }}
                        />
                      }
                    >
                      <span
                        className={cn(
                          "tab-label min-w-0 flex-1",
                          entry !== undefined && sweeps(entry.state, entry.needsHuman)
                            ? "ink-busy"
                            : active
                              ? "text-foreground/90"
                              : restingInk,
                        )}
                      >
                        {label}
                      </span>
                      {told.length === 0 ? null : (
                        <span className="sr-only">{phrases(language, told)}</span>
                      )}
                      {entry === undefined ? null : (
                        <span className="flex shrink-0 items-center empty:hidden [.tab:not([data-active]):hover_&]:invisible">
                          <ThreadMark
                            state={entry.state}
                            needsHuman={entry.needsHuman}
                            count={entry.thread.openTodos}
                          />
                        </span>
                      )}
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={8}>
                      <span className="flex max-w-80 flex-col gap-0.5">
                        <span className="[overflow-wrap:anywhere]">{label}</span>
                        {where === null ? null : <span className="opacity-70">{where}</span>}
                      </span>
                    </TooltipContent>
                  </Tooltip>
                )}
                {renaming === tab.key ? null : (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={text.commands["tab.close"]}
                    className="absolute top-[calc(50%-1.5px)] right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-sm text-sidebar-foreground/55 opacity-0 transition-opacity duration-100 outline-none group-hover/tab:opacity-100 group-data-active/tab:text-foreground/55 group-data-active/tab:opacity-100 hover:bg-foreground/8 hover:text-sidebar-foreground group-data-active/tab:hover:text-foreground"
                    onClick={() => {
                      onClose(tab.key);
                    }}
                  >
                    <X className="size-3 stroke-[2]" aria-hidden />
                  </button>
                )}
              </div>
            );
          })}
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-48" finalFocus={renaming === null}>
          <ThreadMenuItems kind="context" sections={sectionsFor(target)} />
        </ContextMenuContent>
      </ContextMenu>
      <div className="flex shrink-0 items-center">
        <TitleButton
          label={text.commands["tab.new"]}
          shortcut={shortcutOf(keys, "tab.new")}
          onClick={onNew}
        >
          <Plus className="size-4 stroke-[1.75]" aria-hidden />
        </TitleButton>
      </div>
      {failure === null ? null : (
        <span
          role="alert"
          className="min-w-0 self-center truncate px-1 text-ui-caption text-destructive"
        >
          {text.list.failed(explain(text, language, failure.error))}
        </span>
      )}
      <div className="min-w-8 flex-1" />
      <RemoveThreadDialog
        thread={removing}
        onClose={() => {
          setRemoving(null);
        }}
        onConfirm={(thread) => {
          attempt(client.remove(thread));
        }}
      />
      <SnoozeDialog
        thread={snoozing}
        now={now}
        onClose={() => {
          setSnoozing(null);
        }}
        onConfirm={(thread, until) => {
          attempt(client.change(thread, { kind: "snooze", until }));
        }}
      />
    </div>
  );
}
