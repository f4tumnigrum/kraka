import type { BaseWindow, ContextMenuParams, MenuItemConstructorOptions } from "electron";
import {
  type Command,
  type CommandId,
  type Keymap,
  type Keys,
  type MenuPlace,
  type Os,
  type Text,
  accelerator,
  chordsOf,
  commands,
  resolveKeys,
} from "@kraka/interface-core";

export interface MenuActions {
  command(window: BaseWindow | undefined, id: CommandId): void;
  zoom(window: BaseWindow | undefined, change: number | null): void;
  reload(window: BaseWindow | undefined): void;
}

export interface MenuSetup {
  readonly os: Os;
  readonly name: string;
  readonly text: Text;
  readonly keys: Keymap;
  readonly develop: boolean;
}

export interface TextActions {
  replace(word: string): void;
  learn(word: string): void;
  lookUp(): void;
}

type Item = MenuItemConstructorOptions;

const available: ReadonlySet<CommandId> = new Set([
  "conversation.new",
  "settings.open",
  "sidebar.toggle",
  "tab.new",
  "tab.close",
  "tab.reopen",
  "tab.next",
  "tab.previous",
]);

const separator: Item = { type: "separator" };

const zooms: Partial<Record<CommandId, number | null>> = {
  "view.actualSize": null,
  "view.zoomIn": 0.5,
  "view.zoomOut": -0.5,
};

function commandItems(
  command: Command,
  setup: MenuSetup,
  keys: Keys,
  actions: MenuActions,
): Item[] {
  const change = zooms[command.id];
  const base: Item = {
    label: setup.text.commands[command.id],
    click: (_item, window) => {
      if (change === undefined) {
        actions.command(window, command.id);
      } else {
        actions.zoom(window, change);
      }
    },
    ...(change === undefined ? { enabled: available.has(command.id) } : {}),
  };
  const [first, ...rest] = chordsOf(keys, command.id).map((chord) => accelerator(chord, setup.os));
  return [
    first === undefined ? base : { ...base, accelerator: first },
    ...rest.map(
      (more): Item => ({
        ...base,
        accelerator: more,
        visible: false,
        acceleratorWorksWhenHidden: true,
      }),
    ),
  ];
}

function after(items: Item[]): Item[] {
  return items.length === 0 ? [] : [...items, separator];
}

export function applicationTemplate(setup: MenuSetup, actions: MenuActions): Item[] {
  const { os, name } = setup;
  const mac = os === "mac";
  const words = setup.text.menu(os);
  const keys = resolveKeys(setup.keys, os, "desktop");
  const group = (menu: MenuPlace): Item[] =>
    commands
      .filter((command) => command.menu === menu)
      .flatMap((command) => commandItems(command, setup, keys, actions));
  const develop: Item[] = setup.develop
    ? [
        separator,
        {
          label: words.reload,
          accelerator: "CommandOrControl+R",
          click: (_item, window) => {
            actions.reload(window);
          },
        },
        { role: "toggleDevTools", label: words.devTools },
      ]
    : [];
  const view: Item[] = [
    ...group("view"),
    separator,
    ...group("zoom"),
    separator,
    { role: "togglefullscreen", label: words.fullScreen },
    ...develop,
  ];
  const editing: Item[] = mac
    ? [
        { role: "pasteAndMatchStyle", label: words.pasteAndMatchStyle },
        { role: "delete", label: words.delete },
        { role: "selectAll", label: words.selectAll },
        separator,
        {
          label: words.speech,
          submenu: [
            { role: "startSpeaking", label: words.startSpeaking },
            { role: "stopSpeaking", label: words.stopSpeaking },
          ],
        },
      ]
    : [
        { role: "delete", label: words.delete },
        separator,
        { role: "selectAll", label: words.selectAll },
      ];
  const edit: Item = {
    role: "editMenu",
    label: words.edit,
    submenu: [
      { role: "undo", label: words.undo },
      { role: "redo", label: words.redo },
      separator,
      { role: "cut", label: words.cut },
      { role: "copy", label: words.copy },
      { role: "paste", label: words.paste },
      ...editing,
    ],
  };
  const close: Item = {
    role: "close",
    label: words.close,
    accelerator: "Shift+CommandOrControl+W",
  };
  const windowItems: Item[] = mac ? [separator, { role: "front", label: words.front }] : [close];
  const window: Item = {
    role: "windowMenu",
    label: words.window,
    submenu: [
      { role: "minimize", label: words.minimize },
      { role: "zoom", label: words.zoom },
      separator,
      ...group("tabs"),
      ...windowItems,
    ],
  };
  if (!mac) {
    return [
      {
        label: words.file,
        submenu: [
          ...group("file"),
          ...group("app"),
          separator,
          { role: "quit", label: words.quit(name) },
        ],
      },
      edit,
      { label: words.view, submenu: view },
      window,
    ];
  }
  return [
    {
      label: name,
      submenu: [
        { role: "about", label: words.about(name) },
        separator,
        ...group("app"),
        separator,
        { role: "services", label: words.services },
        separator,
        { role: "hide", label: words.hide(name) },
        { role: "hideOthers", label: words.hideOthers },
        { role: "unhide", label: words.showAll },
        separator,
        { role: "quit", label: words.quit(name) },
      ],
    },
    { label: words.file, submenu: [...after(group("file")), close] },
    edit,
    { label: words.view, submenu: view },
    window,
  ];
}

function excerpt(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > 24 ? `${line.slice(0, 24)}…` : line;
}

export function textTemplate(
  params: ContextMenuParams,
  setup: MenuSetup,
  actions: TextActions,
): Item[] {
  const words = setup.text.menu(setup.os);
  const selected = params.selectionText.trim() !== "";
  const items: Item[] = params.dictionarySuggestions.slice(0, 5).map((word) => ({
    label: word,
    click: () => {
      actions.replace(word);
    },
  }));
  if (params.misspelledWord !== "") {
    items.push({
      label: words.addToDictionary,
      click: () => {
        actions.learn(params.misspelledWord);
      },
    });
  }
  if (items.length > 0) {
    items.push(separator);
  }
  if (params.isEditable) {
    items.push(
      { role: "cut", label: words.cut, enabled: params.editFlags.canCut },
      { role: "copy", label: words.copy, enabled: params.editFlags.canCopy },
      { role: "paste", label: words.paste, enabled: params.editFlags.canPaste },
      separator,
      { role: "selectAll", label: words.selectAll, enabled: params.editFlags.canSelectAll },
    );
  } else if (selected) {
    items.push({ role: "copy", label: words.copy });
  }
  if (selected && setup.os === "mac") {
    items.push(separator, {
      label: words.lookUp(excerpt(params.selectionText)),
      click: () => {
        actions.lookUp();
      },
    });
  }
  return items;
}
