import { memo } from "react";
import type {
  Entry,
  Language,
  Text,
  ThreadTool,
  WorkItem,
  WorkSummary,
} from "@kraka/interface-core";
import { phrases } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { useOpen } from "./open";
import { Row } from "./Row";
import { ThoughtRow } from "./ThoughtRow";
import { useTimelineScope } from "./timeline-context";
import { ToolRow } from "./ToolRow";
import { CommandTail } from "./tools/CommandTail";
import { workIcons } from "./tool-icons";

const shownClauses = 3;

export function summaryLine(text: Text, language: Language, summary: WorkSummary): string {
  const clauses = summary.counts
    .slice(0, shownClauses)
    .map((count) => text.timeline.sums[count.kind](count.count));
  const rest = summary.counts.slice(shownClauses).reduce((sum, count) => sum + count.count, 0);
  const line = phrases(language, rest > 0 ? [...clauses, text.timeline.moreWork(rest)] : clauses);
  return line.charAt(0).toLocaleUpperCase(language) + line.slice(1);
}

function ItemRow({
  item,
  nested,
  live,
}: {
  readonly item: WorkItem;
  readonly nested: readonly ThreadTool[];
  readonly live: boolean;
}) {
  return item.type === "tool" ? (
    <ToolRow tool={item} nested={nested} live={live} />
  ) : (
    <ThoughtRow thought={item} />
  );
}

export const WorkGroup = memo(function WorkGroup({
  entry,
}: {
  readonly entry: Extract<Entry, { type: "work" }>;
}) {
  const text = useText();
  const { language } = useTimelineScope();
  const [open, toggle] = useOpen(entry.key);
  const [only] = entry.items;
  const tail = entry.items.at(-1);
  if (only === undefined || tail === undefined) {
    return null;
  }
  if (entry.items.length === 1) {
    return (
      <div data-slot="work">
        <ItemRow item={only} nested={entry.nested} live={entry.live} />
      </div>
    );
  }
  const current =
    entry.live && (tail.type === "thought" ? tail.streaming : tail.status === "running");
  const lead = current ? (tail.type === "thought" ? "thought" : tail.kind) : entry.summary.lead;
  const label = current
    ? tail.type === "thought"
      ? text.timeline.thinking
      : text.timeline.doing[tail.kind]
    : summaryLine(text, language, entry.summary);
  const subject = current && tail.type === "tool" ? tail.subject : null;
  return (
    <div data-slot="work" data-live={entry.live ? "" : undefined}>
      <Row
        icon={workIcons[lead]}
        label={label}
        subject={subject}
        code
        busy={current}
        mark={
          entry.summary.failed > 0 ? (
            <span className="shrink-0 text-ui-micro text-destructive">
              {text.timeline.failedCount(entry.summary.failed)}
            </span>
          ) : null
        }
        open={open}
        onToggle={toggle}
      >
        <div className="-mt-1 -mb-1 flex flex-col">
          {entry.items.map((item, index) => (
            <ItemRow
              key={item.id}
              item={item}
              nested={entry.nested}
              live={entry.live && index === entry.items.length - 1}
            />
          ))}
        </div>
      </Row>
      {!open && current && tail.type === "tool" && tail.kind === "command" ? (
        <CommandTail tool={tail} />
      ) : null}
    </div>
  );
});
