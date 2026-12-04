import { Laptop, Server, X } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { useReadable } from "../../hooks/use-readable";
import { useText } from "../../shared/i18n/text";
import { Palette } from "../palette/Palette";
import { PaletteCrumbs } from "../palette/PaletteCrumbs";
import { PaletteFooter } from "../palette/PaletteFooter";
import { PaletteFrame } from "../palette/PaletteFrame";
import { PaletteInput } from "../palette/PaletteInput";
import { PaletteList } from "../palette/PaletteList";
import { PaletteNote } from "../palette/PaletteNote";
import { PaletteRow } from "../palette/PaletteRow";
import { optionId } from "../projects/palette-scope";
import type { MachineWorld } from "./machine-world";
import { machineName, reachText } from "./machine-name";

export function MachinePalette({
  world,
  onPick,
  onClose,
}: {
  readonly world: Pick<MachineWorld, "states">;
  readonly onPick: (machine: string) => void;
  readonly onClose: (returnFocus: boolean) => void;
}) {
  const text = useText();
  const t = text.projects;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const states = useReadable(world.states);
  const [open, setOpen] = useState(true);
  const [returnFocus, setReturnFocus] = useState(true);
  const [input, setInput] = useState("");
  const [active, setActive] = useState(0);
  const wanted = input.trim().toLocaleLowerCase();
  const shown = states.filter(
    (state) =>
      wanted === "" || machineName(text, state.machine).toLocaleLowerCase().includes(wanted),
  );
  const at = Math.min(active, Math.max(0, shown.length - 1));
  const current = shown[at];
  const close = (back: boolean): void => {
    setReturnFocus(back);
    setOpen(false);
    onClose(back);
  };
  const pick = (machine: string): void => {
    setReturnFocus(false);
    setOpen(false);
    onPick(machine);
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
      if (current !== undefined && current.status === "online") pick(current.machine.id);
    }
  };
  return (
    <Palette
      open={open}
      label={t.title}
      focus={inputRef}
      returnFocus={returnFocus}
      onBack={() => {
        close(true);
      }}
      onClose={() => {
        close(true);
      }}
      header={
        <>
          <PaletteCrumbs
            label={t.crumbs}
            crumbs={[{ key: "machine", label: text.machines.machine, onSelect: () => undefined }]}
          />
          <button
            type="button"
            aria-label={t.close}
            className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
            onClick={() => {
              close(true);
            }}
          >
            <X aria-hidden className="size-3.5 stroke-[1.8]" />
          </button>
        </>
      }
    >
      <PaletteFrame
        input={
          <PaletteInput
            value={input}
            label={text.machines.pickTitle}
            placeholder={text.machines.pickTitle}
            listId={listId}
            active={current === undefined ? null : optionId(listId, current.machine.id)}
            inputRef={inputRef}
            onChange={(next) => {
              setActive(0);
              setInput(next);
            }}
            onKeyDown={keys}
          />
        }
        note={<PaletteNote text={null} tone="quiet" />}
        body={
          <PaletteList id={listId} label={text.machines.list} stale={false}>
            {shown.map((state) => (
              <PaletteRow
                key={state.machine.id}
                id={optionId(listId, state.machine.id)}
                icon={state.machine.local ? Laptop : Server}
                label={machineName(text, state.machine)}
                detail={reachText(text, state.machine)}
                {...(state.status === "online"
                  ? {}
                  : { trailing: text.machines.status[state.status] })}
                active={state === current}
                disabled={state.status !== "online"}
                onPick={() => {
                  pick(state.machine.id);
                }}
                onHover={() => {
                  setActive(shown.indexOf(state));
                }}
              />
            ))}
          </PaletteList>
        }
        footer={
          <PaletteFooter
            label={t.keys}
            legend={[
              { keys: "↑↓", label: t.legend.move },
              { keys: "↵", label: t.legend.select },
              { keys: "esc", label: t.legend.back },
            ]}
            action={null}
          />
        }
      />
    </Palette>
  );
}
