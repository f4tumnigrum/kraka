import { Plus, RotateCcw } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
} from "react";
import { Button } from "../../../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import {
  type Binding,
  type Chord,
  type CommandId,
  type Held,
  type Keys,
  type Os,
  type Verdict,
  chordOf,
  chordText,
  keyCaps,
  maxChords,
  modifierCaps,
  modifierKeys,
  verdictOf,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { well } from "../../../design-system/controls";
import { Caps } from "./caps";

export type Slot = number | "new";

type Target = Slot | "add" | "replace";

interface Pending {
  readonly slot: Slot;
  readonly chord: Chord;
  readonly verdict: Verdict;
}

export interface KeyRowProps {
  readonly binding: Binding;
  readonly keys: Keys;
  readonly title: string;
  readonly hint: string | null;
  readonly editing: Slot | null;
  readonly nameOf: (id: CommandId) => string;
  readonly explain: (chord: Chord, verdict: Verdict) => string;
  readonly onEdit: (slot: Slot | null) => void;
  readonly onAssign: (chord: Chord, replacing: Chord | null) => void;
  readonly onRemove: (chord: Chord) => void;
  readonly onRestore: () => void;
  readonly capture: (on: boolean) => void;
}

const released: Held = { ctrl: false, alt: false, shift: false, meta: false };

const chip =
  "inline-flex h-7 min-w-0 items-center rounded-lg px-1 outline-none transition-[background-color,box-shadow,opacity] duration-100 hover:bg-(--row-hover) focus-visible:ring-2 focus-visible:ring-ring/50 data-recording:bg-(--control) data-recording:ring-2 data-recording:ring-ring/60";

const quiet = "text-muted-foreground hover:text-foreground";

function heldOf(event: KeyboardEvent): Held {
  return { ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey };
}

function bare(event: KeyboardEvent): boolean {
  return !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
}

function erasing(event: KeyboardEvent): boolean {
  return bare(event) && (event.key === "Backspace" || event.key === "Delete");
}

function keepFocus(event: MouseEvent): void {
  event.preventDefault();
}

function Listening({
  held,
  os,
  label,
}: {
  readonly held: Held;
  readonly os: Os;
  readonly label: string;
}) {
  const caps = modifierCaps(held, os);
  return (
    <span className="flex min-w-20 items-center gap-1.5 px-1">
      <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-highlight" aria-hidden />
      {caps.length === 0 ? (
        <span className="text-ui-caption whitespace-nowrap text-muted-foreground">{label}</span>
      ) : (
        <Caps caps={caps} />
      )}
    </span>
  );
}

