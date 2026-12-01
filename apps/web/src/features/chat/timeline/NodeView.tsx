import { memo } from "react";
import { cn } from "../../../lib/utils";
import type {
  EventItem,
  ItemBase,
  ItemNode,
  TempNode,
  Text,
  TimelineNode,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";
import { ApprovalCard, ParkingCard, QuestionCard, SubagentCard } from "./Cards";
import { Prose, useStreamed } from "./Prose";
import { StepRow } from "./StepRow";

export function Flags({
  base,
  className,
}: {
  readonly base: ItemBase;
  readonly className?: string;
}) {
  const text = useText();
  const flags = [
    ...(base.late === true ? [text.timeline.late] : []),
    ...(base.unreadable === true ? [text.timeline.unreadable] : []),
    ...((base.anomalies ?? []).length > 0
      ? [text.timeline.anomaly((base.anomalies ?? []).map((anomaly) => anomaly.rule).join(", "))]
      : []),
  ];
  return flags.length === 0 ? null : (
    <p data-slot="item-flags" className={cn("text-ui-micro text-muted-foreground", className)}>
      {flags.join(" · ")}
    </p>
  );
}

const Answer = memo(function Answer({ node }: { readonly node: ItemNode | TempNode }) {
  const text = useText();
  const data =
    node.kind === "item" && node.row.data.kind === "assistant_text" ? node.row.data : null;
  const streamed = useStreamed(node.kind === "item" ? (node.text ?? "") : "", node.block, true);
  if (data?.redacted === true) {
    return <p className="text-ui-body text-muted-foreground">{text.timeline.redacted}</p>;
  }
  return (
    <div data-slot="answer" data-item={node.key} className="flex min-w-0 flex-col gap-1">
      {data?.refusal === true ? (
        <p className="text-ui-caption text-destructive">{text.timeline.refusal}</p>
      ) : null}
      <Prose text={streamed.text} live={streamed.live} />
      {data?.state === "partial" || data?.state === "incomplete" ? (
        <p className="text-ui-caption text-muted-foreground">{text.timeline.unfinished}</p>
      ) : data?.state === "malformed" ? (
        <p className="text-ui-caption text-muted-foreground">{text.timeline.malformed}</p>
      ) : null}
      {data === null ? null : <Flags base={data} />}
    </div>
  );
});

function eventLine(text: Text, data: EventItem): string {
  const field = (name: string): string => {
    const value = data.data[name];
    return typeof value === "string" || typeof value === "number" ? String(value) : "";
  };
  switch (data.event) {
    case "binding_opened": {
      const executor = field("executor");
      const assurance = field("assurance");
      const guard =
        assurance === "os_kraka" ||
        assurance === "os_executor" ||
        assurance === "gate" ||
        assurance === "none"
          ? text.list.guards[assurance]
          : assurance;
      const name =
        executor === "kernel" ||
        executor === "claude_code" ||
        executor === "codex" ||
        executor === "opencode" ||
        executor === "pi" ||
        executor === "acp"
          ? text.list.executors[executor]
          : executor;
      return text.timeline.events.bindingOpened(name, guard);
    }
    case "binding_closed":
      return text.timeline.events.bindingClosed(field("executor"));
    case "forked":
      return text.timeline.events.forked;
    case "fork_origin":
      return text.timeline.events.forkOriginGone;
    case "step_failed":
      return text.timeline.events.stepFailed;
    case "unknown_entry":
      return text.timeline.events.unknownEntry(field("entry_kind"));
    default:
      return text.timeline.events.unknown(data.event);
  }
}

function Line({
  children,
  tone = "muted",
  rule = false,
}: {
  readonly children: React.ReactNode;
  readonly tone?: "muted" | "warn" | "error";
  readonly rule?: boolean;
}) {
  return (
    <div
      data-slot="timeline-line"
      className={cn(
        "flex min-w-0 items-center gap-3 text-ui-caption",
        tone === "error"
          ? "text-destructive"
          : tone === "warn"
            ? "text-foreground/80"
            : "text-muted-foreground",
      )}
    >
      {rule ? <span aria-hidden className="h-px flex-1 bg-(--section-edge)" /> : null}
      <span className={cn("min-w-0", rule ? "shrink-0" : "flex-1")}>{children}</span>
      {rule ? <span aria-hidden className="h-px flex-1 bg-(--section-edge)" /> : null}
    </div>
  );
}

const ItemView = memo(function ItemView({ node }: { readonly node: ItemNode }) {
  const text = useText();
  const { language } = useTimelineScope();
  const data = node.row.data;
  switch (data.kind) {
    case "assistant_text":
      return <Answer node={node} />;
    case "parking":
      return <ParkingCard data={data} />;
    case "event":
      return <Line>{eventLine(text, data)}</Line>;
    case "notice":
      return (
        <Line tone={data.level === "error" ? "error" : data.level === "warn" ? "warn" : "muted"}>
          {data.text?.text ?? (data.fallback.text === "" ? (data.code ?? "") : data.fallback.text)}
        </Line>
      );
    case "compaction":
      return (
        <Line rule>
          {data.origin === "observed"
            ? text.timeline.compactedObserved
            : text.timeline.kinds.compaction}
        </Line>
      );
    case "rewind":
      return <Line>{text.timeline.rewind(data.turns)}</Line>;
    case "handoff":
      return <Line rule>{text.timeline.kinds.handoff}</Line>;
    case "interjection":
      return (
        <div data-slot="interjection" className="flex flex-col items-end gap-0.5">
          <p className="text-ui-micro text-muted-foreground">{text.timeline.kinds.interjection}</p>
          <p className="max-w-[min(100%,38rem)] rounded-2xl rounded-br-md bg-(--control) px-3.5 py-2 font-reading text-content-body [overflow-wrap:anywhere] whitespace-pre-wrap ring-1 ring-(--section-edge)">
            {data.parts.map((part) => part.text?.text ?? part.path ?? part.name ?? "").join("\n")}
          </p>
        </div>
      );
    case "user_input":
      return (
        <Line>
          {data.parts.map((part) => part.text?.text ?? "").join(" ") ||
            (data.cause === undefined ? "" : text.timeline.causes.unknown(data.cause.kind))}
        </Line>
      );
    case "unknown":
      return (
        <div
          data-slot="fallback-item"
          className="rounded-lg bg-(--section) px-3 py-2 ring-1 ring-(--section-edge)"
          lang="en"
        >
          <p className={cn("text-ui-label", data.fallback.level === "error" && "text-destructive")}>
            {data.fallback.label === "" ? data.written : data.fallback.label}
          </p>
          {data.fallback.text === "" ? null : (
            <p className="mt-0.5 text-ui-caption [overflow-wrap:anywhere] whitespace-pre-wrap text-muted-foreground">
              {data.fallback.text}
            </p>
          )}
          <p className="mt-1 text-ui-micro text-muted-foreground" lang={language}>
            {text.timeline.fallbackEnglish}
          </p>
        </div>
      );
    case "reasoning":
    case "opaque":
    case "context_note":
    case "hook":
    case "plan":
    case "tool":
    case "hosted_tool":
      return <StepRow node={node} />;
    case "cont":
      return null;
  }
});

export const NodeView = memo(function NodeView({ node }: { readonly node: TimelineNode }) {
  switch (node.kind) {
    case "item":
      return node.row.data.kind === "assistant_text" ? (
        <Answer node={node} />
      ) : (
        <ItemView node={node} />
      );
    case "tool":
    case "hosted":
      return <StepRow node={node} />;
    case "approval":
      return <ApprovalCard row={node.row} />;
    case "question":
      return <QuestionCard row={node.row} />;
    case "subagent":
      return <SubagentCard row={node.row} />;
    case "temp":
      return node.frame === "text" ? <Answer node={node} /> : <StepRow node={node} />;
  }
});
