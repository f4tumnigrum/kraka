import { ChevronRight } from "lucide-react";
import { memo } from "react";
import { cn } from "../../../lib/utils";
import { type TimelineNode, type ToolNode, sentence, stepsOf } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "./timeline-context";
import { useOpen } from "./open";
import { iconOf, Row, StepRow } from "./StepRow";
import { durationLabel, toolSubject } from "./words";

function tallyOf(nodes: readonly TimelineNode[]) {
  let failed = 0;
  let denied = 0;
  let unapproved = 0;
  let files = 0;
  let duration = 0;
  const count = (node: ToolNode): void => {
    const result = node.row.data.result;
    if (result?.status === "error" || result?.status === "timeout") {
      failed += 1;
    } else if (result?.status === "denied") {
      denied += 1;
    }
    if (node.row.data.unapproved === true) {
      unapproved += 1;
    }
    files += result?.files_count ?? result?.files?.length ?? 0;
    duration += node.row.data.parent_seq === undefined ? (result?.duration_ms ?? 0) : 0;
    node.children.forEach(count);
  };
  for (const node of nodes) {
    if (node.kind === "tool") {
      count(node);
    }
  }
  return { failed, denied, unapproved, files, duration };
}

function Batch({
  id,
  verb,
  nodes,
}: {
  readonly id: string;
  readonly verb: string;
  readonly nodes: readonly ToolNode[];
}) {
  const text = useText();
  const { language } = useTimelineScope();
  const [open, toggle] = useOpen(id);
  const title =
    sentence(language, `enum.ToolName.${verb}`) ??
    sentence(language, `enum.DisplayKind.${verb}`) ??
    verb;
  const subjects = nodes.flatMap((node) => {
    const subject = toolSubject(node.row.data);
    return subject === null ? [] : [subject.text.split("/").at(-1) ?? subject.text];
  });
  return (
    <Row
      icon={iconOf(verb)}
      title={text.timeline.batch(title, nodes.length)}
      subject={open ? null : subjects.join(", ")}
      code
      open={open}
      onToggle={toggle}
    >
      <div className="-ml-[1.375rem] flex flex-col">
        {nodes.map((node) => (
          <StepRow key={node.slot} node={node} />
        ))}
      </div>
    </Row>
  );
}

export const WorkGroup = memo(function WorkGroup({
  id,
  nodes,
  live,
}: {
  readonly id: string;
  readonly nodes: readonly TimelineNode[];
  readonly live: boolean;
}) {
  const text = useText();
  const [open, toggle, watched] = useOpen(id, live);
  const tally = tallyOf(nodes);
  const steps = stepsOf(nodes, !watched);
  const count = nodes.filter(
    (node) => node.kind !== "item" || node.row.data.kind === "reasoning",
  ).length;
  const flags = [
    ...(tally.failed > 0 ? [text.timeline.stepsFailed(tally.failed)] : []),
    ...(tally.denied > 0 ? [text.timeline.stepsDenied(tally.denied)] : []),
    ...(tally.unapproved > 0 ? [text.timeline.stepsUnapproved(tally.unapproved)] : []),
  ];
  if (nodes.length === 1 && steps.length === 1) {
    const [only] = nodes;
    return only === undefined ? null : (
      <div data-slot="work" className="-mx-1.5">
        <StepRow node={only} />
      </div>
    );
  }
  return (
    <div data-slot="work" data-open={open ? "" : undefined} className="-mx-1.5 min-w-0">
      <button
        type="button"
        aria-expanded={open}
        className="flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-start text-ui-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
        onClick={toggle}
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 stroke-[1.8] transition-transform duration-150",
            open && "rotate-90",
          )}
        />
        <span className="shrink-0">{text.timeline.steps(Math.max(1, count))}</span>
        {flags.length === 0 ? null : (
          <span className="min-w-0 truncate text-destructive">{flags.join(" · ")}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-2 pl-2 text-ui-micro tabular-nums">
          {tally.files > 0 ? <span>{text.timeline.stepsFiles(tally.files)}</span> : null}
          {tally.duration > 0 && !live ? <span>{durationLabel(text, tally.duration)}</span> : null}
        </span>
      </button>
      {open ? (
        <div className="flex flex-col" data-slot="work-steps">
          {steps.map((step) =>
            step.kind === "batch" ? (
              <Batch key={step.key} id={`${id}/${step.key}`} verb={step.verb} nodes={step.nodes} />
            ) : (
              <StepRow key={step.node.slot} node={step.node} />
            ),
          )}
        </div>
      ) : null}
    </div>
  );
});
