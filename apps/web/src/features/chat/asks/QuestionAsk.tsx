import { Check, MessageCircleQuestionMark } from "lucide-react";
import type { Ask } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import {
  type AskFrame,
  AskNote,
  AskSource,
  AskStrip,
  AskTitle,
  askPrimary,
  askWell,
} from "./AskStrip";
import { useTimelineScope } from "../timeline/timeline-context";

export interface AnswerDraft {
  readonly picked: readonly string[];
  readonly typed: string;
}

export const blankAnswer: AnswerDraft = { picked: [], typed: "" };

export function QuestionAsk({
  ask,
  frame,
  draft,
  ready,
  busy,
  onDraft,
  onNext,
  onSubmit,
}: {
  readonly ask: Extract<Ask, { kind: "question" }>;
  readonly frame: AskFrame;
  readonly draft: AnswerDraft;
  readonly ready: boolean;
  readonly busy: boolean;
  readonly onDraft: (next: AnswerDraft) => void;
  readonly onNext: () => void;
  readonly onSubmit: () => void;
}) {
  const text = useText();
  const { openAgent } = useTimelineScope();
  const question = ask.question;
  const last = ask.step === ask.steps;
  const answered =
    question.options.length === 0 ? draft.typed.trim() !== "" : draft.picked.length > 0;
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && (last ? ready : answered)) {
          (last ? onSubmit : onNext)();
        }
      }}
    >
      <AskStrip
        frame={frame}
        icon={MessageCircleQuestionMark}
        folds={false}
        source={
          ask.request.from === null ? null : (
            <AskSource
              title={ask.request.from}
              onOpen={() => {
                if (ask.request.threadId !== null) {
                  openAgent({ kind: "thread", threadId: ask.request.threadId });
                }
              }}
            />
          )
        }
        lead={
          <>
            {question.header === null ? null : <AskNote>{question.header}</AskNote>}
            <AskTitle>{question.text}</AskTitle>
          </>
        }
        actions={
          <Button
            type="submit"
            size="xs"
            className={askPrimary}
            disabled={busy || !(last ? ready : answered)}
          >
            {last ? text.timeline.submit : text.asks.nextQuestion}
          </Button>
        }
      >
        {question.options.length === 0 ? (
          <input
            type="text"
            value={draft.typed}
            disabled={busy}
            placeholder={text.timeline.answerPlaceholder}
            aria-label={question.text}
            className={cn(
              askWell,
              "h-8 px-2 text-ui-label text-foreground outline-none placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring/60",
            )}
            onChange={(event) => {
              onDraft({ ...draft, typed: event.target.value });
            }}
          />
        ) : (
          <div className="flex min-w-0 flex-wrap gap-1.5 px-2 pt-0.5 pb-1">
            {question.options.map((option) => {
              const chosen = draft.picked.includes(option.label);
              return (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={chosen}
                  disabled={busy}
                  data-slot="ask-option"
                  className={cn(
                    "inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full px-2.5 text-ui-label outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/60",
                    chosen
                      ? "bg-(--highlight) text-background"
                      : "bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]",
                  )}
                  onClick={() => {
                    onDraft({
                      ...draft,
                      picked: question.multiple
                        ? chosen
                          ? draft.picked.filter((label) => label !== option.label)
                          : [...draft.picked, option.label]
                        : chosen
                          ? []
                          : [option.label],
                    });
                  }}
                >
                  {question.multiple && chosen ? (
                    <Check aria-hidden className="-ml-0.5 size-3 shrink-0 stroke-[2.6]" />
                  ) : null}
                  <span className="shrink-0">{option.label}</span>
                  {option.description === null ? null : (
                    <span
                      className={cn(
                        "min-w-0 truncate font-normal",
                        chosen ? "opacity-75" : "text-muted-foreground",
                      )}
                    >
                      {option.description}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </AskStrip>
    </form>
  );
}
