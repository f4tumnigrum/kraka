import { Check, CircleSlash, KeyRound, MessageCircleQuestionMark, X } from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { ThreadRequest } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useOpen } from "./open";
import { Row } from "./Row";
import { useTimelineScope } from "./timeline-context";

export const RequestLine = memo(function RequestLine({
  request,
}: {
  readonly request: ThreadRequest;
}) {
  const text = useText();
  const { session } = useTimelineScope();
  const [open, toggle] = useOpen(`request:${request.id}`);
  const body = request.body;
  const reply = request.reply;
  const unknown = request.state === "answered" && reply === null && body.kind !== "secret";
  const [round, setRound] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (open && unknown && round >= 0) {
      setFailed(false);
      session.readReply(request.id).catch(() => {
        setFailed(true);
      });
    }
  }, [open, unknown, session, request.id, round]);
  const pending = failed ? (
    <button
      type="button"
      className="w-fit rounded-sm text-ui-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
      onClick={() => {
        setRound(round + 1);
      }}
    >
      {text.timeline.retry}
    </button>
  ) : (
    <p className="ink-busy m-0 w-fit text-ui-label">{text.timeline.loading}</p>
  );
  if (request.state === "expired") {
    return (
      <Row
        icon={CircleSlash}
        label={text.timeline.requests.expired}
        subject={
          body.kind === "approval"
            ? (body.command ?? body.title)
            : body.kind === "question"
              ? (body.questions[0]?.text ?? null)
              : body.slot
        }
        code={body.kind === "approval" && body.command !== null}
      />
    );
  }
  switch (body.kind) {
    case "approval": {
      const denied = reply?.kind === "approval" && reply.decision === "deny";
      if (unknown) {
        return (
          <Row
            icon={Check}
            label={text.timeline.requests.answered}
            subject={body.command ?? body.title ?? body.paths[0] ?? null}
            code={body.command !== null}
            open={open}
            onToggle={toggle}
          >
            {pending}
          </Row>
        );
      }
      return (
        <Row
          icon={denied ? X : Check}
          label={denied ? text.timeline.requests.declined : text.timeline.requests.approved}
          subject={
            body.command ??
            body.title ??
            body.paths[0] ??
            (body.plan === null ? null : text.asks.kinds.plan)
          }
          code={body.command !== null}
        />
      );
    }
    case "secret":
      return (
        <Row icon={KeyRound} label={text.timeline.requests.secretSaved} subject={body.slot} code />
      );
    case "question": {
      const answers = new Map(
        reply?.kind === "question" ? reply.answers.map((entry) => [entry.key, entry.answer]) : [],
      );
      const first = body.questions[0];
      return (
        <Row
          icon={MessageCircleQuestionMark}
          label={text.timeline.requests.answered}
          subject={open || first === undefined ? null : (answers.get(first.key) ?? first.text)}
          open={open}
          onToggle={toggle}
        >
          <dl className="m-0 flex flex-col gap-2 text-ui-label">
            {body.questions.map((question) => (
              <div key={question.key} className="min-w-0">
                <dt className="text-muted-foreground [overflow-wrap:anywhere]">{question.text}</dt>
                <dd className="m-0 text-foreground [overflow-wrap:anywhere]">
                  {answers.get(question.key) ?? ""}
                </dd>
              </div>
            ))}
          </dl>
        </Row>
      );
    }
  }
});
