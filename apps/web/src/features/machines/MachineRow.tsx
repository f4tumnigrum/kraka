import { maxMachineName } from "@kraka/interface-core";
import { Laptop, Server } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import type { MachineState } from "./machine-world";
import { MachineMoreMenu } from "./MachineMoreMenu";
import { machineName, reachText } from "./machine-name";

export function MachineRow({
  state,
  onRename,
  onUpdate,
  onRemove,
}: {
  readonly state: MachineState;
  readonly onRename: (name: string | null) => Promise<void>;
  readonly onUpdate: (() => void) | null;
  readonly onRemove: () => void;
}) {
  const text = useText();
  const { machine, connection, status } = state;
  const [editing, setEditing] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const shown = machineName(text, machine);
  const Icon = machine.local ? Laptop : Server;
  const facts = [
    reachText(text, machine),
    text.machines.status[status],
    status === "online" ? connection.version : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const settle = (): void => {
    setEditing(null);
    requestAnimationFrame(() => {
      row.current?.querySelector<HTMLElement>('[data-slot="machine-more"]')?.focus();
    });
  };
  const save = (then: () => void): void => {
    if (editing === null) return;
    const next = editing.trim();
    if (next === (machine.localName ?? "")) {
      then();
      return;
    }
    onRename(next === "" ? null : next).then(then, () => {
      setFailed(true);
    });
  };
  return (
    <li
      ref={row}
      data-slot="machine"
      data-machine={machine.id}
      data-status={status}
      className="group/machine flex min-h-9 min-w-0 items-center gap-2.5 rounded-[calc(var(--radius)-2px)] px-2 py-1"
    >
      <Icon aria-hidden className="size-3.5 shrink-0 stroke-[1.8] text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        {editing === null ? (
          <span
            className={cn(
              "min-w-0 truncate text-ui-label",
              status === "online" ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {shown}
          </span>
        ) : (
          <input
            value={editing}
            maxLength={maxMachineName}
            placeholder={machine.hostLabel ?? shown}
            aria-label={text.machines.name}
            aria-invalid={failed || undefined}
            spellCheck={false}
            ref={(node) => {
              node?.focus();
            }}
            className={cn(
              "min-w-0 rounded-sm bg-transparent text-ui-label text-foreground outline-none placeholder:text-muted-foreground",
              failed && "text-destructive",
            )}
            onChange={(event) => {
              setEditing(event.target.value);
              setFailed(false);
            }}
            onBlur={() => {
              save(() => {
                setEditing(null);
              });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                save(settle);
              }
              if (event.key === "Escape") {
                event.stopPropagation();
                settle();
              }
            }}
          />
        )}
        <span className="min-w-0 truncate text-ui-micro text-muted-foreground">{facts}</span>
      </div>
      <MachineMoreMenu
        name={shown}
        removable={!machine.local}
        onRename={() => {
          setFailed(false);
          setEditing(machine.localName ?? "");
        }}
        onUpdate={onUpdate}
        onRemove={onRemove}
      />
    </li>
  );
}
