import {
  Check,
  ChevronRight,
  CornerLeftUp,
  Info,
  Lightbulb,
  MessageSquareWarning,
  OctagonAlert,
  ShieldAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { memo, useRef, type ReactNode } from "react";
import { cn } from "../../../lib/utils";
import {
  MarkdownStream,
  parseMarkdown,
  type MdAlign,
  type MdBlock,
  type MdCalloutKind,
  type MdInline,
  type MdNote,
} from "../../../shared/markdown/markdown";
import { useText } from "../../../shared/i18n/text";
import { CodeBlock } from "./CodeBlock";
import { useTimelineScope } from "./timeline-context";

const opened = new Set(["http:", "https:", "mailto:"]);

function addressOf(href: string): string | null {
  try {
    const url = new URL(href);
    return opened.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function Link({
  href,
  title,
  bare,
  children,
}: {
  readonly href: string;
  readonly title: string | null;
  readonly bare: boolean;
  readonly children: ReactNode;
}) {
  const text = useText();
  const { platform } = useTimelineScope();
  const address = addressOf(href);
  if (address === null) {
    return (
      <span
        className="md-link"
        data-blocked=""
        title={href === "" ? undefined : text.timeline.linkBlocked(href)}
      >
        {children}
      </span>
    );
  }
  return (
    <a
      className="md-link"
      data-bare={bare ? "" : undefined}
      href={address}
      title={title ?? address}
      rel="noreferrer"
      draggable={false}
      onClick={(event) => {
        event.preventDefault();
        platform.openLink(address);
      }}
      onAuxClick={(event) => {
        event.preventDefault();
      }}
    >
      {children}
    </a>
  );
}

function Picture({ src, alt }: { readonly src: string; readonly alt: string }) {
  const text = useText();
  return (
    <span className="md-image" title={src === "" ? undefined : text.timeline.imageBlocked(src)}>
      {alt === "" ? text.timeline.image : alt}
    </span>
  );
}

function jump(from: HTMLElement, selector: string): void {
  const target = from.closest('[data-slot="prose"]')?.querySelector<HTMLElement>(selector);
  if (target === null || target === undefined) {
    return;
  }
  target.scrollIntoView({ block: "nearest" });
  target.focus({ preventScroll: true });
}

function NoteRef({ id, sub }: { readonly id: number; readonly sub: number }) {
  const text = useText();
  return (
    <sup className="md-note-ref">
      <button
        type="button"
        data-note-ref={`${String(id)}:${String(sub)}`}
        aria-label={text.timeline.noteRef(id + 1)}
        onClick={(event) => {
          jump(event.currentTarget, `[data-note="${String(id)}"]`);
        }}
      >
        {id + 1}
      </button>
    </sup>
  );
}

function inlines(nodes: readonly MdInline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return node.text;
      case "code":
        return <code key={index}>{node.text}</code>;
      case "key":
        return <kbd key={index}>{node.text}</kbd>;
      case "strong":
        return <strong key={index}>{inlines(node.children)}</strong>;
      case "em":
        return <em key={index}>{inlines(node.children)}</em>;
      case "strike":
        return <s key={index}>{inlines(node.children)}</s>;
      case "mark":
        return <mark key={index}>{inlines(node.children)}</mark>;
      case "sub":
        return <sub key={index}>{inlines(node.children)}</sub>;
      case "sup":
        return <sup key={index}>{inlines(node.children)}</sup>;
      case "abbr":
        return (
          <abbr key={index} title={node.title}>
            {inlines(node.children)}
          </abbr>
        );
      case "emoji":
        return (
          <span key={index} className="md-emoji" title={`:${node.name}:`}>
            {node.text}
          </span>
        );
      case "noteRef":
        return <NoteRef key={index} id={node.id} sub={node.sub} />;
      case "link":
        return (
          <Link
            key={index}
            href={node.href}
            title={node.title}
            bare={node.children.every(
              (child) => child.type === "text" && !/\s/u.test(child.text) && child.text.length > 24,
            )}
          >
            {inlines(node.children)}
          </Link>
        );
      case "image":
        return <Picture key={index} src={node.src} alt={node.alt} />;
      case "break":
        return node.hard ? <br key={index} /> : "\n";
    }
  });
}

function sideOf(align: MdAlign): string | undefined {
  return align === "right" ? "text-right" : align === "center" ? "text-center" : undefined;
}

function blocks(nodes: readonly MdBlock[], live: boolean): ReactNode[] {
  return nodes.map((node, index) => (
    <Block key={index} node={node} live={live && index === nodes.length - 1} />
  ));
}

const calloutIcons: Readonly<Record<MdCalloutKind, LucideIcon>> = {
  note: Info,
  info: Info,
  tip: Lightbulb,
  important: MessageSquareWarning,
  warning: TriangleAlert,
  caution: OctagonAlert,
  danger: ShieldAlert,
  details: ChevronRight,
};

