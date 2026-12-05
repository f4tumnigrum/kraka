import { commands, isCommandId, type Command, type CommandId } from "./commands";
import type { Os } from "./window";

export type Host = "desktop" | "web";

export interface Chord {
  readonly key: string;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
}

export type Keymap = Readonly<Partial<Record<CommandId, readonly string[]>>>;

export const noKeys: Keymap = {};

export const maxChords = 4;

const punctuation = ["`", "-", "=", "[", "]", "\\", ";", "'", ",", ".", "/"] as const;
const namedKeys = [
  "Plus",
  "Up",
  "Down",
  "Left",
  "Right",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Backspace",
  "Delete",
  "Insert",
  "Enter",
  "Tab",
  "Space",
  "Escape",
] as const;
const functionKey = /^F([1-9]|1[0-9]|2[0-4])$/;

const aliases: Readonly<Record<string, string>> = {
  return: "Enter",
  esc: "Escape",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  del: "Delete",
  pgup: "PageUp",
  pgdn: "PageDown",
};

const named: ReadonlyMap<string, string> = new Map([
  ...namedKeys.map((name) => [name.toLowerCase(), name] as const),
  ...Object.entries(aliases),
]);

function keyName(token: string): string | null {
  if (/^[a-z0-9]$/i.test(token)) {
    return token.toUpperCase();
  }
  if ((punctuation as readonly string[]).includes(token)) {
    return token;
  }
  const upper = token.toUpperCase();
  if (functionKey.test(upper)) {
    return upper;
  }
  return named.get(token.toLowerCase()) ?? null;
}

export function parseChord(text: string): Chord | null {
  if (text.length === 0 || text.length > 48) {
    return null;
  }
  const tokens = text.split("+");
  const last = tokens.pop();
  const key = last === undefined ? null : keyName(last.trim());
  if (key === null) {
    return null;
  }
  const chord = { key, ctrl: false, alt: false, shift: false, meta: false };
  for (const raw of tokens) {
    const token = raw.trim().toLowerCase();
    const modifier =
      token === "ctrl" || token === "control"
        ? "ctrl"
        : token === "alt" || token === "option"
          ? "alt"
          : token === "shift"
            ? "shift"
            : token === "command" || token === "cmd" || token === "meta" || token === "super"
              ? "meta"
              : null;
    if (modifier === null || chord[modifier]) {
      return null;
    }
    chord[modifier] = true;
  }
  return chord;
}

export function chordId(chord: Chord): string {
  return [
    chord.ctrl ? "Ctrl" : null,
    chord.alt ? "Alt" : null,
    chord.shift ? "Shift" : null,
    chord.meta ? "Meta" : null,
    chord.key,
  ]
    .filter((part) => part !== null)
    .join("+");
}

export function sameChord(left: Chord, right: Chord): boolean {
  return chordId(left) === chordId(right);
}

export function accelerator(chord: Chord, os: Os): string {
  const meta = os === "mac" ? "Command" : "Super";
  return chordId(chord).replace("Meta", meta);
}

export interface KeyPress {
  readonly key: string;
  readonly code?: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly isComposing?: boolean;
  readonly getModifierState?: (key: "AltGraph") => boolean;
}

const codes: Readonly<Record<string, string>> = {
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  NumpadAdd: "Plus",
  NumpadSubtract: "-",
  NumpadDecimal: ".",
  NumpadDivide: "/",
  NumpadEnter: "Enter",
};

const eventKeys: Readonly<Record<string, string>> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Enter: "Enter",
  Tab: "Tab",
  " ": "Space",
  Escape: "Escape",
};

export const modifierKeys: ReadonlySet<string> = new Set([
  "Meta",
  "Control",
  "Alt",
  "Shift",
  "AltGraph",
  "CapsLock",
  "Fn",
  "FnLock",
  "OS",
  "Hyper",
  "Super",
]);

function keyOf(press: KeyPress): string | null {
  const { key, code = "" } = press;
  if (/^[a-z]$/i.test(key)) {
    return key.toUpperCase();
  }
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter !== undefined) {
    return letter;
  }
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code)?.[1];
  if (digit !== undefined) {
    return digit;
  }
  if (functionKey.test(key)) {
    return key;
  }
  const special = eventKeys[key] ?? codes[code];
  if (special !== undefined) {
    return special;
  }
  if (key === "+") {
    return "Plus";
  }
  return /^[0-9]$/.test(key) || (punctuation as readonly string[]).includes(key) ? key : null;
}

