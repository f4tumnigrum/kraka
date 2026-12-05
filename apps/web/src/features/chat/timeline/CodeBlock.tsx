import { Check, Copy, WrapText } from "lucide-react";
import { memo, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  highlighter,
  tokenKinds,
  type CodeSession,
  type Packed,
} from "../../../shared/highlight/highlight";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";

const lineEnd = /\r?\n/u;
const unheard = (): (() => void) => () => undefined;
const still = (): number => 0;

export function useCodeRows(
  lang: string,
  code: string,
  lines: readonly string[],
  closed: boolean,
): (index: number) => Packed | undefined {
  const kept = closed ? highlighter.kept(lang, code) : undefined;
  const wanted = kept === undefined;
  const [session, setSession] = useState<CodeSession | null>(null);
  useEffect(() => {
    if (!wanted) {
      return;
    }
    const opened = highlighter.open(lang);
    setSession(opened);
    return () => {
      opened?.close();
      setSession(null);
    };
  }, [lang, wanted]);
  useEffect(() => {
    session?.update(code, lines, closed);
  }, [session, code, lines, closed]);
  useSyncExternalStore(session?.subscribe ?? unheard, session?.version ?? still, still);
  return kept === undefined ? (index) => session?.row(index) : (index) => kept[index];
}

export const CodeLine = memo(function CodeLine({
  text,
  row,
}: {
  readonly text: string;
  readonly row: Packed | undefined;
}) {
  if (row === undefined || row.length === 0) {
    return <span className="code-line">{text}</span>;
  }
  const parts: ReactNode[] = [];
  let at = 0;
  for (let index = 0; index + 1 < row.length && at < text.length; index += 2) {
    const end = Math.min(text.length, at + (row[index] ?? 0));
    const kind = tokenKinds[row[index + 1] ?? 0] ?? "plain";
    const piece = text.slice(at, end);
    parts.push(
      kind === "plain" ? (
        piece
      ) : (
        <span key={index} className={`syn-${kind}`}>
          {piece}
        </span>
      ),
    );
    at = end;
  }
  if (at < text.length) {
    parts.push(text.slice(at));
  }
  return <span className="code-line">{parts}</span>;
});

const tool =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-(--control-hover) hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-(--control-hover) aria-pressed:text-foreground";

export const CodeBlock = memo(function CodeBlock({
  lang,
  title,
  code,
  live,
}: {
  readonly lang: string;
  readonly title?: string;
  readonly code: string;
  readonly live: boolean;
}) {
  const text = useText();
  const { platform } = useTimelineScope();
  const lines = useMemo(() => code.split(lineEnd), [code]);
  const rows = useCodeRows(lang, code, lines, !live);
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => {
      setCopied(false);
    }, 1600);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
  return (
    <div data-slot="code-block" data-lang={lang === "" ? undefined : lang} className="md-code">
      <div className="md-code-bar">
        <span className="mr-auto min-w-0 truncate font-mono">
          {title ?? (lang === "" ? text.timeline.code : lang)}
        </span>
        <button
          type="button"
          className={tool}
          aria-label={text.timeline.wrap}
          aria-pressed={wrap}
          title={text.timeline.wrap}
          onClick={() => {
            setWrap((current) => !current);
          }}
        >
          <WrapText aria-hidden className="size-3.5 stroke-[1.8]" />
        </button>
        <button
          type="button"
          className={cn(tool, copied && "bg-(--control-hover) text-foreground")}
          aria-label={copied ? text.timeline.copied : text.timeline.copy}
          title={copied ? text.timeline.copied : text.timeline.copy}
          onClick={() => {
            void platform.copyText(code).then(
              () => {
                setCopied(true);
              },
              () => undefined,
            );
          }}
        >
          {copied ? (
            <Check aria-hidden className="size-3.5 stroke-[1.8]" />
          ) : (
            <Copy aria-hidden className="size-3.5 stroke-[1.8]" />
          )}
        </button>
      </div>
      <pre className={cn("code-lines", wrap && "code-wrap")}>
        <code>
          {lines.map((line, index) => (
            <CodeLine key={index} text={line} row={rows(index)} />
          ))}
        </code>
      </pre>
    </div>
  );
});
