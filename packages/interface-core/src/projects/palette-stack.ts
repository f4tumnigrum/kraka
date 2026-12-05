import { classifyInput, splitTyped } from "./palette-input";

export type FolderPurpose = "add" | "destination" | "location";

export type PaletteView =
  | { readonly kind: "sources" }
  | { readonly kind: "folder"; readonly purpose: FolderPurpose }
  | { readonly kind: "repository" }
  | { readonly kind: "create" };

export interface PaletteLevel {
  readonly view: PaletteView;
  readonly input: string;
  readonly location?: string;
}

export interface PaletteClone {
  readonly source: string;
  readonly name: string;
}

export interface PaletteState {
  readonly stack: readonly PaletteLevel[];
  readonly clone: PaletteClone | null;
  readonly parent: string | null;
  readonly git: boolean;
}

export type PaletteAction =
  | {
      readonly kind: "open";
      readonly view: PaletteView;
      readonly input: string;
      readonly location?: string;
    }
  | { readonly kind: "type"; readonly input: string }
  | { readonly kind: "locate"; readonly location: string; readonly input: string }
  | { readonly kind: "back" }
  | { readonly kind: "jump"; readonly depth: number }
  | { readonly kind: "clone"; readonly clone: PaletteClone; readonly location?: string }
  | { readonly kind: "parent"; readonly parent: string }
  | { readonly kind: "git"; readonly git: boolean }
  | { readonly kind: "reset"; readonly view: PaletteView; readonly input: string };

export function paletteStart(view: PaletteView = { kind: "sources" }, input = ""): PaletteState {
  const root: PaletteLevel = { view: { kind: "sources" }, input: "" };
  return {
    stack: view.kind === "sources" ? [{ view, input }] : [root, { view, input }],
    clone: null,
    parent: null,
    git: true,
  };
}

export function topOf(state: PaletteState): PaletteLevel {
  return state.stack.at(-1) ?? { view: { kind: "sources" }, input: "" };
}

function retype(state: PaletteState, input: string): PaletteState {
  const top = topOf(state);
  if (top.view.kind === "sources") {
    const typed = classifyInput(input);
    const keep = state.stack.slice(0, -1);
    const root: PaletteLevel = { view: top.view, input: "" };
    if (typed.kind === "path") {
      const folder: PaletteLevel =
        splitTyped(typed.text) === null
          ? { view: { kind: "folder", purpose: "add" }, input: typed.text }
          : { view: { kind: "folder", purpose: "add" }, input: "", location: typed.text };
      return { ...state, stack: [...keep, root, folder] };
    }
    if (typed.kind === "repository")
      return {
        ...state,
        stack: [...keep, root, { view: { kind: "repository" }, input: typed.text }],
      };
  }
  return { ...state, stack: [...state.stack.slice(0, -1), { ...top, input }] };
}

export function paletteStep(state: PaletteState, action: PaletteAction): PaletteState | null {
  switch (action.kind) {
    case "open": {
      const level: PaletteLevel =
        action.location === undefined
          ? { view: action.view, input: action.input }
          : { view: action.view, input: action.input, location: action.location };
      return { ...state, stack: [...state.stack, level] };
    }
    case "type":
      return retype(state, action.input);
    case "locate": {
      const top = topOf(state);
      return {
        ...state,
        stack: [
          ...state.stack.slice(0, -1),
          { view: top.view, input: action.input, location: action.location },
        ],
      };
    }
    case "back":
      return state.stack.length <= 1 ? null : { ...state, stack: state.stack.slice(0, -1) };
    case "jump":
      return action.depth < 0 || action.depth >= state.stack.length
        ? state
        : { ...state, stack: state.stack.slice(0, action.depth + 1) };
    case "clone":
      return {
        ...state,
        clone: action.clone,
        stack: [
          ...state.stack,
          action.location === undefined
            ? { view: { kind: "folder", purpose: "destination" }, input: "" }
            : {
                view: { kind: "folder", purpose: "destination" },
                input: "",
                location: action.location,
              },
        ],
      };
    case "parent": {
      const below = state.stack.slice(0, -1);
      const top = topOf(state);
      const back = top.view.kind === "folder" && top.view.purpose === "location";
      return { ...state, parent: action.parent, stack: back ? below : state.stack };
    }
    case "git":
      return { ...state, git: action.git };
    case "reset":
      return paletteStart(action.view, action.input);
  }
}
