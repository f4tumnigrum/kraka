import { Fragment } from "react";
import {
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
} from "../../components/ui/context-menu";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "../../components/ui/dropdown-menu";
import {
  snoozeChoices,
  type SnoozeChoice,
  type Text,
  type ThreadAction,
  type ThreadOffer,
} from "@kraka/interface-core";

export interface ThreadMenuEntry {
  readonly id: string;
  readonly label: string;
  readonly reason: string | null;
  readonly destructive: boolean;
  readonly run: () => void;
  readonly choices?: readonly ThreadMenuEntry[];
}

export type ThreadMenuSections = readonly (readonly ThreadMenuEntry[])[];

const layout: readonly (readonly ThreadAction[])[] = [
  ["pin", "unpin", "moveUp", "moveDown", "snooze", "wake", "settle", "unsettle"],
  ["rename", "copyLink", "copyId"],
  ["archive", "unarchive"],
  ["remove"],
];

export function snoozeEntries(
  text: Text,
  snooze: (choice: SnoozeChoice | "custom") => void,
): readonly ThreadMenuEntry[] {
  return [
    ...snoozeChoices.map((choice) => ({
      id: choice,
      label: text.threads.snoozeFor[choice],
      reason: null,
      destructive: false,
      run: () => {
        snooze(choice);
      },
    })),
    {
      id: "custom",
      label: text.threads.snoozeCustom,
      reason: null,
      destructive: false,
      run: () => {
        snooze("custom");
      },
    },
  ];
}

export function threadEntries(
  text: Text,
  offers: readonly ThreadOffer[],
  run: (action: ThreadAction) => void,
  snooze: (choice: SnoozeChoice | "custom") => void,
): ThreadMenuSections {
  const entry = (offer: ThreadOffer): ThreadMenuEntry => ({
    id: offer.action,
    label: text.threads.actions[offer.action],
    reason: offer.reason === null ? null : text.threads.reasons[offer.reason],
    destructive: offer.action === "remove",
    run: () => {
      run(offer.action);
    },
    ...(offer.action === "snooze" && offer.reason === null
      ? { choices: snoozeEntries(text, snooze) }
      : {}),
  });
  return layout.map((section) =>
    offers.filter((offer) => section.includes(offer.action)).map(entry),
  );
}

const parts = {
  dropdown: { Group: DropdownMenuGroup, Item: DropdownMenuItem, Separator: DropdownMenuSeparator },
  context: { Group: ContextMenuGroup, Item: ContextMenuItem, Separator: ContextMenuSeparator },
};

function Body({ entry }: { readonly entry: ThreadMenuEntry }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
      <span>{entry.label}</span>
      {entry.reason === null ? null : (
        <span className="text-ui-micro font-normal text-muted-foreground">{entry.reason}</span>
      )}
    </span>
  );
}

export function ThreadMenuItems({
  kind,
  sections,
}: {
  readonly kind: "dropdown" | "context";
  readonly sections: ThreadMenuSections;
}) {
  const { Group, Item, Separator } = parts[kind];
  return sections
    .filter((section) => section.length > 0)
    .map((section, index) => (
      <Fragment key={section.map((entry) => entry.id).join(" ")}>
        {index === 0 ? null : <Separator className="mx-1 my-0.5 h-px bg-border/45" />}
        <Group>
          {section.map((entry) =>
            entry.choices === undefined ? (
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
              <DropdownMenuSub key={entry.id}>
                <DropdownMenuSubTrigger>
                  <Body entry={entry} />
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-max min-w-[112px]">
                  {entry.choices.map((choice) => (
                    <DropdownMenuItem
                      key={choice.id}
                      className="sidebar-menu-item"
                      onClick={choice.run}
                    >
                      <span>{choice.label}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ),
          )}
        </Group>
      </Fragment>
    ));
}
