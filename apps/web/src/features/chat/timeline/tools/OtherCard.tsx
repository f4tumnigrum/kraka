import { useMemo } from "react";
import type { ThreadTool, ToolView } from "@kraka/interface-core";
import { languageOf } from "../../../../shared/highlight/highlight";
import { useText } from "../../../../shared/i18n/text";
import { CodePane, paneLines } from "./CodePane";
import { caption, card, heading, inset, strip } from "./tool-chrome";

export function OtherCard({
  tool,
  view,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "other" }>;
  readonly pending: boolean;
}) {
  const text = useText();
  const lines = useMemo(
    () => (view.payload === null ? null : paneLines(view.payload.text)),
    [view.payload],
  );
  return (
    <div data-slot="tool-card" data-kind="other" className={card}>
      {view.fields.length === 0 ? null : (
        <section className="min-w-0">
          <h4 className={heading}>{text.timeline.arguments}</h4>
          <dl className="m-0 grid min-w-0 grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-3 gap-y-1 px-2.5 pb-2">
            {view.fields.map((field) => (
              <div key={field.key} className="contents">
                <dt className="max-w-40 truncate pt-px font-mono text-ui-micro text-muted-foreground">
                  {field.key}
                </dt>
                <dd
                  className={
                    field.plain
                      ? "scrollbar-none m-0 max-h-32 min-w-0 overflow-y-auto text-ui-caption [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground/85"
                      : "scrollbar-none m-0 max-h-32 min-w-0 overflow-y-auto font-mono text-code [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground/85"
                  }
                >
                  {field.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {lines === null || view.payload === null ? (
        <p className={`${strip} ${caption}`}>
          {pending || tool.status === "running" ? text.timeline.loading : text.timeline.noOutput}
        </p>
      ) : (
        <section className="min-w-0">
          <h4 className={heading}>{text.timeline.output}</h4>
          <CodePane
            lines={lines}
            lang={view.payload.type === "json" ? (languageOf("json") ?? "") : ""}
            wrap={view.payload.type === "text"}
            className={inset}
          />
        </section>
      )}
    </div>
  );
}
