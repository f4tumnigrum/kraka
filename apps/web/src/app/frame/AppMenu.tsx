import { Menu } from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { type CommandId, type Keys, commands, shortcutOf } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";

export interface AppMenuProps {
  readonly keys: Keys;
  readonly run: (id: CommandId) => void;
  readonly available: (id: CommandId) => boolean;
}

export function AppMenu({ keys, run, available }: AppMenuProps) {
  const text = useText();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="sidebar" size="icon-sm" aria-label={text.frame.appMenu} />}
      >
        <Menu />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={3} className="w-56">
        {commands
          .filter(
            (command) =>
              command.menu === "app" || command.menu === "file" || command.menu === "view",
          )
          .map((command) => {
            const shortcut = shortcutOf(keys, command.id);
            return (
              <DropdownMenuItem
                key={command.id}
                disabled={!available(command.id)}
                onClick={() => {
                  run(command.id);
                }}
              >
                {text.commands[command.id]}
                {shortcut === null ? null : <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            );
          })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
