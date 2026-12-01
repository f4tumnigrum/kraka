import { ArrowRightToLine, Plus, X, type LucideIcon } from "lucide-react";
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
import { perform } from "../../features/conversations/actions";
import { RemoveConversationDialog } from "../../features/conversations/sidebar/sidebar-dialogs";
import {
  conversationEntries,
  MenuItems,
  type MenuEntry,
  type MenuSections,
} from "../../features/conversations/sidebar/menus";
import { RenameField } from "../../features/conversations/sidebar/rows";
import { restingInk } from "../../features/conversations/sidebar/state";
import { explain, titleOf } from "../../shared/i18n/conversations";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { useReadable } from "../../hooks/use-readable";
import { cn } from "../../lib/utils";
import type { EnvironmentAccess, Platform } from "../../platform/contract";
import {
  type Conversation,
  type ConversationAction,
  type Entry,
  type Keys,
  type Tab,
  type Tabs,
  type Text,
  conversationMenu,
  listConversations,
  maxTitle,
  removalInterrupts,
  shortcutOf,
} from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { TitleButton } from "./TitleButton";

type TabsHost = Pick<Platform, "copyText" | "language"> &
  EnvironmentAccess<"state" | "removeConversation" | "setConversationMeta" | "updateProject">;
export const tabPanel = "tab-panel";

export function tabId(key: string): string {
  return `tab-${key}`;
}

export interface TabStripProps {
  readonly platform: TabsHost;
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
      return entry === undefined ? text.list.untitled : titleOf(text, entry.conversation);
  }
}

function whereOf(entry: Entry | undefined): string | null {
  if (entry === undefined) {
    return null;
  }
  const parts = [entry.project, entry.place?.branch ?? null].filter(
    (part) => part !== null && part !== "",
  );
  return parts.length === 0 ? null : parts.join(" · ");
}

function plain(id: string, label: string, icon: LucideIcon, run: () => void): MenuEntry {
  return { id, label, icon, reason: null, destructive: false, checked: null, run };
}

export function TabStrip({
  platform,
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
  const environment = useReadable(platform.environment.state);
  const { language } = useReadable(platform.language);
  const [target, setTarget] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Conversation | null>(null);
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
    const listing = listConversations(environment, { archived: true, query: "" }, []);
    return new Map(
      [...listing.pinned, ...listing.groups.flatMap((group) => group.entries)].map((entry) => [
        entry.conversation.conv_id,
        entry,
      ]),
    );
  }, [environment]);
  const entryOf = (tab: Tab): Entry | undefined =>
    tab.page.kind === "conversation" ? entries.get(tab.page.id) : undefined;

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
  const runConversation = (
    tab: Tab,
    conversation: Conversation,
    action: ConversationAction,
  ): void => {
    if (action === "rename") {
      setRenaming(tab.key);
    } else if (action === "remove") {
      setRemoving(conversation);
    } else {
      attempt(perform(platform, conversation, action));
    }
  };
  const rename = (tab: Tab, next: string | null): void => {
    setRenaming(null);
    const conversation = entryOf(tab)?.conversation;
    const title = next?.trim() ?? "";
    if (conversation !== undefined && title !== "" && title !== (conversation.title ?? "")) {
      attempt(platform.environment.setConversationMeta(conversation.conv_id, { title }));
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
  const sectionsFor = (key: string | null): MenuSections => {
    const tab = tabs.list.find((known) => known.key === key);
    if (tab === undefined) {
      return [];
    }
    const at = tabs.list.indexOf(tab);
    const conversation = entryOf(tab)?.conversation;
    const own =
      conversation === undefined
        ? []
        : conversationEntries(text, conversationMenu(conversation, environment), (action) => {
            chosen.current = () => {
              runConversation(tab, conversation, action);
            };
          });
    const closing = [
      plain(
        "tab.close",
        text.commands["tab.close"],
        X,
        later(() => {
          onClose(tab.key);
        }),
      ),
      ...(tabs.list.length > 1
        ? [
            plain(
              "tab.others",
              text.tabs.closeOthers,
              X,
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
              ArrowRightToLine,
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
          className="scrollbar-none relative z-10 -mb-[2px] flex min-w-0 shrink overflow-x-auto pr-2 pl-3"
          onContextMenuCapture={pick}
          onWheel={wheel}
        >
          {tabs.list.map((tab) => {
            const entry = entryOf(tab);
            const label = labelOf(text, tab, entry);
            const where = whereOf(entry);
            const active = tab.key === tabs.active;
            const busy = entry?.signal === "busy";
            return (
              <div
                key={tab.key}
                data-tab={tab.key}
                data-active={active ? "" : undefined}
                data-dragged={dragged === tab.key ? "" : undefined}
                className="tab group/tab relative flex w-56 min-w-24 shrink items-center"
              >
                <span className="tab-separator" aria-hidden />
                {renaming === tab.key ? (
                  <RenameField
                    label={text.list.renameTitle}
                    value={entry?.conversation.title ?? ""}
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
                          className="relative flex h-full w-full min-w-0 items-center rounded-t-[calc(var(--radius)-1px)] pr-8 pb-[3px] pl-[11px] text-left text-ui-body outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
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
                          "min-w-0 truncate",
                          busy ? "ink-busy" : active ? "text-foreground/90" : restingInk,
                        )}
                      >
                        {label}
                      </span>
                      {entry?.state === null || entry === undefined ? null : (
                        <span className="sr-only">{text.list.states[entry.state]}</span>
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
                    className="absolute top-[calc(50%-1.5px)] right-2 grid size-5 -translate-y-1/2 place-items-center rounded-sm text-sidebar-foreground/55 opacity-0 transition-opacity duration-100 outline-none group-hover/tab:opacity-100 group-data-active/tab:text-foreground/55 group-data-active/tab:opacity-100 hover:bg-foreground/8 hover:text-sidebar-foreground group-data-active/tab:hover:text-foreground"
                    onClick={() => {
                      onClose(tab.key);
                    }}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                )}
              </div>
            );
          })}
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-48" finalFocus={renaming === null}>
          <MenuItems kind="context" sections={sectionsFor(target)} />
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
      <RemoveConversationDialog
        conversation={removing}
        environment={environment}
        language={language}
        onClose={() => {
          setRemoving(null);
        }}
        onConfirm={(conversation) => {
          attempt(
            platform.environment.removeConversation(
              conversation.conv_id,
              removalInterrupts(conversation),
            ),
          );
        }}
      />
    </div>
  );
}
