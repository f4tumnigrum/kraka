import { useMemo } from "react";
import { type SearchGroup, type ThreadTool, type ToolView, splitPath } from "@kraka/interface-core";
import { useText } from "../../../../shared/i18n/text";
import { CodePane, type PaneLine } from "./CodePane";
import { caption, card, inset, micro, strip } from "./tool-chrome";

function markOf(pattern: string | null): RegExp | null {
  if (pattern === null || pattern === "") {
    return null;
  }
  try {
    return new RegExp(pattern, "giu");
  } catch {
    return new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "giu");
  }
}

function PathLabel({ path }: { readonly path: string }) {
  const { name, folder } = splitPath(path);
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
      <span className="min-w-0 truncate text-ui-caption font-medium text-foreground">{name}</span>
      {folder === "" ? null : (
        <span className="min-w-0 shrink-[100] truncate font-mono text-ui-micro text-muted-foreground/70">
          {folder}
        </span>
      )}
    </span>
  );
}

function Group({ group, mark }: { readonly group: SearchGroup; readonly mark: RegExp | null }) {
  const lines = useMemo(
    () =>
      group.hits.map(
        (hit, index): PaneLine => ({
          number: hit.line ?? index + 1,
          text: hit.text,
          ...(hit.match ? {} : { tone: "dim" as const }),
        }),
      ),
    [group.hits],
  );
  return (
    <li className="min-w-0" data-slot="search-group">
      <div className="flex h-7 min-w-0 items-center gap-2 px-2" title={group.path}>
        <PathLabel path={group.path} />
      </div>
      <CodePane lines={lines} numbers mark={mark} className={inset} />
    </li>
  );
}

export function SearchCard({
  tool,
  view,
  pending,
}: {
  readonly tool: ThreadTool;
  readonly view: Extract<ToolView, { kind: "search" }>;
  readonly pending: boolean;
}) {
  const text = useText();
  const mark = useMemo(() => markOf(view.pattern), [view.pattern]);
  const empty = view.groups.length === 0 && view.paths.length === 0;
  return (
    <div data-slot="tool-card" data-kind="search" className={card}>
      {empty ? (
        <p className={`${strip} ${caption}`}>
          {pending || tool.status === "running"
            ? text.timeline.loading
            : tool.status === "failed"
              ? text.timeline.noOutput
              : text.timeline.tools.noMatches}
        </p>
      ) : view.mode === "content" ? (
        <ul className="scrollbar-none m-0 flex max-h-96 list-none flex-col gap-0.5 overflow-y-auto p-0">
          {view.groups.map((group) => (
            <Group key={group.path} group={group} mark={mark} />
          ))}
        </ul>
      ) : (
        <ul className="scrollbar-none m-0 flex max-h-72 list-none flex-col overflow-y-auto p-0 py-0.5">
          {view.paths.map((path) => (
            <li key={path} className="flex h-6 min-w-0 items-center px-2.5" title={path}>
              <PathLabel path={path} />
            </li>
          ))}
        </ul>
      )}
      {view.hidden > 0 ? (
        <p className={`${strip} min-h-0 ${micro}`}>
          {text.timeline.tools.moreMatches(view.hidden)}
        </p>
      ) : null}
    </div>
  );
}
