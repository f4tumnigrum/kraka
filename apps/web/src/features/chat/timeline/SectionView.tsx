import { memo } from "react";
import type { Section, TimelineNode } from "@kraka/interface-core";
import { InputView } from "./InputView";
import { NodeView } from "./NodeView";
import { TurnFooter, TurnStatus } from "./TurnParts";
import { WorkGroup } from "./WorkGroup";

type Run =
  | { readonly kind: "node"; readonly key: string; readonly node: TimelineNode }
  | {
      readonly kind: "work";
      readonly key: string;
      readonly nodes: readonly TimelineNode[];
      readonly last: boolean;
    };

function runsOf(section: Section): readonly Run[] {
  const runs: Run[] = [];
  let open: TimelineNode[] | null = null;
  section.nodes.forEach((node, index) => {
    if (section.work[index] === true) {
      if (open === null) {
        open = [];
        runs.push({ kind: "work", key: `work:${node.slot}`, nodes: open, last: false });
      }
      open.push(node);
      return;
    }
    open = null;
    runs.push({ kind: "node", key: node.slot, node });
  });
  const tail = runs.at(-1);
  if (tail?.kind === "work") {
    runs[runs.length - 1] = { ...tail, last: true };
  }
  return runs;
}

export const SectionView = memo(function SectionView({ section }: { readonly section: Section }) {
  const turn = section.turn;
  const state = turn?.data.state;
  const live = state === "running" || state === "stopping";
  return (
    <article
      data-slot="turn"
      data-turn={turn?.data.turn_seq}
      data-state={state}
      aria-busy={live || undefined}
      className="flex flex-col gap-3 py-3.5"
    >
      {section.input === null ? null : <InputView node={section.input} turn={turn} />}
      {runsOf(section).map((run) =>
        run.kind === "work" ? (
          <WorkGroup
            key={run.key}
            id={`${section.key}/${run.key}`}
            nodes={run.nodes}
            live={live && run.last}
          />
        ) : (
          <NodeView key={run.key} node={run.node} />
        ),
      )}
      {turn === null ? null : live ? <TurnStatus turn={turn} /> : <TurnFooter turn={turn} />}
    </article>
  );
});
