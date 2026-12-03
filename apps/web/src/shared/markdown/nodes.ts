export type MdInline =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "code" | "key"; readonly text: string }
  | {
      readonly type: "strong" | "em" | "strike" | "mark" | "sub" | "sup";
      readonly children: readonly MdInline[];
    }
  | {
      readonly type: "link";
      readonly href: string;
      readonly title: string | null;
      readonly children: readonly MdInline[];
    }
  | { readonly type: "image"; readonly src: string; readonly alt: string }
  | { readonly type: "break"; readonly hard: boolean }
  | { readonly type: "emoji"; readonly text: string; readonly name: string }
  | { readonly type: "abbr"; readonly title: string; readonly children: readonly MdInline[] }
  | { readonly type: "noteRef"; readonly id: number; readonly sub: number };

export type MdAlign = "left" | "center" | "right" | null;

export type MdCells = readonly (readonly MdInline[])[];

export interface MdListItem {
  readonly checked: boolean | null;
  readonly children: readonly MdBlock[];
}

export interface MdTerm {
  readonly term: readonly MdInline[];
  readonly details: readonly (readonly MdBlock[])[];
}

export interface MdNote {
  readonly id: number;
  readonly refs: number;
  readonly children: readonly MdBlock[];
}

export const calloutKinds = [
  "note",
  "info",
  "tip",
  "important",
  "warning",
  "caution",
  "danger",
  "details",
] as const;

export type MdCalloutKind = (typeof calloutKinds)[number];

export function calloutKindOf(word: string): MdCalloutKind | null {
  const lower = word.toLowerCase();
  return calloutKinds.find((kind) => kind === lower) ?? null;
}

export type MdBlock =
  | { readonly type: "paragraph" | "plain"; readonly children: readonly MdInline[] }
  | {
      readonly type: "heading";
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly children: readonly MdInline[];
    }
  | { readonly type: "code"; readonly lang: string; readonly text: string }
  | { readonly type: "quote"; readonly children: readonly MdBlock[] }
  | {
      readonly type: "list";
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly MdListItem[];
    }
  | {
      readonly type: "table";
      readonly align: readonly MdAlign[];
      readonly head: MdCells;
      readonly rows: readonly MdCells[];
    }
  | { readonly type: "rule" }
  | { readonly type: "terms"; readonly items: readonly MdTerm[] }
  | {
      readonly type: "callout";
      readonly kind: MdCalloutKind;
      readonly title: readonly MdInline[] | null;
      readonly children: readonly MdBlock[];
    }
  | { readonly type: "notes"; readonly items: readonly MdNote[] };
