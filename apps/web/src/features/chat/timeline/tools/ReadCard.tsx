import { useMemo } from "react";
import type { ThreadTool, ToolView } from "@kraka/interface-core";
import { languageOf } from "../../../../shared/highlight/highlight";
import { useText } from "../../../../shared/i18n/text";
import { CodePane } from "./CodePane";
import { caption, card, inset, micro, strip } from "./tool-chrome";

export function ReadCard({
  tool,
  view,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "read" }>;
  readonly pending: boolean;
}) {
  const text = useText();
  const path = view.path ?? "";
  const lang = useMemo(() => languageOf(path.slice(path.lastIndexOf(".") + 1)) ?? "", [path]);
  if (view.lines.length === 0) {
    return (
      <div data-slot="tool-card" data-kind="read" className={card}>
        <p className={`${strip} ${caption}`}>
          {pending || tool.status === "running"
            ? text.timeline.loading
            : tool.status === "failed"
              ? text.timeline.noOutput
              : text.timeline.tools.emptyFile}
        </p>
      </div>
    );
  }
  return (
    <div data-slot="tool-card" data-kind="read" className={card}>
      <CodePane
        lines={view.lines}
        lang={tool.status === "failed" ? "" : lang}
        numbers={tool.status !== "failed"}
        className={inset}
      />
      {view.hidden > 0 ? (
        <p className={`${strip} min-h-0 ${micro}`}>{text.timeline.tools.moreLines(view.hidden)}</p>
      ) : null}
    </div>
  );
}
