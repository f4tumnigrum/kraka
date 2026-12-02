import { Fragment } from "react";
import {
  ContextMenuCheckboxItem,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
} from "../../../components/ui/context-menu";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../../components/ui/dropdown-menu";

export interface MenuEntry {
  readonly id: string;
  readonly label: string;
  readonly reason: string | null;
  readonly destructive: boolean;
  readonly checked: boolean | null;
  readonly run: () => void;
}

export type MenuSections = readonly (readonly MenuEntry[])[];

const dropdownParts = {
  Group: DropdownMenuGroup,
  Item: DropdownMenuItem,
  CheckboxItem: DropdownMenuCheckboxItem,
  Separator: DropdownMenuSeparator,
};

const contextParts: typeof dropdownParts = {
  Group: ContextMenuGroup,
  Item: ContextMenuItem,
  CheckboxItem: ContextMenuCheckboxItem,
  Separator: ContextMenuSeparator,
};

function Body({ entry }: { readonly entry: MenuEntry }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
      <span>{entry.label}</span>
      {entry.reason === null ? null : (
        <span className="text-ui-micro font-normal text-muted-foreground">{entry.reason}</span>
      )}
    </span>
  );
}

export function MenuItems({
  kind,
  sections,
}: {
  readonly kind: "dropdown" | "context";
  readonly sections: MenuSections;
}) {
  const { Group, Item, CheckboxItem, Separator } =
    kind === "dropdown" ? dropdownParts : contextParts;
  return sections
    .filter((section) => section.length > 0)
    .map((section, index) => (
      <Fragment key={section.map((entry) => entry.id).join(" ")}>
        {index === 0 ? null : <Separator className="mx-1 my-0.5 h-px bg-border/45" />}
        <Group>
          {section.map((entry) =>
            entry.checked === null ? (
              <Item
                key={entry.id}
                className="sidebar-menu-item"
                disabled={entry.reason !== null}
                variant={entry.destructive ? "destructive" : "default"}
                onClick={entry.run}
              >
                <Body entry={entry} />
              </Item>
            ) : (
              <CheckboxItem
                key={entry.id}
                className="sidebar-menu-item"
                checked={entry.checked}
                disabled={entry.reason !== null}
                closeOnClick
                onCheckedChange={entry.run}
              >
                <Body entry={entry} />
              </CheckboxItem>
            ),
          )}
        </Group>
      </Fragment>
    ));
}
