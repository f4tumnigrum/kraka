import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import { cn } from "../../../../lib/utils";
import { CodeLine, useCodeRows } from "../CodeBlock";

export interface PaneLine {
  readonly number: number;
  readonly text: string;
  readonly tone?: "dim" | "error";
}

function marked(text: string, mark: RegExp): ReactNode {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const found of text.matchAll(mark)) {
    if (found[0] === "") {
      continue;
    }
    if (found.index > at) {
      parts.push(text.slice(at, found.index));
    }
    parts.push(
      <mark key={found.index} className="tool-mark">
        {found[0]}
      </mark>,
    );
    at = found.index + found[0].length;
  }
  if (at < text.length) {
    parts.push(text.slice(at));
  }
  return <span className="code-line">{parts}</span>;
}

export const CodePane = memo(function CodePane({
  lines,
  lang = "",
  numbers = false,
  follow = false,
  wrap = false,
  mark = null,
  className,
}: {
  readonly lines: readonly PaneLine[];
  readonly lang?: string;
  readonly numbers?: boolean;
  readonly follow?: boolean;
  readonly wrap?: boolean;
  readonly mark?: RegExp | null;
  readonly className?: string;
}) {
  const texts = useMemo(() => lines.map((line) => line.text), [lines]);
  const code = useMemo(() => texts.join("\n"), [texts]);
  const rows = useCodeRows(lang, code, texts, true);
  const box = useRef<HTMLDivElement>(null);
  const digits = lines.reduce((most, line) => Math.max(most, String(line.number).length), 2);
  useEffect(() => {
    void code;
    if (follow && box.current !== null) {
      box.current.scrollTop = box.current.scrollHeight;
    }
  }, [follow, code]);
  return (
    <div
      data-slot="code-pane"
      className={cn("diff-view tool-pane", className)}
      style={{ ["--diff-digits" as string]: digits }}
    >
      <div ref={box} className={cn("diff-scroll tool-scroll", wrap && "tool-wrap")}>
        <div className="diff-lines">
          {lines.map((line, index) => (
            <div
              key={line.number}
              className={cn("diff-line", !numbers && "tool-bare")}
              data-tone={line.tone}
            >
              {numbers ? (
                <span className="diff-no" aria-hidden>
                  {String(line.number)}
                </span>
              ) : null}
              {mark === null ? (
                <CodeLine text={line.text} row={rows(index)} />
              ) : (
                marked(line.text, mark)
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

export function paneLines(text: string, first = 1): readonly PaneLine[] {
  const rows = text.split("\n");
  if (rows.at(-1) === "") {
    rows.pop();
  }
  return rows.map((row, index) => ({ number: first + index, text: row }));
}