function Hint({ label, children }: { readonly label: string; readonly children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function KeyRow({
  binding,
  keys,
  title,
  hint,
  editing,
  nameOf,
  explain,
  onEdit,
  onAssign,
  onRemove,
  onRestore,
  capture,
}: KeyRowProps) {
  const t = useText().keys;
  const { os } = keys;
  const chips = useRef<(HTMLButtonElement | null)[]>([]);
  const fresh = useRef<HTMLButtonElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<Target | null>(null);
  const [held, setHeld] = useState<Held>(released);
  const [pending, setPending] = useState<Pending | null>(null);
  const recording = editing !== null;
  const replacing = typeof editing === "number" ? (binding.keys[editing]?.chord ?? null) : null;
  const shown = pending !== null && pending.slot === editing ? pending : null;
  const count = binding.keys.length;

  useEffect(() => {
    if (!recording) {
      return;
    }
    capture(true);
    return () => {
      capture(false);
    };
  }, [recording, capture]);

  useEffect(() => {
    const target = focusAfter.current;
    if (target === null) {
      return;
    }
    focusAfter.current = null;
    const element =
      target === "add"
        ? add.current
        : target === "new"
          ? fresh.current
          : target === "replace"
            ? confirm.current
            : chips.current[target];
    element?.focus();
  });

  const begin = (slot: Slot): void => {
    setPending(null);
    setHeld(released);
    focusAfter.current = slot;
    onEdit(slot);
  };
  const stop = (focus: Target | null): void => {
    focusAfter.current = focus;
    setPending(null);
    onEdit(null);
  };
  const cancel = (): void => {
    stop(editing === "new" ? "add" : editing);
  };
  const remove = (chord: Chord): void => {
    const at = binding.keys.findIndex((bound) => bound.chord === chord);
    onRemove(chord);
    stop(count <= 1 ? "add" : Math.min(at, count - 2));
  };
  const give = (chord: Chord): void => {
    onAssign(chord, replacing);
    stop(editing === "new" ? count : editing);
  };

  const record = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === "Tab" && bare(event)) {
      onEdit(null);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (modifierKeys.has(event.key)) {
      setHeld(heldOf(event));
      return;
    }
    if (bare(event) && event.key === "Escape") {
      cancel();
      return;
    }
    if (erasing(event) && replacing !== null) {
      remove(replacing);
      return;
    }
    const chord = chordOf(event.nativeEvent, os);
    if (chord === null || editing === null) {
      return;
    }
    setHeld(released);
    const verdict = verdictOf(keys, binding.command.id, chord, replacing);
    switch (verdict.kind) {
      case "same":
        stop(editing);
        return;
      case "free":
        give(chord);
        return;
      case "taken":
        focusAfter.current = "replace";
        setPending({ slot: editing, chord, verdict });
        return;
      case "reserved":
      case "browser":
      case "plain":
        setPending({ slot: editing, chord, verdict });
        return;
    }
  };
  const lift = (event: KeyboardEvent<HTMLButtonElement>): void => {
    setHeld(heldOf(event));
  };
  const leave = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget;
    if (recording && !(next instanceof Node && event.currentTarget.contains(next))) {
      setPending(null);
      onEdit(null);
    }
  };
  const restore = (): void => {
    focusAfter.current = binding.defaults.length > 0 ? 0 : "add";
    onRestore();
  };

  const restoreLabel =
    binding.defaults.length === 0
      ? t.restoreNone
      : t.restoreTo(binding.defaults.map((chord) => chordText(chord, os)).join(" / "));

  return (
    <div
      data-slot="control-row"
      data-setting={`key.${binding.command.id}`}
      className="group/row min-w-0 rounded-lg"
      onBlur={leave}
    >
      <div className="grid min-h-(--control-row) grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-2.5 py-1.5">
        <div className="min-w-0">
          <div className="text-ui-body text-foreground/88">
            {title}
            {binding.customized ? <span className="sr-only">{` (${t.customized})`}</span> : null}
          </div>
          {hint === null ? null : (
            <div className="text-ui-caption text-muted-foreground">{hint}</div>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-0.5">
          {binding.customized ? (
            <Hint label={restoreLabel}>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={restoreLabel}
                className={quiet}
                onClick={restore}
              >
                <RotateCcw />
              </Button>
            </Hint>
          ) : null}
          {binding.keys.map((bound, index) => {
            const active = editing === index;
            const button = (
              <button
                key={index}
                ref={(element) => {
                  chips.current[index] = element;
                }}
                type="button"
                data-recording={active ? "" : undefined}
                aria-label={active ? t.recording : t.chip(chordText(bound.chord, os), title)}
                className={cn(chip, bound.takenBy !== null && !active && "opacity-45")}
                onClick={() => {
                  if (!active) {
                    begin(index);
                  }
                }}
                onKeyDown={
                  active
                    ? record
                    : (event) => {
                        if (erasing(event)) {
                          event.preventDefault();
                          remove(bound.chord);
                        }
                      }
                }
                onKeyUp={active ? lift : undefined}
              >
                {active ? (
                  <Listening held={held} os={os} label={t.recording} />
                ) : (
                  <Caps caps={keyCaps(bound.chord, os)} />
                )}
              </button>
            );
            return bound.takenBy === null || active ? (
              button
            ) : (
              <Hint key={index} label={t.takenBy(nameOf(bound.takenBy))}>
                {button}
              </Hint>
            );
          })}
          {editing === "new" ? (
            <button
              ref={fresh}
              type="button"
              data-recording=""
              aria-label={t.recording}
              className={chip}
              onKeyDown={record}
              onKeyUp={lift}
            >
              <Listening held={held} os={os} label={t.recording} />
            </button>
          ) : count >= maxChords || recording ? null : count === 0 ? (
            <Button
              ref={add}
              variant="ghost"
              size="xs"
              aria-label={t.addFor(title)}
              className={quiet}
              onClick={() => {
                begin("new");
              }}
            >
              <Plus data-icon="inline-start" />
              {t.add}
            </Button>
          ) : (
            <Hint label={t.addFor(title)}>
              <Button
                ref={add}
                variant="ghost"
                size="icon-xs"
                aria-label={t.addFor(title)}
                className={cn(
                  quiet,
                  "opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
                )}
                onClick={() => {
                  begin("new");
                }}
              >
                <Plus />
              </Button>
            </Hint>
          )}
        </div>
      </div>
      {recording ? (
        <div
          role="status"
          className={cn(
            well,
            "mx-2 mt-0 mb-2 flex min-h-8 animate-in flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1 text-ui-caption duration-150 fade-in-0",
            shown !== null && shown.verdict.kind !== "taken"
              ? "text-destructive"
              : "text-muted-foreground",
          )}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          }}
        >
          <span className="min-w-0 flex-1">
            {shown === null ? t.editing : explain(shown.chord, shown.verdict)}
          </span>
          {shown !== null && shown.verdict.kind === "taken" ? (
            <span className="flex items-center gap-1">
              <Button
                ref={confirm}
                variant="secondary"
                size="xs"
                onMouseDown={keepFocus}
                onClick={() => {
                  give(shown.chord);
                }}
              >
                {t.replace}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                className={quiet}
                onMouseDown={keepFocus}
                onClick={cancel}
              >
                {t.cancel}
              </Button>
            </span>
          ) : replacing !== null ? (
            <Button
              variant="ghost"
              size="xs"
              className={quiet}
              onMouseDown={keepFocus}
              onClick={() => {
                remove(replacing);
              }}
            >
              {t.remove}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
