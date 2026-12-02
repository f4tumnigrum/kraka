import { memo } from "react";
import type { Turn } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { AnswerMeta } from "./AnswerMeta";
import { ChangesCard } from "./ChangesCard";
import { Divider } from "./Divider";
import { EntryView } from "./EntryView";
import { Prompt } from "./Prompt";
import { TurnEnd } from "./TurnEnd";
import { TurnStatus } from "./TurnStatus";
import { WorkFold } from "./WorkFold";

export const TurnView = memo(function TurnView({ turn }: { readonly turn: Turn }) {
  const text = useText();
  const live = turn.phase === "live";
  const settled = turn.phase === "settled";
  return (
    <article
      data-slot="turn"
      data-turn={turn.key}
      data-state={turn.round.state}
      aria-busy={live || undefined}
      className="group/turn flex flex-col gap-2.5 py-3"
    >
      {turn.round.fresh ? <Divider>{text.timeline.fresh}</Divider> : null}
      {turn.prompt === null ? null : <Prompt turn={turn} message={turn.prompt} />}
      {turn.folded.length === 0 ? null : <WorkFold turn={turn} />}
      {turn.shown.map((entry) => (
        <EntryView key={entry.key} entry={entry} />
      ))}
      {live ? <TurnStatus turn={turn} /> : null}
      {settled ? <TurnEnd turn={turn} /> : null}
      {settled && turn.round.changes !== null ? <ChangesCard round={turn.round} /> : null}
      {settled && turn.answer !== null ? <AnswerMeta turn={turn} message={turn.answer} /> : null}
    </article>
  );
});