function Callout({
  node,
  live,
}: {
  readonly node: Extract<MdBlock, { type: "callout" }>;
  readonly live: boolean;
}) {
  const text = useText();
  const Icon = calloutIcons[node.kind];
  const label = text.timeline.callouts[node.kind];
  const head = (
    <>
      <Icon aria-hidden className="md-callout-icon" />
      <span className="min-w-0">{node.title === null ? label : inlines(node.title)}</span>
    </>
  );
  const body =
    node.children.length === 0 ? null : (
      <div className="md-callout-body">{blocks(node.children, live)}</div>
    );
  if (node.kind === "details") {
    return (
      <details className="md-callout" data-kind={node.kind}>
        <summary className="md-callout-title">{head}</summary>
        {body}
      </details>
    );
  }
  return (
    <div role="note" aria-label={label} className="md-callout" data-kind={node.kind}>
      <div className="md-callout-title">{head}</div>
      {body}
    </div>
  );
}

function Notes({ items, live }: { readonly items: readonly MdNote[]; readonly live: boolean }) {
  const text = useText();
  return (
    <section className="md-notes" aria-label={text.timeline.notes}>
      <ol>
        {items.map((item, index) => (
          <li key={item.id} data-note={item.id} tabIndex={-1}>
            <span className="md-note-number">{item.id + 1}</span>
            <div className="md-note-body">
              {blocks(item.children, live && index === items.length - 1)}
            </div>
            <span className="md-note-backs">
              {Array.from({ length: item.refs }, (_, sub) => (
                <button
                  key={sub}
                  type="button"
                  className="md-note-back"
                  aria-label={text.timeline.noteBack(sub + 1)}
                  onClick={(event) => {
                    jump(
                      event.currentTarget,
                      `[data-note-ref="${String(item.id)}:${String(sub)}"]`,
                    );
                  }}
                >
                  <CornerLeftUp aria-hidden className="size-[0.875em]" />
                  {item.refs > 1 ? <span>{sub + 1}</span> : null}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

const Block = memo(function Block({
  node,
  live,
}: {
  readonly node: MdBlock;
  readonly live: boolean;
}) {
  switch (node.type) {
    case "paragraph":
      return <p>{inlines(node.children)}</p>;
    case "plain":
      return <div className="md-plain">{inlines(node.children)}</div>;
    case "heading": {
      const Tag = `h${String(node.level)}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return <Tag>{inlines(node.children)}</Tag>;
    }
    case "code":
      return <CodeBlock lang={node.lang} code={node.text} live={live} />;
    case "quote":
      return <blockquote>{blocks(node.children, live)}</blockquote>;
    case "list": {
      const items = node.items.map((item, index) => (
        <li
          key={index}
          data-task={item.checked === null ? undefined : item.checked ? "done" : "open"}
        >
          {item.checked === null ? null : (
            <span role="checkbox" aria-checked={item.checked} aria-disabled className="md-check">
              {item.checked ? <Check aria-hidden className="size-[0.7em] stroke-[3]" /> : null}
            </span>
          )}
          {blocks(item.children, live && index === node.items.length - 1)}
        </li>
      ));
      return node.ordered ? <ol start={node.start}>{items}</ol> : <ul>{items}</ul>;
    }
    case "table":
      return (
        <div className="md-table">
          <table>
            <thead>
              <tr>
                {node.head.map((cell, index) => (
                  <th key={index} className={sideOf(node.align[index] ?? null)}>
                    {inlines(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {node.rows.map((row, at) => (
                <tr key={at}>
                  {row.map((cell, index) => (
                    <td key={index} className={sideOf(node.align[index] ?? null)}>
                      {inlines(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr />;
    case "terms":
      return (
        <dl>
          {node.items.map((item, index) => (
            <div key={index} className="md-term">
              <dt>{inlines(item.term)}</dt>
              {item.details.map((detail, at) => (
                <dd key={at}>
                  {blocks(
                    detail,
                    live && index === node.items.length - 1 && at === item.details.length - 1,
                  )}
                </dd>
              ))}
            </div>
          ))}
        </dl>
      );
    case "callout":
      return <Callout node={node} live={live} />;
    case "notes":
      return <Notes items={node.items} live={live} />;
  }
});

function useBlocks(text: string, live: boolean): readonly MdBlock[] {
  const stream = useRef<MarkdownStream | null>(null);
  if (stream.current === null) {
    if (!live) {
      return parseMarkdown(text);
    }
    stream.current = new MarkdownStream();
  }
  return stream.current.update(text, live);
}

export const Markdown = memo(function Markdown({
  text,
  live,
  muted = false,
}: {
  readonly text: string;
  readonly live: boolean;
  readonly muted?: boolean;
}) {
  const nodes = useBlocks(text, live);
  return (
    <div
      data-slot="prose"
      data-live={live ? "" : undefined}
      className={cn("md", muted && "md-muted")}
    >
      {blocks(nodes, live)}
    </div>
  );
});
