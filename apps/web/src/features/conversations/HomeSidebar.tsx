import { MenuSurface } from "../../components/ui/menu-surface";
import { AppWindow, History, X } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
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
import type { Route } from "../../navigation/route";
import { useKeys } from "../../hooks/use-keys";
import { useReadable } from "../../hooks/use-readable";
import { wallClock } from "../../lib/clock";
import type { EnvironmentAccess, Platform, Readable } from "../../platform/contract";
import {
  type Conversation,
  type ConversationAction,
  type Entry,
  type Group,
  type Layout,
  type Page,
  type ProjectAction,
  collapsedOf,
  conversationMenu,
  draftGate,
  groupOf,
  jumpCommands,
  listConversations,
  listMenu,
  projectMenu,
  removalInterrupts,
  setCollapsed,
  shortcutOf,
  shownEntries,
  stepFrom,
  waitingAfter,
} from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { perform } from "./actions";
import { ConversationCard } from "./sidebar/ConversationCard";
import { AddProjectDialog } from "../../shared/projects/AddProjectDialog";
import { RemoveConversationDialog, RemoveProjectDialog } from "./sidebar/sidebar-dialogs";
import { SidebarFooter } from "./sidebar/Footer";
import { ListHeader } from "./sidebar/ListHeader";
import {
  conversationEntries,
  listEntries,
  MenuItems,
  projectEntries,
  type ListCommand,
  type MenuEntry,
  type MenuSections,
  type Target,
} from "./sidebar/menus";
import { ConversationRow, GroupHead, Heading } from "./sidebar/rows";
import { explain } from "../../shared/i18n/conversations";

export type ConversationListHost = Pick<
  Platform,
  "kind" | "keys" | "os" | "language" | "copyText"
> &
  EnvironmentAccess<
    | "state"
    | "addWorkspace"
    | "updateProject"
    | "removeProject"
    | "setConversationMeta"
    | "removeConversation"
    | "acknowledgeDevice"
    | "pageConversations"
  >;
const section = "flex min-w-0 flex-col gap-(--sidebar-item-gap)";
const stack = "flex flex-col gap-(--sidebar-item-gap)";

export interface HomeSidebarProps {
  readonly platform: ConversationListHost;
  readonly route: Route;
  readonly layout: Layout;
  readonly hidden: boolean;
  readonly clock?: Readable<number> | null;
  readonly onLayout: (change: (layout: Layout) => Layout) => void;
  readonly onNavigate: (route: Route) => void;
  readonly onOpenTab?: (page: Page, background: boolean) => void;
  readonly onSettings: () => void;
}

type Renaming = Exclude<Target, { readonly kind: "list" }>;

function neighbor(items: readonly HTMLElement[], at: number, key: string): HTMLElement | undefined {
  switch (key) {
    case "ArrowDown":
      return items[at + 1];
    case "ArrowUp":
      return items[at - 1];
    case "Home":
      return items[0];
    case "End":
      return items.at(-1);
    default:
      return undefined;
  }
}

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

