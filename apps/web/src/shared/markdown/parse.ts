import MarkdownIt, { type Env, type Token } from "markdown-it";
import abbr from "markdown-it-abbr";
import container from "markdown-it-container";
import deflist from "markdown-it-deflist";
import { full as emoji } from "markdown-it-emoji";
import footnote from "markdown-it-footnote";
import mark from "markdown-it-mark";
import sub from "markdown-it-sub";
import sup from "markdown-it-sup";
import {
  calloutKindOf,
  type MdAlign,
  type MdBlock,
  type MdCalloutKind,
  type MdCells,
  type MdInline,
  type MdListItem,
  type MdNote,
} from "./nodes";

const lineBreaks = true;

const parser = new MarkdownIt({ html: false, linkify: true, breaks: lineBreaks, typographer: true })
  .use(footnote)
  .use(deflist)
  .use(abbr)
  .use(mark)
  .use(sub)
  .use(sup)
  .use(emoji, { shortcuts: {} })
  .use(container, "callout", { validate: (params) => calloutOf(params) !== null });
parser.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });

const taskMark = /^\[([ xX])\][ \t]+/;
const alertMark = /^\[!([A-Za-z]+)\][ \t]*/;
const space = /\s/u;

function attribute(token: Token, name: string): string | null {
  const value = token.attrGet(name);
  return value === null ? null : String(value);
}

function metaOf(token: Token, name: string): number {
  const value = token.meta?.[name];
  return typeof value === "number" ? value : 0;
}

function calloutOf(
  params: string,
): { readonly kind: MdCalloutKind; readonly title: string } | null {
  const info = params.trim();
  const end = info.search(space);
  const kind = calloutKindOf(end === -1 ? info : info.slice(0, end));
  return kind === null ? null : { kind, title: end === -1 ? "" : info.slice(end).trim() };
}

const tags = /<kbd>([^<>]{1,40})<\/kbd>|<br\s*\/?>/giu;

function tagged(content: string): MdInline[] {
  const out: MdInline[] = [];
  let from = 0;
  for (const found of content.matchAll(tags)) {
    if (found.index > from) {
      out.push({ type: "text", text: content.slice(from, found.index) });
    }
    out.push(
      found[1] === undefined ? { type: "break", hard: true } : { type: "key", text: found[1] },
    );
    from = found.index + found[0].length;
  }
  if (from < content.length) {
    out.push({ type: "text", text: content.slice(from) });
  }
  return out;
}

function inlinesOf(tokens: readonly Token[]): MdInline[] {
  let at = 0;
  const walk = (until: string | null): MdInline[] => {
    const out: MdInline[] = [];
    while (at < tokens.length) {
      const token = tokens[at];
      at += 1;
      if (token === undefined || token.type === until) {
        break;
      }
      switch (token.type) {
        case "code_inline":
          out.push({ type: "code", text: token.content });
          break;
        case "softbreak":
          out.push({ type: "break", hard: lineBreaks });
          break;
        case "hardbreak":
          out.push({ type: "break", hard: true });
          break;
        case "strong_open":
          out.push({ type: "strong", children: walk("strong_close") });
          break;
        case "em_open":
          out.push({ type: "em", children: walk("em_close") });
          break;
        case "s_open":
          out.push({ type: "strike", children: walk("s_close") });
          break;
        case "mark_open":
          out.push({ type: "mark", children: walk("mark_close") });
          break;
        case "sub_open":
          out.push({ type: "sub", children: walk("sub_close") });
          break;
        case "sup_open":
          out.push({ type: "sup", children: walk("sup_close") });
          break;
        case "abbr_open":
          out.push({
            type: "abbr",
            title: attribute(token, "title") ?? "",
            children: walk("abbr_close"),
          });
          break;
        case "emoji":
          out.push({ type: "emoji", text: token.content, name: token.markup });
          break;
        case "footnote_ref":
          out.push({ type: "noteRef", id: metaOf(token, "id"), sub: metaOf(token, "subId") });
          break;
        case "link_open":
          out.push({
            type: "link",
            href: attribute(token, "href") ?? "",
            title: attribute(token, "title"),
            children: walk("link_close"),
          });
          break;
        case "image":
          out.push({ type: "image", src: attribute(token, "src") ?? "", alt: token.content });
          break;
        default:
          out.push(...tagged(token.content));
      }
    }
    return out;
  };
  return walk(null);
}