export function chordOf(press: KeyPress, os: Os): Chord | null {
  if (
    press.isComposing === true ||
    press.key === "Process" ||
    press.key === "Dead" ||
    modifierKeys.has(press.key)
  ) {
    return null;
  }
  const key = keyOf(press);
  if (key === null) {
    return null;
  }
  if (
    os !== "mac" &&
    press.getModifierState?.("AltGraph") === true &&
    !/^[a-z0-9]$/i.test(press.key)
  ) {
    return null;
  }
  return {
    key,
    ctrl: press.ctrlKey,
    alt: press.altKey,
    shift: press.shiftKey,
    meta: press.metaKey,
  };
}

const macKeys: Readonly<Record<string, string>> = {
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
  Enter: "↩",
  Backspace: "⌫",
  Delete: "⌦",
  Tab: "⇥",
  Escape: "Esc",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Plus: "+",
};

const otherKeys: Readonly<Record<string, string>> = {
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
  Escape: "Esc",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Plus: "+",
};

function metaName(os: Os): string {
  switch (os) {
    case "mac":
      return "⌘";
    case "windows":
      return "Win";
    case "linux":
      return "Super";
    case "other":
      return "Meta";
  }
}

export interface Held {
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
}

export function modifierCaps(held: Held, os: Os): readonly string[] {
  if (os === "mac") {
    return [
      held.ctrl ? "⌃" : null,
      held.alt ? "⌥" : null,
      held.shift ? "⇧" : null,
      held.meta ? "⌘" : null,
    ].filter((cap) => cap !== null);
  }
  return [
    held.ctrl ? "Ctrl" : null,
    held.alt ? "Alt" : null,
    held.shift ? "Shift" : null,
    held.meta ? metaName(os) : null,
  ].filter((cap) => cap !== null);
}

export function keyCap(key: string, os: Os): string {
  return (os === "mac" ? macKeys : otherKeys)[key] ?? key;
}

export function keyCaps(chord: Chord, os: Os): readonly string[] {
  return [...modifierCaps(chord, os), keyCap(chord.key, os)];
}

export function chordText(chord: Chord, os: Os): string {
  return keyCaps(chord, os).join(os === "mac" ? "" : "+");
}

export type Reserved =
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "pasteAndMatchStyle"
  | "selectAll"
  | "quit"
  | "close"
  | "hide"
  | "hideOthers"
  | "minimize"
  | "fullScreen"
  | "system";

const macReserved: readonly (readonly [string, Reserved])[] = [
  ["Meta+Z", "undo"],
  ["Shift+Meta+Z", "redo"],
  ["Meta+X", "cut"],
  ["Meta+C", "copy"],
  ["Meta+V", "paste"],
  ["Alt+Shift+Meta+V", "pasteAndMatchStyle"],
  ["Meta+A", "selectAll"],
  ["Meta+Q", "quit"],
  ["Shift+Meta+W", "close"],
  ["Meta+H", "hide"],
  ["Alt+Meta+H", "hideOthers"],
  ["Meta+M", "minimize"],
  ["Ctrl+Meta+F", "fullScreen"],
  ["Meta+Tab", "system"],
  ["Shift+Meta+Tab", "system"],
  ["Meta+Space", "system"],
  ["Ctrl+Space", "system"],
  ["Alt+Meta+Space", "system"],
  ["Meta+`", "system"],
  ["Shift+Meta+`", "system"],
  ["Shift+Meta+3", "system"],
  ["Shift+Meta+4", "system"],
  ["Shift+Meta+5", "system"],
  ["Alt+Meta+Escape", "system"],
  ["Ctrl+Meta+Q", "system"],
  ["Alt+Meta+D", "system"],
];

const otherReserved: readonly (readonly [string, Reserved])[] = [
  ["Ctrl+Z", "undo"],
  ["Ctrl+Y", "redo"],
  ["Ctrl+Shift+Z", "redo"],
  ["Ctrl+X", "cut"],
  ["Ctrl+C", "copy"],
  ["Ctrl+V", "paste"],
  ["Ctrl+A", "selectAll"],
  ["Ctrl+Q", "quit"],
  ["Ctrl+Shift+W", "close"],
  ["Alt+F4", "close"],
  ["Ctrl+M", "minimize"],
  ["F11", "fullScreen"],
  ["Alt+Tab", "system"],
  ["Alt+Shift+Tab", "system"],
  ["Alt+Space", "system"],
  ["Ctrl+Alt+Delete", "system"],
  ["Ctrl+Escape", "system"],
  ["Ctrl+Shift+Escape", "system"],
  ["Meta+L", "system"],
  ["Meta+D", "system"],
  ["Meta+E", "system"],
  ["Meta+R", "system"],
  ["Meta+Tab", "system"],
  ["Meta+Space", "system"],
];

const reservedBy = {
  mac: new Map(macReserved),
  other: new Map(otherReserved),
} as const;

