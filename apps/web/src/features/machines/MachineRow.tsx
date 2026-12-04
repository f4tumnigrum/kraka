import { ChevronRight, Laptop, Server } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { navigate, pathOf, type Route } from "../../navigation/route";
import { useText } from "../../shared/i18n/text";
import type { MachineState } from "./machine-world";
import { MachineMoreMenu } from "./MachineMoreMenu";
import { MachineNameField } from "./MachineNameField";
import { machineFacts, machineName } from "./machine-name";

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
  const { machine, status } = state;
  const [editing, setEditing] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const shown = machineName(text, machine);
  const Icon = machine.local ? Laptop : Server;
  const route: Route = { kind: "settings", page: "machines", item: machine.id };
  const facts = (
    <span className="min-w-0 truncate text-ui-micro text-muted-foreground">
      {machineFacts(text, state)}
    </span>
  );
  return (
    <li
      ref={row}
      data-slot="machine"
      data-machine={machine.id}
      data-status={status}
      className="group/machine relative flex min-h-9 min-w-0 items-center gap-2.5 rounded-[calc(var(--radius)-2px)] px-2 py-1 hover:bg-(--row-hover)"
    >
      <Icon aria-hidden className="size-3.5 shrink-0 stroke-[1.8] text-muted-foreground" />
      {editing ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <MachineNameField
            machine={machine}
            className="text-ui-label"
            onRename={onRename}
            onDone={(refocus) => {
              setEditing(false);
              if (refocus)
                requestAnimationFrame(() => {
                  row.current?.querySelector<HTMLElement>('[data-slot="machine-more"]')?.focus();
                });
            }}
          />
          {facts}
        </div>
      ) : (
        <a
          href={pathOf(route)}
          data-slot="machine-open"
          className="flex min-w-0 flex-1 flex-col rounded-sm outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring/60"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
            event.preventDefault();
            navigate(route);
          }}
        >
          <span
            className={cn(
              "min-w-0 truncate text-ui-label",
              status === "online" ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {shown}
          </span>
          {facts}
        </a>
      )}
      <div className="relative z-10 flex shrink-0 items-center gap-1">
        <MachineMoreMenu
          name={shown}
          removable={!machine.local}
          onRename={() => {
            setEditing(true);
          }}
          onUpdate={onUpdate}
          onRemove={onRemove}
        />
        <ChevronRight
          aria-hidden
          className="pointer-events-none size-3.5 stroke-[1.8] text-muted-foreground/70"
        />
      </div>
    </li>
  );
}