function titleOf(source: string): readonly MdInline[] | null {
  if (source === "") {
    return null;
  }
  const [line] = parser.parseInline(source, {});
  return inlinesOf(line?.children ?? []);
}

function alignOf(token: Token): MdAlign {
  const style = attribute(token, "style") ?? "";
  return style.includes("center")
    ? "center"
    : style.includes("right")
      ? "right"
      : style.includes("left")
        ? "left"
        : null;
}

function taskOf(children: readonly MdBlock[]): MdListItem {
  const [first, ...rest] = children;
  if (first?.type !== "paragraph" && first?.type !== "plain") {
    return { checked: null, children };
  }
  const [lead, ...inline] = first.children;
  const match = lead?.type === "text" ? taskMark.exec(lead.text) : null;
  if (lead?.type !== "text" || match === null) {
    return { checked: null, children };
  }
  const text = lead.text.slice(match[0].length);
  return {
    checked: match[1] !== " ",
    children: [
      { type: first.type, children: text === "" ? inline : [{ type: "text", text }, ...inline] },
      ...rest,
    ],
  };
}

function quoteOf(children: readonly MdBlock[]): MdBlock {
  const [first, ...rest] = children;
  const lead = first?.type === "paragraph" ? first.children[0] : undefined;
  const match = lead?.type === "text" ? alertMark.exec(lead.text) : null;
  const kind = match === null ? null : calloutKindOf(match[1] ?? "");
  if (first?.type !== "paragraph" || lead?.type !== "text" || match === null || kind === null) {
    return { type: "quote", children };
  }
  const tail = lead.text.slice(match[0].length);
  const line: MdInline[] = [
    ...(tail === "" ? [] : [{ type: "text", text: tail } as const]),
    ...first.children.slice(1),
  ];
  const cut = line.findIndex((inline) => inline.type === "break");
  const title = cut === -1 ? line : line.slice(0, cut);
  const body = cut === -1 ? [] : line.slice(cut + 1);
  return {
    type: "callout",
    kind,
    title: title.length === 0 ? null : title,
    children: body.length === 0 ? rest : [{ type: "paragraph", children: body }, ...rest],
  };
}

interface Parsed {
  readonly nodes: readonly MdBlock[];
  readonly starts: readonly number[];
  readonly references: boolean;
}

