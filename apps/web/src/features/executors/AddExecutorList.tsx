import type { AddableExecutor } from "@kraka/interface-core";
import { SquareTerminal } from "lucide-react";
import { type KeyboardEvent, type RefObject, useState } from "react";
import { familyMarks } from "../../components/marks/marks";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { PaletteFooter } from "../palette/PaletteFooter";
import { PaletteFrame } from "../palette/PaletteFrame";
import { PaletteGroup } from "../palette/PaletteGroup";
import { PaletteInput } from "../palette/PaletteInput";
import { PaletteList } from "../palette/PaletteList";
import { PaletteNote } from "../palette/PaletteNote";
import { PaletteRow } from "../palette/PaletteRow";
import { quietButton } from "../repo/repo-chrome";

interface Choice {
  readonly key: string;
  readonly item: AddableExecutor;
}

export function AddExecutorList({
  items,
  failed,
  filter,
  listId,
  inputRef,
  onFilter,
  onPick,
  onCommand,
}: {
  readonly items: readonly AddableExecutor[] | null;
  readonly failed: string | null;
  readonly filter: string;
  readonly listId: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onFilter: (filter: string) => void;
  readonly onPick: (item: AddableExecutor) => void;
  readonly onCommand: () => void;
}) {
  const text = useText();
  const words = text.executors;
  const t = words.adding;
  const [active, setActive] = useState(0);
  const needle = filter.trim().toLocaleLowerCase();
  const wanted = (label: string, about: string | null): boolean =>
    needle === "" ||
    label.toLocaleLowerCase().includes(needle) ||
    (about?.toLocaleLowerCase().includes(needle) ?? false);
  const held = (items ?? []).filter((item) => wanted(item.name, item.about));
  const taken = (item: AddableExecutor): boolean =>
    item.installed && item.instances > 0 && !item.ownAccount;
  const shown: readonly Choice[] = held.map((item) => ({
    key: `${item.kind}:${item.id}`,
    item,
  }));
  const at = Math.min(active, Math.max(0, shown.length - 1));
  const current = shown[at];
  const pick = (choice: Choice): void => {
    if (!taken(choice.item)) onPick(choice.item);
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (shown.length === 0) return;
      setActive((at + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (current !== undefined) pick(current);
    }
  };
  const rowOf = (choice: Choice) => {
    const item = choice.item;
    const Mark = familyMarks[item.family];
    const state = !item.installed
      ? words.states.missing
      : item.instances === 0
        ? null
        : item.ownAccount
          ? t.another
          : t.added;
    return (
      <PaletteRow
        key={choice.key}
        id={`${listId}-${choice.key}`}
        label={
          <span className="flex min-w-0 items-center gap-2">
            <Mark className={cn("size-3.5 shrink-0", !item.installed && "opacity-50")} />
            <span className="min-w-0 truncate">{item.name}</span>
          </span>
        }
        {...(item.about === null ? {} : { detail: item.about })}
        {...(state === null ? {} : { trailing: state })}
        active={choice === current}
        disabled={taken(item)}
        onPick={() => {
          pick(choice);
        }}
        onHover={() => {
          setActive(shown.indexOf(choice));
        }}
      />
    );
  };
  const families = shown.filter((choice) => choice.item.kind === "family");
  const agents = shown.filter((choice) => choice.item.kind !== "family");
  return (
    <PaletteFrame
      input={
        <PaletteInput
          value={filter}
          label={t.search}
          placeholder={t.search}
          listId={listId}
          active={current === undefined ? null : `${listId}-${current.key}`}
          inputRef={inputRef}
          onChange={(value) => {
            setActive(0);
            onFilter(value);
          }}
          onKeyDown={keys}
        />
      }
      note={
        <PaletteNote
          text={failed ?? (items !== null && shown.length === 0 ? t.none : null)}
          tone={failed === null ? "quiet" : "problem"}
        />
      }
      body={
        <PaletteList id={listId} label={words.add} stale={items === null}>
          {families.length === 0 ? null : (
            <PaletteGroup id={`${listId}-families`} label={text.settings.executors}>
              {families.map(rowOf)}
            </PaletteGroup>
          )}
          {agents.length === 0 ? null : (
            <PaletteGroup id={`${listId}-agents`} label={t.agents}>
              {agents.map(rowOf)}
            </PaletteGroup>
          )}
        </PaletteList>
      }
      footer={
        <PaletteFooter
          label={t.keys}
          legend={[
            { keys: "↑↓", label: t.pick },
            { keys: "↵", label: words.addConfirm },
          ]}
          action={
            <button
              type="button"
              data-slot="add-command"
              className={quietButton}
              onClick={onCommand}
            >
              <SquareTerminal aria-hidden className="mr-1 size-3.5 stroke-[1.8]" />
              {t.command}
            </button>
          }
        />
      }
    />
  );
}
