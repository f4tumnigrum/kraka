import { memo, useState } from "react";
import { type Ask, type Language, pageOf } from "@kraka/interface-core";
import type { QuestionAnswer, ThreadSession } from "../../../platform/contract";
import { explain } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { ApprovalAsk } from "./ApprovalAsk";
import { ComposerDrawer } from "../composer/ComposerDrawer";
import { AskPips } from "./AskPips";
import type { AskFrame } from "./AskStrip";
import { LimitAsk } from "./LimitAsk";
import { UncertainAsk } from "./UncertainAsk";
import { PlanAsk } from "./PlanAsk";
import { type AnswerDraft, QuestionAsk, blankAnswer } from "./QuestionAsk";
import { ReviewAsk } from "./ReviewAsk";
import { SecretAsk } from "./SecretAsk";

interface Place {
  readonly key: string | null;
  readonly index: number;
}

export const AskDock = memo(function AskDock({
  asks,
  session,
  language,
  onSettle,
  onSnooze,
}: {
  readonly asks: readonly Ask[];
  readonly session: ThreadSession;
  readonly language: Language;
  readonly onSettle: () => Promise<void>;
  readonly onSnooze: (until: number) => Promise<void>;
}) {
  const text = useText();
  const [place, setPlace] = useState<Place>({ key: null, index: 0 });
  const [open, setOpen] = useState(true);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, AnswerDraft>>(() => new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ readonly key: string; readonly text: string } | null>(
    null,
  );
  const page = pageOf(asks, place.key, place.index);
  const ask = asks[page];
  if (ask === undefined) {
    return null;
  }
  const turn = (next: number): void => {
    const target = asks[next];
    if (target !== undefined) {
      setPlace({ key: target.key, index: next });
    }
  };
  const run = (work: Promise<unknown>): void => {
    setBusy(ask.key);
    setFailure(null);
    setPlace({ key: ask.key, index: page });
    work.then(
      () => {
        setBusy(null);
      },
      (error: unknown) => {
        setBusy(null);
        setFailure({ key: ask.key, text: explain(text, language, error) });
      },
    );
  };
  const working = busy === ask.key;
  const frame: AskFrame = {
    label: text.asks.kinds[ask.kind],
    pageKey: ask.key,
    open,
    onOpen: setOpen,
    pager: <AskPips page={page} pages={asks.length} onPage={turn} />,
    failure: failure?.key === ask.key ? failure.text : null,
  };
  const body = (() => {
    switch (ask.kind) {
      case "approval":
        return (
          <ApprovalAsk
            ask={ask}
            frame={frame}
            busy={working}
            onDecide={(decision) => {
              run(session.decide(ask.request.id, decision));
            }}
          />
        );
      case "plan":
        return (
          <PlanAsk
            ask={ask}
            frame={frame}
            busy={working}
            onDecide={(decision) => {
              run(session.decide(ask.request.id, decision));
            }}
          />
        );
      case "question": {
        const questions = ask.request.body.kind === "question" ? ask.request.body.questions : [];
        const answers = questions.map((question): QuestionAnswer | null => {
          const draft = drafts.get(`${ask.request.id}:${question.key}`) ?? blankAnswer;
          if (question.options.length === 0) {
            const typed = draft.typed.trim();
            return typed === "" ? null : { key: question.key, answer: typed };
          }
          return draft.picked.length === 0
            ? null
            : { key: question.key, answer: draft.picked.join(", "), selected: draft.picked };
        });
        const slot = `${ask.request.id}:${ask.question.key}`;
        return (
          <QuestionAsk
            ask={ask}
            frame={frame}
            draft={drafts.get(slot) ?? blankAnswer}
            ready={answers.every((answer) => answer !== null)}
            busy={working}
            onDraft={(next) => {
              setDrafts((current) => new Map(current).set(slot, next));
            }}
            onNext={() => {
              turn(page + 1);
            }}
            onSubmit={() => {
              run(
                session.answer(
                  ask.request.id,
                  answers.filter((answer) => answer !== null),
                ),
              );
            }}
          />
        );
      }
      case "secret":
        return (
          <SecretAsk
            key={ask.key}
            ask={ask}
            frame={frame}
            busy={working}
            onSecret={(secret) => {
              run(session.submitSecret(ask.request.id, secret));
            }}
          />
        );
      case "limit":
        return (
          <LimitAsk
            ask={ask}
            frame={frame}
            language={language}
            busy={working}
            onRetry={() => {
              run(session.retry(ask.round.id));
            }}
            onRemind={(until) => {
              run(onSnooze(until));
            }}
          />
        );
      case "uncertain":
        return (
          <UncertainAsk
            key={ask.key}
            ask={ask}
            frame={frame}
            busy={working}
            onResend={() => {
              run(session.retry(ask.round.id));
            }}
          />
        );
      case "review":
        return (
          <ReviewAsk
            ask={ask}
            frame={frame}
            busy={working}
            onDismiss={() => {
              run(session.markReviewed());
            }}
            onDone={() => {
              run(onSettle().then(() => session.markReviewed()));
            }}
          />
        );
    }
  })();
  return (
    <ComposerDrawer kind={ask.kind} label={text.asks.label}>
      {body}
    </ComposerDrawer>
  );
});
