import {
  AppWindow,
  ChevronDown,
  Command,
  Keyboard,
  MessagesSquare,
  PanelLeft,
  RotateCcw,
  Search,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../../components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../../components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { useKeys } from "../../../hooks/use-keys";
import { useReadable } from "../../../hooks/use-readable";
import { SettingsHeader } from "../SettingsHeader";
import { cn } from "../../../lib/utils";
import type { Platform } from "../../../platform/contract";
import {
  type Binding,
  type Chord,
  type CommandGroup,
  type CommandId,
  type Family,
  type Keymap,
  type Keys,
  type Reserved,
  type Text,
  type Verdict,
  assign,
  brand,
  chordOf,
  chordTerms,
  chordText,
  commandGroups,
  familyOf,
  modifierCaps,
  modifierKeys,
  noKeys,
  restore,
  sameChord,
  sameKeymap,
  unassign,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { Section, sheet, well } from "../../../design-system/controls";
import { Caps } from "./caps";
import { KeyRow, type Slot } from "./KeyRow";

export type ShortcutSettingsHost = Pick<
  Platform,
  "keys" | "os" | "kind" | "captureKeys" | "setKeys"
>;
const groupIcons: Readonly<Record<CommandGroup, LucideIcon>> = {
  general: Command,
  tabs: AppWindow,
  conversations: MessagesSquare,
  view: PanelLeft,
};

interface Editing {
  readonly id: CommandId;
  readonly slot: Slot;
}

interface Reset {
  readonly before: Keymap;
  readonly after: Keymap;
}

function reservedName(what: Exclude<Reserved, "system">, words: ReturnType<Text["menu"]>): string {
  switch (what) {
    case "undo":
      return words.undo;
    case "redo":
      return words.redo;
    case "cut":
      return words.cut;
    case "copy":
      return words.copy;
    case "paste":
      return words.paste;
    case "pasteAndMatchStyle":
      return words.pasteAndMatchStyle;
    case "selectAll":
      return words.selectAll;
    case "quit":
      return words.quit(brand.name);
    case "close":
      return words.close;
    case "hide":
      return words.hide(brand.name);
    case "hideOthers":
      return words.hideOthers;
    case "minimize":
      return words.minimize;
    case "fullScreen":
      return words.fullScreen;
  }
}

function bare(event: KeyboardEvent): boolean {
  return !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
}

interface FamilyWords {
  readonly all: string;
  readonly hint: string;
  readonly item: (n: number) => string;
}

function familyWords(t: Text["keys"], family: Family): FamilyWords {
  return family === "jumps"
    ? { all: t.jumpAll, hint: t.jumpHint, item: t.jumpItem }
    : { all: t.tabAll, hint: t.tabHint, item: t.tabItem };
}

function JumpSummary({
  bindings,
  keys,
}: {
  readonly bindings: readonly Binding[];
  readonly keys: Keys;
}) {
  const t = useText().keys;
  const firsts = bindings.map((binding) =>
    binding.keys.length === 1 ? binding.keys[0] : undefined,
  );
  const lead = firsts[0]?.chord;
  const pattern =
    lead !== undefined &&
    firsts.every(
      (bound, index) =>
        bound !== undefined &&
        bound.takenBy === null &&
        sameChord(bound.chord, { ...lead, key: String(index + 1) }),
    );
  if (pattern) {
    return <Caps caps={[...modifierCaps(lead, keys.os), "1–9"]} />;
  }
  const empty = bindings.every((binding) => binding.keys.length === 0);
  return (
    <span className="text-ui-caption text-muted-foreground">{empty ? t.none : t.customized}</span>
  );
}

function JumpRow({
  family,
  bindings,
  keys,
  open,
  onOpenChange,
  children,
}: {
  readonly family: Family;
  readonly bindings: readonly Binding[];
  readonly keys: Keys;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const words = familyWords(useText().keys, family);
  return (
    <Collapsible
      className="min-w-0 rounded-lg"
      open={open}
      onOpenChange={onOpenChange}
      data-setting={`key.${family}`}
    >
      <CollapsibleTrigger className="group mx-[3px] grid min-h-(--control-row) w-[calc(100%-6px)] min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-lg px-[calc(var(--spacing)*2.5-3px)] py-1.5 text-left outline-none hover:bg-(--row-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-panel-open:bg-(--row-hover)">
        <span className="flex min-w-0 flex-col">
          <span className="text-ui-body text-foreground/88">{words.all}</span>
          <span className="text-ui-caption text-muted-foreground">{words.hint}</span>
        </span>
        <span className="flex items-center gap-2.5">
          <JumpSummary bindings={bindings} keys={keys} />
          <ChevronDown
            className="size-4 text-muted-foreground transition-transform duration-150 group-data-panel-open:rotate-180"
            aria-hidden
          />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) min-w-0 overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0">
        <div className={cn(well, "flex min-w-0 flex-col p-1")}>{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function KeysPage({ platform }: { readonly platform: ShortcutSettingsHost }) {
  const text = useText();
  const t = text.keys;
  const keymap = useReadable(platform.keys);
  const keys = useKeys(platform);
  const { os } = keys;
  const [query, setQuery] = useState("");
  const [byKeys, setByKeys] = useState(false);
  const [sought, setSought] = useState<Chord | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [reset, setReset] = useState<Reset | null>(null);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<Family>>(new Set());

  const capture = useCallback(
    (on: boolean): void => {
      platform.captureKeys(on);
    },
    [platform],
  );
  const seeking = byKeys && searchFocused;
  useEffect(() => {
    if (!seeking) {
      return;
    }
    capture(true);
    return () => {
      capture(false);
    };
  }, [seeking, capture]);

  const save = (next: Keymap): void => {
    setFailed(false);
    platform.setKeys(next).catch(() => {
      setFailed(true);
    });
  };
  const nameOf = (id: CommandId): string => text.commands[id];
  const words = text.menu(os);
  const explain = (chord: Chord, verdict: Verdict): string => {
    const shown = chordText(chord, os);
    switch (verdict.kind) {
      case "plain":
        return t.plain(os);
      case "reserved":
        return verdict.what === "system"
          ? t.system(shown)
          : t.reserved(shown, reservedName(verdict.what, words));
      case "browser":
        return t.browser(shown);
      case "taken":
        return t.taken(shown, nameOf(verdict.by));
      case "free":
      case "same":
        return "";
    }
  };

  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== "");
  const filtering = byKeys ? sought !== null : terms.length > 0;
  const matches = (binding: Binding): boolean => {
    if (byKeys) {
      return sought === null || binding.keys.some((bound) => sameChord(bound.chord, sought));
    }
    if (terms.length === 0) {
      return true;
    }
    const id = binding.command.id;
    const family = familyOf(id);
    const haystack = [
      nameOf(id),
      t.hint(id) ?? "",
      family === null ? "" : familyWords(t, family).all,
      id,
      ...binding.keys.flatMap((bound) => chordTerms(bound.chord, os)),
    ]
      .join("\n")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  };

  const row = (binding: Binding, title: string, hint: string | null): ReactNode => {
    const id = binding.command.id;
    return (
      <KeyRow
        key={id}
        binding={binding}
        keys={keys}
        title={title}
        hint={hint}
        editing={editing?.id === id ? editing.slot : null}
        nameOf={nameOf}
        explain={explain}
        capture={capture}
        onEdit={(slot) => {
          setEditing((current) =>
            slot !== null ? { id, slot } : current?.id === id ? null : current,
          );
        }}
        onAssign={(chord, replacing) => {
          save(assign(keymap, keys, id, chord, replacing));
        }}
        onRemove={(chord) => {
          save(unassign(keymap, keys, id, chord));
        }}
        onRestore={() => {
          save(restore(keymap, keys, id));
        }}
      />
    );
  };

  const sections = commandGroups.flatMap((group) => {
    const bindings = [...keys.bindings.values()].filter(
      (binding) => binding.command.group === group,
    );
    const rows = bindings.flatMap((binding): ReactNode[] => {
      const id = binding.command.id;
      const family = familyOf(id);
      if (family === null) {
        return matches(binding) ? [row(binding, nameOf(id), t.hint(id))] : [];
      }
      const members = bindings.filter((other) => familyOf(other.command.id) === family);
      const shown = members.filter(matches);
      if (binding !== members[0] || shown.length === 0) {
        return [];
      }
      const forced = filtering || (editing !== null && familyOf(editing.id) === family);
      const words = familyWords(t, family);
      return [
        <JumpRow
          key={family}
          family={family}
          bindings={members}
          keys={keys}
          open={opened.has(family) || forced}
          onOpenChange={(open) => {
            setOpened((current) => {
              const next = new Set(current);
              if (open) {
                next.add(family);
              } else {
                next.delete(family);
              }
              return next;
            });
          }}
        >
          {shown.map((member) => row(member, words.item(members.indexOf(member) + 1), null))}
        </JumpRow>,
      ];
    });
    if (rows.length === 0) {
      return [];
    }
    const heading = t.groups[group];
    return [
      <Section key={group} icon={groupIcons[group]} title={heading.title}>
        {rows}
      </Section>,
    ];
  });

  const seek = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Tab" && bare(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (modifierKeys.has(event.key)) {
      return;
    }
    if (bare(event) && event.key === "Escape") {
      if (sought === null) {
        setByKeys(false);
      } else {
        setSought(null);
      }
      return;
    }
    if (bare(event) && (event.key === "Backspace" || event.key === "Delete")) {
      setSought(null);
      return;
    }
    const chord = chordOf(event.nativeEvent, os);
    if (chord !== null) {
      setSought(chord);
    }
  };

  const changed = Object.keys(keymap).length > 0;
  const undoable = reset !== null && sameKeymap(reset.after, keymap);
  const action = undoable ? (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        save(reset.before);
        setReset(null);
      }}
    >
      <Undo2 data-icon="inline-start" />
      {t.undo}
    </Button>
  ) : changed ? (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        setEditing(null);
        setReset({ before: keymap, after: noKeys });
        save(noKeys);
      }}
    >
      <RotateCcw data-icon="inline-start" />
      {t.reset}
    </Button>
  ) : null;

  return (
    <>
      <SettingsHeader
        title={text.settings.keys}
        description={t.description}
        note={platform.kind === "web" ? t.web : undefined}
        saveFailed={failed}
        action={action}
      />
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 stroke-[1.75] text-muted-foreground"
          aria-hidden
        />
        <input
          type="text"
          role="searchbox"
          aria-label={byKeys ? t.pressToSearch : t.search}
          value={byKeys ? (sought === null ? "" : chordText(sought, os)) : query}
          readOnly={byKeys}
          placeholder={byKeys ? t.pressToSearch : t.search}
          autoComplete="off"
          spellCheck={false}
          className="h-8 w-full min-w-0 rounded-lg bg-(--control) pr-9 pl-8 text-ui-label text-foreground/88 outline-none placeholder:text-muted-foreground hover:bg-(--control-hover) focus-visible:ring-2 focus-visible:ring-ring/50"
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          onFocus={() => {
            setSearchFocused(true);
          }}
          onBlur={() => {
            setSearchFocused(false);
          }}
          onKeyDown={
            byKeys
              ? seek
              : (event) => {
                  if (event.key === "Escape" && query !== "" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    setQuery("");
                  }
                }
          }
        />
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-pressed={byKeys}
                aria-label={t.byKeys}
                className="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted-foreground outline-none hover:bg-(--control-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/0.08)] aria-pressed:ring-1 aria-pressed:ring-foreground/8 dark:aria-pressed:bg-foreground/14"
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={(event) => {
                  setByKeys((on) => !on);
                  setSought(null);
                  const field = event.currentTarget.parentElement?.querySelector("input");
                  field?.focus();
                }}
              />
            }
          >
            <Keyboard className="size-3.5" aria-hidden />
          </TooltipTrigger>
          <TooltipContent>{t.byKeys}</TooltipContent>
        </Tooltip>
      </div>
      {sections.length > 0 ? (
        sections
      ) : (
        <div className="rounded-xl bg-(--section) p-[3px] ring-1 ring-(--section-edge)">
          <div
            className={cn(
              sheet,
              "items-center px-4 py-10 text-center text-ui-body text-muted-foreground",
            )}
          >
            {byKeys && sought !== null ? t.unused(chordText(sought, os)) : t.noMatch}
          </div>
        </div>
      )}
    </>
  );
}