export function HomeSidebar({
  platform,
  route,
  layout,
  hidden,
  clock = wallClock,
  onLayout,
  onNavigate,
  onOpenTab,
  onSettings,
}: HomeSidebarProps) {
  const text = useText();
  const client = platform.environment;
  const environment = useReadable(client.state);
  const { language } = useReadable(platform.language);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<readonly string[]>([]);
  const [target, setTarget] = useState<Target>({ kind: "list" });
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState<Renaming | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removingProject, setRemovingProject] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [paging, setPaging] = useState(false);
  const [clipped, setClipped] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const [card] = useState(() => createHoverCardHandle<string>());
  const [menu] = useState(() => createDropdownMenuHandle<Target>());
  const keys = useKeys(platform);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [seek, setSeek] = useState(0);

  const listing = useMemo(
    () => listConversations(environment, { archived: layout.archived, query }, order),
    [environment, layout.archived, query, order],
  );
  if (listing.order !== order) {
    setOrder(listing.order);
  }
  const entries = useMemo(
    () =>
      new Map(
        [...listing.pinned, ...listing.groups.flatMap((group) => group.entries)].map((entry) => [
          entry.conversation.conv_id,
          entry,
        ]),
      ),
    [listing],
  );
  const collapsed = useMemo(() => new Set(layout.collapsed), [layout.collapsed]);
  const searching = query.trim() !== "";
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
  const selected = route.kind === "conversation" ? route.id : null;
  const shown = useRef(selected);
  const chosen = useRef<(() => void) | null>(null);
  useEffect(() => {
    shown.current = selected;
    if (selected !== null && !hidden) {
      results.current
        ?.querySelector('a[aria-current="page"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [selected, hidden]);
  const expandable = listing.groups.filter((group) => group.entries.length > 0);
  const draftReason = draftGate(environment);
  const newReason = draftReason === null ? null : text.list.reasons[draftReason];
  const renamed =
    renaming === null
      ? null
      : renaming.kind === "conversation"
        ? entries.has(renaming.id)
          ? renaming
          : null
        : listing.groups.some((group) => group.key === renaming.key)
          ? renaming
          : null;
  const removed =
    removing === null
      ? null
      : (environment.conversations.find((row) => row.conv_id === removing) ?? null);

  const explainError = (error: unknown): string => explain(text, language, error);
  const attempt = (work: Promise<void>): void => {
    work.then(
      () => {
        setFailure(null);
      },
      (error: unknown) => {
        setFailure({ error });
      },
    );
  };
  const nameOf = (group: Group): string =>
    group.scratch ? text.list.noProject : (group.name ?? group.key);

  const renameConversation = (id: string, next: string | null): void => {
    setRenaming(null);
    const title = next?.trim() ?? "";
    if (title !== "" && title !== (entries.get(id)?.conversation.title ?? "")) {
      attempt(client.setConversationMeta(id, { title }));
    }
  };
  const renameProject = (key: string, next: string | null): void => {
    setRenaming(null);
    const group = listing.groups.find((candidate) => candidate.key === key);
    const label = next?.trim() ?? "";
    if (group !== undefined && group.project !== null && label !== "" && label !== group.name) {
      attempt(client.updateProject(group.project.project_id, { label }));
    }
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

  const runConversation = (conversation: Conversation, action: ConversationAction): void => {
    if (action === "rename") {
      setRenaming({ kind: "conversation", id: conversation.conv_id });
    } else if (action === "remove") {
      setRemoving(conversation.conv_id);
    } else {
      attempt(perform(platform, conversation, action));
    }
  };
  const runProject = (group: Group, action: ProjectAction): void => {
    const project = group.project;
    switch (action) {
      case "new":
        onNavigate({ kind: "draft", project: group.key });
        return;
      case "rename":
        setRenaming({ kind: "project", key: group.key });
        return;
      case "copy_path": {
        const primary = environment.workspaces.find(
          (workspace) => workspace.workspace_id === project?.primary_workspace_id,
        );
        if (primary !== undefined) {
          attempt(platform.copyText(primary.root));
        }
        return;
      }
      case "copy_id":
        if (project !== null) {
          attempt(platform.copyText(project.project_id));
        }
        return;
      case "remove":
        if (project !== null) {
          setRemovingProject(project.project_id);
        }
        return;
    }
  };
  const reveal = (entry: Entry): void => {
    const group = listing.groups.find((candidate) => candidate.entries.includes(entry));
    if (group !== undefined && !searching && collapsed.has(group.key)) {
      onLayout((current) => setCollapsed(current, group.key, false));
    }
    onNavigate({ kind: "conversation", id: entry.conversation.conv_id });
  };
  const visit = (entry: Entry | null | undefined): void => {
    if (entry !== null && entry !== undefined) {
      reveal(entry);
    }
  };
  const opened =
    selected === null
      ? undefined
      : environment.conversations.find((row) => row.conv_id === selected);
  const actOnOpen = (choices: readonly ConversationAction[]): void => {
    const offer =
      opened === undefined
        ? undefined
        : conversationMenu(opened, environment).find(
            (item) => choices.includes(item.action) && item.reason === null,
          );
    if (opened !== undefined && offer !== undefined) {
      runConversation(opened, offer.action);
    }
  };
  useCommandHandlers({
    "list.search": () => {
      setSeek((count) => count + 1);
    },
    "conversation.newInProject": () => {
      onNavigate({
        kind: "draft",
        project:
          opened !== undefined
            ? groupOf(opened, environment)
            : route.kind === "draft"
              ? route.project
              : null,
      });
    },
    "conversation.previous": () => {
      visit(stepFrom(shownEntries(listing, collapsed, searching), selected, -1));
    },
    "conversation.next": () => {
      visit(stepFrom(shownEntries(listing, collapsed, searching), selected, 1));
    },
    "conversation.attention": () => {
      visit(waitingAfter(listing, selected));
    },
    ...Object.fromEntries(
      jumpCommands.map((id, index) => [
        id,
        () => {
          visit(shownEntries(listing, collapsed, searching)[index]);
        },
      ]),
    ),
    "conversation.pin": () => {
      actOnOpen(["pin", "unpin"]);
    },
    "conversation.archive": () => {
      actOnOpen(["archive", "unarchive"]);
    },
  });
  useEffect(() => {
    if (seek > 0 && search.current !== null) {
      search.current.focus();
      search.current.select();
    }
  }, [seek]);

  const runList = (command: ListCommand): void => {
    switch (command) {
      case "new":
        onNavigate({ kind: "draft", project: null });
        return;
      case "add_project":
        setAdding(true);
        return;
      case "show_archived":
        onLayout((current) => ({ ...current, archived: !current.archived }));
        return;
      case "collapse_all":
        onLayout((current) => ({
          ...current,
          collapsed: collapsedOf([...current.collapsed, ...expandable.map((group) => group.key)]),
        }));
        return;
      case "expand_all":
        onLayout((current) => ({ ...current, collapsed: [] }));
        return;
    }
  };

  const listSections = (offers: ReturnType<typeof listMenu>): MenuSections =>
    listEntries(
      text,
      offers,
      {
        archived: layout.archived,
        groups: expandable.length,
        collapsed: expandable.filter((group) => collapsed.has(group.key)).length,
      },
      (command) => {
        choose(() => {
          runList(command);
        });
      },
    );
  const sectionsFor = (wanted: Target): MenuSections => {
    switch (wanted.kind) {
      case "conversation": {
        const conversation = entries.get(wanted.id)?.conversation;
        if (conversation === undefined) {
          return [];
        }
        const own = conversationEntries(
          text,
          conversationMenu(conversation, environment),
          (action) => {
            choose(() => {
              runConversation(conversation, action);
            });
          },
        );
        if (onOpenTab === undefined) {
          return own;
        }
        const opening: MenuEntry = {
          id: "open_tab",
          label: text.tabs.open,
          icon: AppWindow,
          reason: null,
          destructive: false,
          checked: null,
          run: () => {
            choose(() => {
              onOpenTab({ kind: "conversation", id: conversation.conv_id }, false);
            });
          },
        };
        return [[opening], ...own];
      }
      case "project": {
        const group = listing.groups.find((candidate) => candidate.key === wanted.key);
        return group === undefined
          ? []
          : projectEntries(text, projectMenu(group, environment), (action) => {
              choose(() => {
                runProject(group, action);
              });
            });
      }
      case "list":
        return listSections(listMenu(environment));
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
    const element = event.target.closest<HTMLElement>("[data-conversation], [data-project]");
    const conversation = element?.dataset["conversation"];
    const project = element?.dataset["project"];
    setTarget(
      conversation !== undefined
        ? { kind: "conversation", id: conversation }
        : project !== undefined
          ? { kind: "project", key: project }
          : { kind: "list" },
    );
  };
  const page = (): void => {
    setPaging(true);
    client.pageConversations().then(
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

  const row = (entry: Entry, named: boolean) => {
    const id = entry.conversation.conv_id;
    return (
      <ConversationRow
        key={id}
        entry={entry}
        selected={id === selected}
        active={menuOpen && target.kind === "conversation" && target.id === id}
        named={named}
        renaming={renamed?.kind === "conversation" && renamed.id === id}
        clock={hidden ? null : clock}
        language={language}
        card={card}
        menu={menu}
        onOpen={(opened, how) => {
          const page = { kind: "conversation", id: opened } as const;
          if (how === "here" || onOpenTab === undefined) {
            onNavigate(page);
          } else {
            onOpenTab(page, how === "background");
          }
        }}
        onPeek={(peeked, cut) => {
          setClipped((current) => (cut ? peeked : current === peeked ? null : current));
        }}
        onRename={renameConversation}
      />
    );
  };

  return (
    <div hidden={hidden} className="flex min-h-0 flex-1 flex-col" data-testid="conversation-list">
      <ListHeader
        query={query}
        options={listSections(listMenu(environment).filter((offer) => offer.action !== "new"))}
        newReason={newReason}
        shortcut={shortcutOf(keys, "conversation.new")}
        searchShortcut={shortcutOf(keys, "list.search")}
        searchRef={search}
        resultsId={listId}
        onQuery={setQuery}
        onSearchKeyDown={searchKeys}
        onSettled={settle}
        onNew={() => {
          runList("new");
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
          className="scrollbar-none scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pt-0.5 pb-(--sidebar-section-gap)"
          onContextMenuCapture={pick}
          onKeyDown={(event) => {
            move(event, searching ? search.current : null);
          }}
        >
          {listing.shown === 0 && listing.groups.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 py-(--sidebar-section-gap) text-center">
              <p className="text-ui-body font-medium text-foreground/70">
                {searching ? text.list.noMatch : text.home.nothing}
              </p>
              {searching ? null : (
                <p className="text-ui-caption text-muted-foreground">{text.home.navigationHint}</p>
              )}
            </div>
          ) : (
            <ul
              className="flex flex-col gap-(--sidebar-item-gap) [&>li+li]:mt-(--sidebar-section-gap)"
              aria-label={text.home.title}
            >
              {listing.pinned.length === 0 ? null : (
                <li className={section}>
                  <Heading>{text.list.pinned}</Heading>
                  <ul className={stack}>{listing.pinned.map((entry) => row(entry, true))}</ul>
                </li>
              )}
              {listing.groups.map((group) => {
                const open = searching || !collapsed.has(group.key);
                const controls = `${listId}-${group.key}`;
                return (
                  <li key={group.key} className={section}>
                    <GroupHead
                      group={group}
                      name={nameOf(group)}
                      open={open}
                      active={menuOpen && target.kind === "project" && target.key === group.key}
                      renaming={renamed?.kind === "project" && renamed.key === group.key}
                      controls={controls}
                      newReason={newReason}
                      menu={menu}
                      onToggle={(key, next) => {
                        onLayout((current) => setCollapsed(current, key, !next));
                      }}
                      onNew={(key) => {
                        onNavigate({ kind: "draft", project: key });
                      }}
                      onRename={renameProject}
                    />
                    {open && group.entries.length > 0 ? (
                      <ul id={controls} className={stack}>
                        {group.entries.map((entry) => row(entry, false))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          {environment.older ? (
            <button
              type="button"
              data-item=""
              disabled={paging}
              className="mt-(--sidebar-section-gap) flex h-(--row-thread) w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-ui-caption text-muted-foreground outline-none sidebar-action sidebar-row select-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-60"
              onClick={page}
            >
              <History className="size-3.5 shrink-0 stroke-[1.75]" aria-hidden />
              {paging ? text.list.loading : text.list.older}
            </button>
          ) : null}
          <p role="status" className="sr-only">
            {searching ? text.list.count(listing.shown) : ""}
          </p>
        </ContextMenuTrigger>
        <ContextMenuContent
          render={<MenuSurface />}
          className="w-max min-w-[112px]"
          finalFocus={renamed === null}
        >
          <MenuItems kind="context" sections={sectionsFor(target)} />
        </ContextMenuContent>
      </ContextMenu>
      <DropdownMenu handle={menu} onOpenChangeComplete={settle}>
        {({ payload }) => (
          <DropdownMenuContent
            align="end"
            sideOffset={3}
            className="w-max min-w-[112px]"
            finalFocus={renamed === null}
          >
            <MenuItems
              kind="dropdown"
              sections={payload === undefined ? [] : sectionsFor(payload)}
            />
          </DropdownMenuContent>
        )}
      </DropdownMenu>
      <HoverCard handle={card}>
        {({ payload }) => {
          const entry = payload === undefined ? undefined : entries.get(payload);
          return entry === undefined ? null : (
            <HoverCardContent
              side="right"
              align="start"
              sideOffset={10}
              className="w-72 max-w-[calc(100vw-1rem)] max-h-(--available-height) overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl p-0"
            >
              <ConversationCard entry={entry} language={language} titled={clipped === payload} />
            </HoverCardContent>
          );
        }}
      </HoverCard>
      <RemoveConversationDialog
        conversation={removed}
        environment={environment}
        language={language}
        onClose={() => {
          setRemoving(null);
        }}
        onConfirm={(conversation) => {
          const id = conversation.conv_id;
          attempt(
            client.removeConversation(id, removalInterrupts(conversation)).then(() => {
              if (shown.current === id) {
                onNavigate({ kind: "home" });
              }
            }),
          );
        }}
      />
      <RemoveProjectDialog
        open={removingProject !== null}
        onClose={() => {
          setRemovingProject(null);
        }}
        onConfirm={() => {
          if (removingProject !== null) {
            attempt(client.removeProject(removingProject));
          }
        }}
      />
      <AddProjectDialog
        open={adding}
        explain={explainError}
        onClose={() => {
          setAdding(false);
        }}
        onAdd={client.addWorkspace}
      />
      <SidebarFooter
        environment={environment}
        settingsShortcut={shortcutOf(keys, "settings.open")}
        onAcknowledge={(device) => {
          attempt(client.acknowledgeDevice(device));
        }}
        onSettings={onSettings}
      />
    </div>
  );
}