function blocksOf(tokens: readonly Token[]): Omit<Parsed, "references"> {
  let at = 0;
  const starts: number[] = [];
  const anchors = new Map<number, number>();
  for (const token of tokens) {
    if (token.type === "footnote_anchor") {
      const id = metaOf(token, "id");
      anchors.set(id, (anchors.get(id) ?? 0) + 1);
    }
  }
  const inline = (): MdInline[] => {
    const token = tokens[at];
    if (token?.type !== "inline") {
      return [];
    }
    at += 1;
    return inlinesOf(token.children ?? []);
  };
  const cells = (
    until: string,
  ): { readonly cells: MdCells; readonly align: readonly MdAlign[] } => {
    const row: MdInline[][] = [];
    const align: MdAlign[] = [];
    while (at < tokens.length) {
      const token = tokens[at];
      at += 1;
      if (token === undefined || token.type === until) {
        break;
      }
      if (token.type === "th_open" || token.type === "td_open") {
        align.push(alignOf(token));
        row.push(inline());
      }
    }
    return { cells: row, align };
  };
  const walk = (until: string | null, top: boolean): MdBlock[] => {
    const out: MdBlock[] = [];
    const push = (token: Token, node: MdBlock): void => {
      if (top) {
        starts.push(token.map?.[0] ?? 0);
      }
      out.push(node);
    };
    while (at < tokens.length) {
      const token = tokens[at];
      at += 1;
      if (token === undefined || token.type === until) {
        break;
      }
      switch (token.type) {
        case "paragraph_open":
          push(token, { type: token.hidden ? "plain" : "paragraph", children: inline() });
          break;
        case "heading_open": {
          const level = Number(token.tag.slice(1));
          push(token, {
            type: "heading",
            level:
              level === 1 || level === 2 || level === 3 || level === 4 || level === 5 ? level : 6,
            children: inline(),
          });
          break;
        }
        case "fence":
          push(token, {
            type: "code",
            lang: token.info.trim().split(/\s+/u)[0] ?? "",
            text: token.content.endsWith("\n") ? token.content.slice(0, -1) : token.content,
          });
          break;
        case "code_block":
          push(token, {
            type: "code",
            lang: "",
            text: token.content.endsWith("\n") ? token.content.slice(0, -1) : token.content,
          });
          break;
        case "blockquote_open":
          push(token, quoteOf(walk("blockquote_close", false)));
          break;
        case "container_callout_open": {
          const callout = calloutOf(token.info);
          push(token, {
            type: "callout",
            kind: callout?.kind ?? "note",
            title: titleOf(callout?.title ?? ""),
            children: walk("container_callout_close", false),
          });
          break;
        }
        case "bullet_list_open":
        case "ordered_list_open": {
          const ordered = token.type === "ordered_list_open";
          const close = ordered ? "ordered_list_close" : "bullet_list_close";
          const items: MdListItem[] = [];
          while (at < tokens.length) {
            const item = tokens[at];
            at += 1;
            if (item === undefined || item.type === close) {
              break;
            }
            if (item.type === "list_item_open") {
              items.push(taskOf(walk("list_item_close", false)));
            }
          }
          push(token, {
            type: "list",
            ordered,
            start: Number(attribute(token, "start") ?? 1),
            items,
          });
          break;
        }
        case "dl_open": {
          const items: { readonly term: MdInline[]; readonly details: MdBlock[][] }[] = [];
          while (at < tokens.length) {
            const part = tokens[at];
            at += 1;
            if (part === undefined || part.type === "dl_close") {
              break;
            }
            if (part.type === "dt_open") {
              items.push({ term: inline(), details: [] });
            } else if (part.type === "dd_open") {
              const details = walk("dd_close", false);
              const last = items.at(-1);
              if (last === undefined) {
                items.push({ term: [], details: [details] });
              } else {
                last.details.push(details);
              }
            }
          }
          push(token, { type: "terms", items });
          break;
        }
        case "table_open": {
          let head: MdCells = [];
          let align: readonly MdAlign[] = [];
          const rows: MdCells[] = [];
          let body = false;
          while (at < tokens.length) {
            const part = tokens[at];
            at += 1;
            if (part === undefined || part.type === "table_close") {
              break;
            }
            if (part.type === "tbody_open") {
              body = true;
            } else if (part.type === "tr_open") {
              const row = cells("tr_close");
              if (body) {
                rows.push(row.cells);
              } else {
                head = row.cells;
                align = row.align;
              }
            }
          }
          push(token, { type: "table", align, head, rows });
          break;
        }
        case "footnote_block_open": {
          const items: MdNote[] = [];
          while (at < tokens.length) {
            const part = tokens[at];
            at += 1;
            if (part === undefined || part.type === "footnote_block_close") {
              break;
            }
            if (part.type === "footnote_open") {
              const id = metaOf(part, "id");
              items.push({
                id,
                refs: anchors.get(id) ?? 1,
                children: walk("footnote_close", false),
              });
            }
          }
          push(token, { type: "notes", items });
          break;
        }
        case "hr":
          push(token, { type: "rule" });
          break;
        case "inline":
          push(token, { type: "plain", children: inlinesOf(token.children ?? []) });
          break;
        default:
          if (token.nesting === 0 && token.content !== "") {
            push(token, { type: "paragraph", children: [{ type: "text", text: token.content }] });
          }
      }
    }
    return out;
  };
  return { nodes: walk(null, true), starts };
}

function defines(table: unknown): boolean {
  return typeof table === "object" && table !== null && Object.keys(table).length > 0;
}

export function parseBlocks(source: string): Parsed {
  const env: Env = {};
  const tokens = parser.parse(source, env);
  return {
    ...blocksOf(tokens),
    references:
      defines(env.references) || defines(env["footnotes"]) || defines(env["abbreviations"]),
  };
}

const kept = new Map<string, readonly MdBlock[]>();
let keptChars = 0;
const keepChars = 2_000_000;

export function parseMarkdown(text: string): readonly MdBlock[] {
  const known = kept.get(text);
  if (known !== undefined) {
    kept.delete(text);
    kept.set(text, known);
    return known;
  }
  const { nodes } = parseBlocks(text);
  kept.set(text, nodes);
  keptChars += text.length;
  for (const oldest of kept.keys()) {
    if (keptChars <= keepChars || kept.size <= 1) {
      break;
    }
    kept.delete(oldest);
    keptChars -= oldest.length;
  }
  return nodes;
}