function digitsWith(modifier: string): readonly string[] {
  return ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => `${modifier}+${digit}`);
}

const browserKeeps = {
  mac: new Set([
    "Meta+N",
    "Shift+Meta+N",
    "Meta+T",
    "Shift+Meta+T",
    "Meta+W",
    "Shift+Meta+W",
    "Ctrl+Tab",
    "Ctrl+Shift+Tab",
    "Meta+,",
    "Alt+Meta+I",
    "F6",
    "Shift+F6",
    ...digitsWith("Meta"),
  ]),
  other: new Set([
    "Ctrl+N",
    "Ctrl+Shift+N",
    "Ctrl+T",
    "Ctrl+Shift+T",
    "Ctrl+W",
    "Ctrl+F4",
    "Ctrl+Shift+W",
    "Ctrl+Tab",
    "Ctrl+Shift+Tab",
    "Ctrl+PageUp",
    "Ctrl+PageDown",
    "Ctrl+Shift+I",
    "F6",
    "Shift+F6",
    ...digitsWith("Ctrl"),
  ]),
} as const;

function family(os: Os): "mac" | "other" {
  return os === "mac" ? "mac" : "other";
}

export function reservedOf(chord: Chord, os: Os): Reserved | null {
  return reservedBy[family(os)].get(chordId(chord)) ?? null;
}

export function keptByBrowser(chord: Chord, os: Os): boolean {
  return browserKeeps[family(os)].has(chordId(chord));
}

export function isPlain(chord: Chord): boolean {
  return !chord.ctrl && !chord.alt && !chord.meta && !functionKey.test(chord.key);
}

export const caretKeys: ReadonlySet<string> = new Set([
  "Up",
  "Down",
  "Left",
  "Right",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Backspace",
  "Delete",
  "Enter",
  "Tab",
  "Space",
]);

export function onHost(command: Command, host: Host): boolean {
  return host === "desktop" || !command.desktop;
}

function parsed(list: readonly string[]): readonly Chord[] {
  const seen = new Set<string>();
  const found: Chord[] = [];
  for (const text of list) {
    const chord = parseChord(text);
    if (chord !== null && !seen.has(chordId(chord)) && found.length < maxChords) {
      seen.add(chordId(chord));
      found.push(chord);
    }
  }
  return found;
}

export function defaultChords(command: Command, os: Os, host: Host): readonly Chord[] {
  const chords = parsed(os === "mac" ? command.mac : command.other);
  return host === "web" ? chords.filter((chord) => !keptByBrowser(chord, os)) : chords;
}

export function parseKeymap(value: unknown): Keymap {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return noKeys;
  }
  const found: Partial<Record<CommandId, readonly string[]>> = {};
  for (const [id, list] of Object.entries(value)) {
    if (isCommandId(id) && Array.isArray(list)) {
      found[id] = parsed(list.filter((item): item is string => typeof item === "string")).map(
        chordId,
      );
    }
  }
  return found;
}

export function sameKeymap(left: Keymap, right: Keymap): boolean {
  const ids = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...ids].every((id) => {
    const a = isCommandId(id) ? left[id] : undefined;
    const b = isCommandId(id) ? right[id] : undefined;
    return (
      a !== undefined &&
      b !== undefined &&
      a.length === b.length &&
      a.every((chord, at) => chord === b[at])
    );
  });
}

export interface Bound {
  readonly chord: Chord;
  readonly takenBy: CommandId | null;
}

export interface Binding {
  readonly command: Command;
  readonly keys: readonly Bound[];
  readonly defaults: readonly Chord[];
  readonly customized: boolean;
}

export interface Keys {
  readonly os: Os;
  readonly host: Host;
  readonly keymap: Keymap;
  readonly bindings: ReadonlyMap<CommandId, Binding>;
  readonly owners: ReadonlyMap<string, CommandId>;
}

export function resolveKeys(keymap: Keymap, os: Os, host: Host): Keys {
  const present = commands.filter((command) => onHost(command, host));
  const lists = new Map(
    present.map((command) => {
      const custom = keymap[command.id];
      return [
        command.id,
        custom === undefined ? defaultChords(command, os, host) : parsed(custom),
      ] as const;
    }),
  );
  const owners = new Map<string, CommandId>();
  const claim = (customized: boolean): void => {
    for (const command of present) {
      if ((keymap[command.id] !== undefined) !== customized) {
        continue;
      }
      for (const chord of lists.get(command.id) ?? []) {
        if (!owners.has(chordId(chord))) {
          owners.set(chordId(chord), command.id);
        }
      }
    }
  };
  claim(true);
  claim(false);
  const bindings = new Map(
    present.map((command) => {
      const keys = (lists.get(command.id) ?? []).map((chord) => {
        const owner = owners.get(chordId(chord));
        return { chord, takenBy: owner === undefined || owner === command.id ? null : owner };
      });
      return [
        command.id,
        {
          command,
          keys,
          defaults: defaultChords(command, os, host),
          customized: keymap[command.id] !== undefined,
        },
      ] as const;
    }),
  );
  return { os, host, keymap, bindings, owners };
}

