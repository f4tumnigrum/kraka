import { ExternalLink } from "lucide-react";
import type { ThreadTool, ToolView } from "@kraka/interface-core";
import { useText } from "../../../../shared/i18n/text";
import { ActionButton } from "../MessageActions";
import { Prose } from "../Prose";
import { useTimelineScope } from "../timeline-context";
import { caption, card, inset, strip } from "./tool-chrome";

export function FetchCard({
  tool,
  view,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "fetch" }>;
  readonly pending: boolean;
}) {
  const text = useText();
  const { platform } = useTimelineScope();
  const url = view.url;
  return (
    <div data-slot="tool-card" data-kind="fetch" className={card}>
      {url === null ? null : (
        <div className="flex min-w-0 items-start gap-1 py-1 pr-1 pl-2.5">
          {view.prompt === null ? (
            <p className="m-0 min-w-0 flex-1 py-1 font-mono text-ui-micro [overflow-wrap:anywhere] text-muted-foreground">
              {url}
            </p>
          ) : (
            <p className="m-0 flex min-w-0 flex-1 gap-2 py-0.5 text-ui-caption">
              <span className="shrink-0 text-muted-foreground">{text.timeline.tools.asked}</span>
              <span className="min-w-0 [overflow-wrap:anywhere] text-foreground/85">
                {view.prompt}
              </span>
            </p>
          )}
          {view.status === null ? null : (
            <span
              className={`shrink-0 py-1 text-ui-micro tabular-nums ${view.status >= 400 ? "text-destructive" : "text-muted-foreground"}`}
            >
              {text.timeline.tools.status(view.status)}
            </span>
          )}
          <ActionButton
            icon={ExternalLink}
            label={text.timeline.tools.openLink(view.host ?? url)}
            confirms={false}
            onAct={() => {
              platform.openLink(url);
            }}
          />
        </div>
      )}
      {view.text === null || view.text.trim() === "" ? (
        <p className={`${strip} ${caption}`}>
          {pending || tool.status === "running" ? text.timeline.loading : text.timeline.noOutput}
        </p>
      ) : (
        <div className={`${inset} tool-prose max-h-72 overflow-y-auto px-3 py-2`}>
          <Prose text={view.text} live={false} />
        </div>
      )}
    </div>
  );
}
