import type { MachinePage } from "@kraka/interface-core";
import { cn } from "../../lib/utils";
import { navigate, pathOf, type Route } from "../../navigation/route";
import { useText } from "../../shared/i18n/text";
import type { MachineState } from "./machine-world";
import { machineName } from "./machine-name";

export function MachineSwitch({
  states,
  current,
  page,
}: {
  readonly states: readonly MachineState[];
  readonly current: string;
  readonly page: MachinePage;
}) {
  const text = useText();
  return (
    <nav aria-label={text.machines.list} className="px-1" data-slot="machine-switch">
      <ul className="m-0 flex min-w-0 list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 text-ui-body">
        {states.map(({ machine, status }) => {
          const route: Route = { kind: "settings", page, machine: machine.id };
          const selected = machine.id === current;
          return (
            <li key={machine.id} className="min-w-0">
              <a
                href={pathOf(route)}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "block max-w-60 truncate rounded-sm outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-ring/60",
                  selected
                    ? "font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
                    return;
                  event.preventDefault();
                  navigate(route);
                }}
              >
                {status === "online"
                  ? machineName(text, machine)
                  : `${machineName(text, machine)} · ${text.machines.offline}`}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
