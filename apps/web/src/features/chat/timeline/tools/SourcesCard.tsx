import type { ThreadTool, ToolView } from "@kraka/interface-core";
import { useText } from "../../../../shared/i18n/text";
import { Prose } from "../Prose";
import { useTimelineScope } from "../timeline-context";
import { SiteTile } from "./SiteTile";
import { caption, card, strip } from "./tool-chrome";

export function SourcesCard({
  tool,
  view,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "webSearch" }>;
  readonly pending: boolean;
}) {
  const text = useText();
  const { platform } = useTimelineScope();
  if (view.sources.length === 0) {
    return (
      <div data-slot="tool-card" data-kind="webSearch" className={card}>
        {view.text === null || view.text.trim() === "" ? (
          <p className={`${strip} ${caption}`}>
            {pending || tool.status === "running" ? text.timeline.loading : text.timeline.noOutput}
          </p>
        ) : (
          <div className="tool-prose max-h-72 min-w-0 overflow-y-auto px-2.5 py-1.5">
            <Prose text={view.text} live={false} muted />
          </div>
        )}
      </div>
    );
  }
  return (
    <div data-slot="tool-card" data-kind="webSearch" className={card}>
      <ul className="scrollbar-none m-0 flex max-h-80 list-none flex-col overflow-y-auto p-0">
        {view.sources.map((source) => (
          <li key={source.url} className="min-w-0">
            <button
              type="button"
              title={source.url}
              aria-label={text.timeline.tools.openLink(source.title ?? source.host)}
              className="group/source flex min-h-8 w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
              onClick={() => {
                platform.openLink(source.url);
              }}
            >
              <SiteTile host={source.host} />
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                <span className="min-w-0 text-ui-label [overflow-wrap:anywhere] text-foreground/85 group-hover/source:text-foreground">
                  {source.title ?? source.host}
                </span>
                {source.title === null ? null : (
                  <span className="shrink-0 text-ui-micro text-muted-foreground">
                    {source.host}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
