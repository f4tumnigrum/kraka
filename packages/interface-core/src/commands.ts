export const jumpCommands = [
  "conversation.jump.1",
  "conversation.jump.2",
  "conversation.jump.3",
  "conversation.jump.4",
  "conversation.jump.5",
  "conversation.jump.6",
  "conversation.jump.7",
  "conversation.jump.8",
  "conversation.jump.9",
] as const;

export type JumpCommand = (typeof jumpCommands)[number];

export const tabCommands = [
  "tab.select.1",
  "tab.select.2",
  "tab.select.3",
  "tab.select.4",
  "tab.select.5",
  "tab.select.6",
  "tab.select.7",
  "tab.select.8",
  "tab.select.9",
] as const;

export type TabCommand = (typeof tabCommands)[number];

export const commandIds = [
  "settings.open",
  "keys.open",
  "navigation.back",
  "navigation.forward",
  "focus.next",
  "focus.previous",
  "conversation.new",
  "conversation.newInProject",
  "list.search",
  "project.add",
  "conversation.previous",
  "conversation.next",
  "conversation.attention",
  ...jumpCommands,
  "conversation.pin",
  "conversation.archive",
  "conversation.settle",
  "tab.new",
  "tab.close",
  "tab.reopen",
  "tab.next",
  "tab.previous",
  ...tabCommands,
  "sidebar.toggle",
  "list.archived",
  "appearance.mode",
  "view.actualSize",
  "view.zoomIn",
  "view.zoomOut",
] as const;

export type CommandId = (typeof commandIds)[number];

export const commandGroups = ["general", "tabs", "conversations", "view"] as const;

export type CommandGroup = (typeof commandGroups)[number];

export type MenuPlace = "app" | "file" | "tabs" | "view" | "zoom";

export interface Command {
  readonly id: CommandId;
  readonly group: CommandGroup;
  readonly mac: readonly string[];
  readonly other: readonly string[];
  readonly menu: MenuPlace | null;
  readonly desktop: boolean;
}

interface Spec {
  readonly mac?: readonly string[];
  readonly other?: readonly string[];
  readonly menu?: MenuPlace;
  readonly desktop?: boolean;
}

const specs: Readonly<Record<CommandId, Spec & { readonly group: CommandGroup }>> = {
  "settings.open": { group: "general", mac: ["Command+,"], other: ["Ctrl+,"], menu: "app" },
  "keys.open": { group: "general", mac: ["Command+/"], other: ["Ctrl+/"] },
  "navigation.back": { group: "general", mac: ["Command+["], other: ["Alt+Left"] },
  "navigation.forward": { group: "general", mac: ["Command+]"], other: ["Alt+Right"] },
  "focus.next": { group: "general", mac: ["F6", "Ctrl+F6"], other: ["F6", "Ctrl+F6"] },
  "focus.previous": {
    group: "general",
    mac: ["Shift+F6", "Ctrl+Shift+F6"],
    other: ["Shift+F6", "Ctrl+Shift+F6"],
  },
  "tab.new": { group: "tabs", mac: ["Command+T"], other: ["Ctrl+T"], menu: "file" },
  "tab.close": { group: "tabs", mac: ["Command+W"], other: ["Ctrl+W", "Ctrl+F4"], menu: "file" },
  "tab.reopen": { group: "tabs", mac: ["Shift+Command+T"], other: ["Ctrl+Shift+T"], menu: "file" },
  "tab.next": {
    group: "tabs",
    mac: ["Shift+Command+]", "Ctrl+Tab", "Alt+Command+Right"],
    other: ["Ctrl+Tab", "Ctrl+PageDown"],
    menu: "tabs",
  },
  "tab.previous": {
    group: "tabs",
    mac: ["Shift+Command+[", "Ctrl+Shift+Tab", "Alt+Command+Left"],
    other: ["Ctrl+Shift+Tab", "Ctrl+PageUp"],
    menu: "tabs",
  },
  ...tabs(),
  "conversation.new": {
    group: "conversations",
    mac: ["Command+N"],
    other: ["Ctrl+N"],
    menu: "file",
  },
  "conversation.newInProject": {
    group: "conversations",
    mac: ["Shift+Command+N"],
    other: ["Ctrl+Shift+N"],
  },
  "list.search": { group: "conversations", mac: ["Command+K"], other: ["Ctrl+K"] },
  "project.add": {
    group: "conversations",
    mac: ["Shift+Command+O"],
    other: ["Ctrl+Shift+O"],
    menu: "file",
  },
  "conversation.previous": {
    group: "conversations",
    mac: ["Alt+Command+Up"],
    other: ["Ctrl+Alt+Up"],
  },
  "conversation.next": {
    group: "conversations",
    mac: ["Alt+Command+Down"],
    other: ["Ctrl+Alt+Down"],
  },
  "conversation.attention": { group: "conversations", mac: ["Command+J"], other: ["Ctrl+J"] },
  ...jumps(),
  "conversation.pin": { group: "conversations", mac: ["Shift+Command+P"], other: ["Ctrl+Shift+P"] },
  "conversation.archive": {
    group: "conversations",
    mac: ["Shift+Command+E"],
    other: ["Ctrl+Shift+E"],
  },
  "conversation.settle": {
    group: "conversations",
    mac: ["Shift+Command+D"],
    other: ["Ctrl+Shift+D"],
  },
  "sidebar.toggle": { group: "view", mac: ["Ctrl+Command+S"], other: ["Ctrl+B"], menu: "view" },
  "list.archived": { group: "view" },
  "appearance.mode": { group: "view", mac: ["Shift+Command+L"], other: ["Ctrl+Shift+L"] },
  "view.actualSize": {
    group: "view",
    mac: ["Command+0"],
    other: ["Ctrl+0"],
    menu: "zoom",
    desktop: true,
  },
  "view.zoomIn": {
    group: "view",
    mac: ["Command+Plus", "Command+="],
    other: ["Ctrl+Plus", "Ctrl+="],
    menu: "zoom",
    desktop: true,
  },
  "view.zoomOut": {
    group: "view",
    mac: ["Command+-"],
    other: ["Ctrl+-"],
    menu: "zoom",
    desktop: true,
  },
};

