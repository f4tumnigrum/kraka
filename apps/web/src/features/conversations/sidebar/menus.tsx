import {
  Archive,
  ArchiveRestore,
  CheckCheck,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FolderClosed,
  FolderInput,
  FolderPlus,
  Pencil,
  Pin,
  PinOff,
  SquarePen,
  Trash2,
  type LucideIcon,
} from "lucide-react";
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

import type {
  ConversationAction,
  ListAction,
  Offer,
  ProjectAction,
  Text,
} from "@kraka/interface-core";

export interface MenuEntry {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly reason: string | null;
  readonly destructive: boolean;
  readonly checked: boolean | null;
  readonly run: () => void;
}

export type MenuSections = readonly (readonly MenuEntry[])[];

export type Target =
  | { readonly kind: "conversation"; readonly id: string }
  | { readonly kind: "project"; readonly key: string }
  | { readonly kind: "list" };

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
          {section.map((entry) => {
            const Icon = entry.icon;
            const body = (
              <>
                <Icon className="size-3.5" />
                <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                  <span>{entry.label}</span>
                  {entry.reason === null ? null : (
                    <span className="text-ui-micro font-normal text-muted-foreground">
                      {entry.reason}
                    </span>
                  )}
                </span>
              </>
            );
            return entry.checked === null ? (
              <Item
                key={entry.id}
                className="sidebar-menu-item"
                disabled={entry.reason !== null}
                variant={entry.destructive ? "destructive" : "default"}
                onClick={entry.run}
              >
                {body}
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
                {body}
              </CheckboxItem>
            );
          })}
        </Group>
      </Fragment>
    ));
}

function arranged<A extends string>(
  offers: readonly Offer<A>[],
  layout: readonly (readonly A[])[],
  entry: (offer: Offer<A>) => MenuEntry,
): MenuSections {
  return layout.map((section) =>
    offers.filter((offer) => section.includes(offer.action)).map(entry),
  );
}

const conversationIcons: Readonly<Record<ConversationAction, LucideIcon>> = {
  rename: Pencil,
  pin: Pin,
  unpin: PinOff,
  read: CheckCheck,
  archive: Archive,
  unarchive: ArchiveRestore,
  convert: FolderInput,
  copy_id: Copy,
  remove: Trash2,
};

const conversationLayout: readonly (readonly ConversationAction[])[] = [
  ["rename", "pin", "unpin", "read"],
  ["archive", "unarchive", "convert"],
  ["copy_id"],
  ["remove"],
];

export function conversationEntries(
  text: Text,
  offers: readonly Offer<ConversationAction>[],
  run: (action: ConversationAction) => void,
): MenuSections {
  return arranged(offers, conversationLayout, (offer) => ({
    id: offer.action,
    label: text.list.conversation[offer.action],
    icon: conversationIcons[offer.action],
    reason: offer.reason === null ? null : text.list.reasons[offer.reason],
    destructive: offer.action === "remove",
    checked: null,
    run: () => {
      run(offer.action);
    },
  }));
}

const projectIcons: Readonly<Record<ProjectAction, LucideIcon>> = {
  new: SquarePen,
  rename: Pencil,
  copy_path: FolderClosed,
  copy_id: Copy,
  remove: Trash2,
};

const projectLayout: readonly (readonly ProjectAction[])[] = [
  ["new"],
  ["rename"],
  ["copy_path", "copy_id"],
  ["remove"],
];

export function projectEntries(
  text: Text,
  offers: readonly Offer<ProjectAction>[],
  run: (action: ProjectAction) => void,
): MenuSections {
  return arranged(offers, projectLayout, (offer) => ({
    id: offer.action,
    label: text.list.project[offer.action],
    icon: projectIcons[offer.action],
    reason: offer.reason === null ? null : text.list.reasons[offer.reason],
    destructive: offer.action === "remove",
    checked: null,
    run: () => {
      run(offer.action);
    },
  }));
}

export type ListCommand = ListAction | "show_archived" | "collapse_all" | "expand_all";

const listIcons: Readonly<Record<ListAction, LucideIcon>> = {
  new: SquarePen,
  add_project: FolderPlus,
};

export function listEntries(
  text: Text,
  offers: readonly Offer<ListAction>[],
  view: { readonly archived: boolean; readonly groups: number; readonly collapsed: number },
  run: (command: ListCommand) => void,
): MenuSections {
  const labels: Readonly<Record<ListAction, string>> = {
    new: text.list.new,
    add_project: text.list.addProject,
  };
  const plain = (
    id: ListCommand,
    label: string,
    icon: LucideIcon,
    reason: string | null,
  ): MenuEntry => ({
    id,
    label,
    icon,
    reason,
    destructive: false,
    checked: null,
    run: () => {
      run(id);
    },
  });
  return [
    offers.map((offer) =>
      plain(
        offer.action,
        labels[offer.action],
        listIcons[offer.action],
        offer.reason === null ? null : text.list.reasons[offer.reason],
      ),
    ),
    [{ ...plain("show_archived", text.list.showArchived, Archive, null), checked: view.archived }],
    view.groups === 0
      ? []
      : [
          ...(view.collapsed < view.groups
            ? [plain("collapse_all", text.list.collapseAll, ChevronsDownUp, null)]
            : []),
          ...(view.collapsed > 0
            ? [plain("expand_all", text.list.expandAll, ChevronsUpDown, null)]
            : []),
        ],
  ];
}