export function commandAt(keys: Keys, chord: Chord): CommandId | null {
  return keys.owners.get(chordId(chord)) ?? null;
}

export function chordsOf(keys: Keys, id: CommandId): readonly Chord[] {
  return (keys.bindings.get(id)?.keys ?? [])
    .filter((bound) => bound.takenBy === null)
    .map((bound) => bound.chord);
}

export function shortcutOf(keys: Keys, id: CommandId): string | null {
  const [first] = chordsOf(keys, id);
  return first === undefined ? null : chordText(first, keys.os);
}

export type Verdict =
  | { readonly kind: "free" }
  | { readonly kind: "same" }
  | { readonly kind: "taken"; readonly by: CommandId }
  | { readonly kind: "reserved"; readonly what: Reserved }
  | { readonly kind: "browser" }
  | { readonly kind: "plain" };

export function verdictOf(
  keys: Keys,
  target: CommandId,
  chord: Chord,
  replacing: Chord | null = null,
): Verdict {
  if (isPlain(chord)) {
    return { kind: "plain" };
  }
  const reserved = reservedOf(chord, keys.os);
  if (reserved !== null) {
    return { kind: "reserved", what: reserved };
  }
  if (keys.host === "web" && keptByBrowser(chord, keys.os)) {
    return { kind: "browser" };
  }
  const own = keys.bindings.get(target)?.keys ?? [];
  const owner = commandAt(keys, chord);
  if (owner === target || (replacing !== null && sameChord(replacing, chord))) {
    return { kind: "same" };
  }
  if (owner !== null) {
    return { kind: "taken", by: owner };
  }
  return own.some((bound) => sameChord(bound.chord, chord)) ? { kind: "same" } : { kind: "free" };
}

function listOf(keys: Keys, id: CommandId): readonly Chord[] {
  return (keys.bindings.get(id)?.keys ?? []).map((bound) => bound.chord);
}

function without(keymap: Keymap, id: CommandId): Keymap {
  return Object.fromEntries(Object.entries(keymap).filter(([known]) => known !== id));
}

function withList(keymap: Keymap, keys: Keys, id: CommandId, list: readonly Chord[]): Keymap {
  const binding = keys.bindings.get(id);
  const ids = list.slice(0, maxChords).map(chordId);
  const defaults = new Set((binding?.defaults ?? []).map(chordId));
  return ids.length === defaults.size && ids.every((chord) => defaults.has(chord))
    ? without(keymap, id)
    : { ...keymap, [id]: ids };
}

export function assign(
  keymap: Keymap,
  keys: Keys,
  target: CommandId,
  chord: Chord,
  replacing: Chord | null,
): Keymap {
  let next = keymap;
  const owner = commandAt(keys, chord);
  if (owner !== null && owner !== target) {
    next = withList(
      next,
      keys,
      owner,
      listOf(keys, owner).filter((other) => !sameChord(other, chord)),
    );
  }
  const current = listOf(keys, target).filter((other) => !sameChord(other, chord));
  const at = replacing === null ? -1 : current.findIndex((other) => sameChord(other, replacing));
  const list =
    at === -1 ? [...current, chord] : current.map((other, index) => (index === at ? chord : other));
  return withList(next, keys, target, list);
}

export function unassign(keymap: Keymap, keys: Keys, target: CommandId, chord: Chord): Keymap {
  return withList(
    keymap,
    keys,
    target,
    listOf(keys, target).filter((other) => !sameChord(other, chord)),
  );
}

export function restore(keymap: Keymap, keys: Keys, target: CommandId): Keymap {
  let next = keymap;
  const binding = keys.bindings.get(target);
  for (const chord of binding?.defaults ?? []) {
    const owner = commandAt(keys, chord);
    if (owner !== null && owner !== target) {
      next = withList(
        next,
        keys,
        owner,
        listOf(keys, owner).filter((other) => !sameChord(other, chord)),
      );
    }
  }
  return without(next, target);
}

export function chordTerms(chord: Chord, os: Os): readonly string[] {
  const caps = keyCaps(chord, os);
  return [
    caps.join(""),
    caps.join("+"),
    caps.join(" "),
    chordId(chord),
    accelerator(chord, os),
  ].map((term) => term.toLowerCase());
}
