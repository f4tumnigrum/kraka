import { Copy } from "lucide-react";
import { useMemo } from "react";
import type { ThreadTool, ToolView } from "@kraka/interface-core";
import { useText } from "../../../../shared/i18n/text";
import { CodeLine, useCodeRows } from "../CodeBlock";
import { ActionButton } from "../MessageActions";
import { useTimelineScope } from "../timeline-context";
import { CodePane, type PaneLine, paneLines } from "./CodePane";
import { caption, card, inset, micro, strip } from "./tool-chrome";

const shown = 600;

function tailOf(text: string): { readonly lines: readonly PaneLine[]; readonly hidden: number } {
  const lines = paneLines(text);
  return lines.length <= shown
    ? { lines, hidden: 0 }
    : { lines: lines.slice(-shown), hidden: lines.length - shown };
}

export function CommandCard({
  tool,
  view,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "command" }>;
  readonly pending: boolean;
}) {
  const text = useText();
  const { platform } = useTimelineScope();
  const command = view.command ?? "";
  const lines = useMemo(() => command.split("\n"), [command]);
  const rows = useCodeRows("bash", command, lines, true);
  const output = useMemo(
    () => (view.output === null || view.output === "" ? null : tailOf(view.output)),
    [view.output],
  );
  const errors = useMemo(
    () =>
      view.errors === null || view.errors === ""
        ? null
        : paneLines(view.errors).map((line): PaneLine => ({ ...line, tone: "error" })),
    [view.errors],
  );
  const running = tool.status === "running";
  const notes = [
    view.note,
    view.background ? text.timeline.tools.background : null,
    view.truncated ? text.timeline.truncated : null,
    output !== null && output.hidden > 0 ? text.timeline.tools.moreLines(output.hidden) : null,
  ].filter((note) => note !== null);
  const copied = [view.output, view.errors].filter((part) => part !== null && part !== "");
  return (
    <div data-slot="tool-card" data-kind="command" className={card}>
      <div className="group/command flex min-w-0 items-start gap-1 py-1 pr-1 pl-2.5">
        <pre className="m-0 min-w-0 flex-1 py-0.5 font-mono text-code [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground [&_.code-line]:inline">
          <span aria-hidden className="text-muted-foreground/70 select-none">
            {"$ "}
          </span>
          {lines.map((line, index) => (
            <span key={`${String(index)}:${line}`}>
              {index === 0 ? null : "\n  "}
              <CodeLine text={line} row={rows(index)} />
            </span>
          ))}
        </pre>
        <span className="flex shrink-0 opacity-0 transition-opacity duration-150 group-focus-within/command:opacity-100 group-hover/command:opacity-100 [@media(hover:none)]:opacity-100">
          <ActionButton
            icon={Copy}
            label={text.timeline.tools.copyCommand}
            onAct={() => platform.copyText(command)}
          />
        </span>
      </div>
      {view.cwd === null && notes.length === 0 ? null : (
        <div className={`${strip} -mt-1.5 min-h-0 pb-1.5`}>
          {view.cwd === null ? null : (
            <span className="min-w-0 font-mono text-ui-micro [overflow-wrap:anywhere] text-muted-foreground">
              {view.cwd}
            </span>
          )}
          {notes.map((note) => (
            <span key={note} className={micro}>
              {note}
            </span>
          ))}
        </div>
      )}
      {output === null ? null : (
        <div className="group/output relative min-w-0">
          <CodePane lines={output.lines} follow className={inset} />
          <span className="absolute top-1 right-1 flex rounded-md bg-card/80 opacity-0 transition-opacity duration-150 group-focus-within/output:opacity-100 group-hover/output:opacity-100">
            <ActionButton
              icon={Copy}
              label={text.timeline.tools.copyOutput}
              onAct={() => platform.copyText(copied.join("\n"))}
            />
          </span>
        </div>
      )}
      {errors === null ? null : (
        <div className="min-w-0">
          <p className="px-2.5 pt-1 pb-0.5 text-ui-micro text-muted-foreground">
            {text.timeline.tools.errors}
          </p>
          <CodePane lines={errors} follow className={inset} />
        </div>
      )}
      {output === null && errors === null ? (
        <p className={`${strip} ${caption}`}>
          {running || pending ? text.timeline.loading : text.timeline.noOutput}
        </p>
      ) : null}
    </div>
  );
}