function jumps(): Record<JumpCommand, Spec & { readonly group: CommandGroup }> {
  const found = {} as Record<JumpCommand, Spec & { readonly group: CommandGroup }>;
  for (const id of jumpCommands) {
    found[id] = { group: "conversations" };
  }
  return found;
}

function tabs(): Record<TabCommand, Spec & { readonly group: CommandGroup }> {
  const found = {} as Record<TabCommand, Spec & { readonly group: CommandGroup }>;
  tabCommands.forEach((id, index) => {
    const digit = String(index + 1);
    found[id] = { group: "tabs", mac: [`Command+${digit}`], other: [`Ctrl+${digit}`] };
  });
  return found;
}

export const commands: readonly Command[] = commandIds.map((id) => {
  const spec = specs[id];
  return {
    id,
    group: spec.group,
    mac: spec.mac ?? [],
    other: spec.other ?? [],
    menu: spec.menu ?? null,
    desktop: spec.desktop ?? false,
  };
});

const byId: ReadonlyMap<string, Command> = new Map(
  commands.map((command) => [command.id, command]),
);

export function commandOf(id: CommandId): Command {
  const command = byId.get(id);
  if (command === undefined) {
    throw new Error(`no command ${id}`);
  }
  return command;
}

export function isCommandId(value: unknown): value is CommandId {
  return typeof value === "string" && byId.has(value);
}

export function isJumpCommand(id: CommandId): id is JumpCommand {
  return (jumpCommands as readonly string[]).includes(id);
}

export function jumpIndex(id: JumpCommand): number {
  return jumpCommands.indexOf(id);
}

export function isTabCommand(id: CommandId): id is TabCommand {
  return (tabCommands as readonly string[]).includes(id);
}

export function tabNumber(id: TabCommand): number {
  return tabCommands.indexOf(id) + 1;
}

export const families = ["jumps", "tabs"] as const;

export type Family = (typeof families)[number];

export function familyOf(id: CommandId): Family | null {
  return isJumpCommand(id) ? "jumps" : isTabCommand(id) ? "tabs" : null;
}

export function familyCommands(family: Family): readonly CommandId[] {
  return family === "jumps" ? jumpCommands : tabCommands;
}
