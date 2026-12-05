import type { ThemeRegistration } from "@shikijs/core";

export const themeName = "kraka";

export const tokenKinds = [
  "plain",
  "comment",
  "keyword",
  "string",
  "number",
  "function",
  "type",
  "parameter",
  "property",
  "tag",
  "attribute",
  "operator",
  "escape",
  "inserted",
  "deleted",
  "heading",
  "link",
] as const;

export type TokenKind = (typeof tokenKinds)[number];

const scopes: Readonly<Record<TokenKind, readonly string[]>> = {
  plain: ["meta.embedded", "source.groovy.embedded", "meta.template.expression"],
  comment: ["comment", "punctuation.definition.comment"],
  keyword: [
    "keyword",
    "storage",
    "variable.language",
    "keyword.operator.new",
    "keyword.operator.expression",
    "keyword.operator.word",
    "keyword.operator.wordlike",
    "keyword.operator.logical.python",
  ],
  string: ["string", "punctuation.definition.string", "markup.inline.raw", "markup.fenced_code"],
  number: [
    "constant.numeric",
    "constant.language",
    "constant.other",
    "constant.character",
    "support.constant",
    "keyword.other.unit",
  ],
  function: [
    "entity.name.function",
    "support.function",
    "variable.function",
    "entity.name.command",
  ],
  type: [
    "entity.name.type",
    "entity.name.class",
    "entity.name.namespace",
    "entity.other.inherited-class",
    "support.type",
    "support.class",
  ],
  parameter: ["variable.parameter"],
  property: [
    "variable.other.property",
    "variable.other.object.property",
    "variable.other.member",
    "support.type.property-name",
    "punctuation.support.type.property-name",
    "meta.object-literal.key",
    "entity.name.tag.yaml",
    "support.variable.property",
  ],
  tag: ["entity.name.tag", "punctuation.definition.tag", "support.class.component"],
  attribute: ["entity.other.attribute-name"],
  operator: ["keyword.operator", "punctuation", "meta.brace"],
  escape: [
    "constant.character.escape",
    "string.regexp",
    "constant.other.placeholder",
    "punctuation.definition.template-expression",
    "punctuation.section.embedded",
  ],
  inserted: ["markup.inserted", "punctuation.definition.inserted"],
  deleted: ["markup.deleted", "punctuation.definition.deleted"],
  heading: ["markup.heading", "entity.name.section", "meta.diff.header", "meta.diff.range"],
  link: ["markup.underline.link", "string.other.link"],
};

function marker(index: number): string {
  return `#${index.toString(16).padStart(6, "0")}`;
}

export function kindOfColor(color: string | undefined): number {
  const index = color === undefined ? 0 : Number.parseInt(color.slice(1, 7), 16);
  return Number.isInteger(index) && index > 0 && index < tokenKinds.length ? index : 0;
}

export const codeTheme: ThemeRegistration = {
  name: themeName,
  type: "dark",
  colors: { "editor.foreground": marker(0), "editor.background": "#ffffff" },
  tokenColors: tokenKinds.map((kind, index) => ({
    scope: [...scopes[kind]],
    settings: { foreground: marker(index) },
  })),
};
