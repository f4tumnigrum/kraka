import { Bot, CirclePause, CircleX, Hand, MessageCircleQuestionMark } from "lucide-react";
import { memo, type ReactNode } from "react";
import { cn } from "../../../lib/utils";
import type { ApprovalRow, ParkingItem, QuestionRow, SubagentRow } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { errorText } from "./words";

function Card({
  slot,
  tone = "plain",
  pending = false,
  children,
}: {
  readonly slot: string;
  readonly tone?: "plain" | "error" | "ask";
  readonly pending?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section
      data-slot={slot}
      data-pending={pending ? "" : undefined}
      className={cn(
        "min-w-0 rounded-xl bg-(--section) px-3.5 py-3 ring-1",
        tone === "error"
          ? "ring-destructive/35"
          : tone === "ask" && pending
            ? "ring-(--highlight)/45"
            : "ring-(--section-edge)",
      )}
    >
      {children}
    </section>
  );
}

function Head({
  icon,
  title,
  note,
  tone = "plain",
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly note?: string | null;
  readonly tone?: "plain" | "error";
}) {
  return (
    <header className="flex min-w-0 items-center gap-2">
      <span
        className={cn("shrink-0", tone === "error" ? "text-destructive" : "text-muted-foreground")}
      >
        {icon}
      </span>
      <h3
        className={cn(
          "min-w-0 flex-1 truncate text-ui-label font-medium",
          tone === "error" && "text-destructive",
        )}
      >
        {title}
      </h3>
      {note === null || note === undefined ? null : (
        <span className="shrink-0 text-ui-micro text-muted-foreground">{note}</span>
      )}
    </header>
  );
}

export const ApprovalCard = memo(function ApprovalCard({ row }: { readonly row: ApprovalRow }) {
  const text = useText();
  const data = row.data;
  const pending = data.state === "pending";
  const resolved = data.resolved;
  const outcome =
    resolved === undefined
      ? null
      : resolved.decision === undefined
        ? text.timeline.waitEnds[resolved.end]
        : text.timeline.decided[resolved.decision];
  return (
    <Card slot="approval" tone="ask" pending={pending}>
      <Head
        icon={<Hand className="size-4 stroke-[1.8]" aria-hidden />}
        title={data.redacted === true ? text.timeline.redacted : data.summary.title}
        note={pending ? (data.risk === "high" ? text.timeline.highRisk : null) : outcome}
        tone={pending && data.risk === "high" ? "error" : "plain"}
      />
      {data.summary.command === undefined ? null : (
        <pre className="scrollbar-none mt-2 overflow-x-auto rounded-md bg-foreground/[0.05] px-2.5 py-1.5 font-mono text-code whitespace-pre text-foreground/90">
          {data.summary.command}
        </pre>
      )}
      {data.summary.cwd === undefined && (data.summary.paths ?? []).length === 0 ? null : (
        <p className="mt-1.5 truncate font-mono text-code text-muted-foreground">
          {[data.summary.cwd, ...(data.summary.paths ?? [])]
            .filter((part) => part !== undefined)
            .join("  ")}
        </p>
      )}
      {(data.summary.hosts ?? []).length === 0 ? null : (
        <p className="mt-1 truncate font-mono text-code text-muted-foreground">
          {(data.summary.hosts ?? []).join("  ")}
        </p>
      )}
      <p className="mt-1.5 text-ui-micro text-muted-foreground">
        {[
          text.list.guards[data.assurance],
          pending && data.deny_ends_turn === true ? text.timeline.denyEndsTurn : null,
          pending ? text.timeline.waitsForever : null,
          data.late === true ? text.timeline.late : null,
        ]
          .filter((part) => part !== null)
          .join(" · ")}
      </p>
    </Card>
  );
});

export const QuestionCard = memo(function QuestionCard({ row }: { readonly row: QuestionRow }) {
  const text = useText();
  const data = row.data;
  const pending = data.state === "pending";
  const answers = data.answered?.answers;
  return (
    <Card slot="question" tone="ask" pending={pending}>
      <div className="flex flex-col gap-3">
        {data.questions.map((question) => {
          const answer = answers?.[question.id];
          return (
            <div key={question.id} className="min-w-0">
              <Head
                icon={<MessageCircleQuestionMark className="size-4 stroke-[1.8]" aria-hidden />}
                title={question.header ?? question.text}
                note={
                  pending || data.answered === undefined
                    ? null
                    : text.timeline.waitEnds[data.answered.end]
                }
              />
              {question.header === undefined ? null : (
                <p className="mt-1.5 text-ui-body [overflow-wrap:anywhere] text-foreground/90">
                  {question.text}
                </p>
              )}
              {(question.options ?? []).length === 0 ? null : (
                <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                  {(question.options ?? []).map((option) => {
                    const chosen = answer?.selected?.includes(option.id) === true;
                    return (
                      <li
                        key={option.id}
                        data-chosen={chosen ? "" : undefined}
                        className={cn(
                          "rounded-lg px-2.5 py-1.5 ring-1 ring-(--section-edge)",
                          chosen ? "bg-(--control-hover)" : "bg-(--control)",
                        )}
                      >
                        <p className="text-ui-label text-foreground">{option.label}</p>
                        {option.description === undefined ? null : (
                          <p className="text-ui-caption text-muted-foreground">
                            {option.description}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {answer?.text === undefined ? null : (
                <p className="mt-1.5 text-ui-body [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground/90">
                  {answer.text}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
});

export const SubagentCard = memo(function SubagentCard({ row }: { readonly row: SubagentRow }) {
  const text = useText();
  const data = row.data;
  const open = data.state === "open";
  const executor = data.to.executor;
  const known =
    executor === "kernel" ||
    executor === "claude_code" ||
    executor === "codex" ||
    executor === "opencode" ||
    executor === "pi" ||
    executor === "acp";
  return (
    <Card slot="subagent" pending={open}>
      <Head
        icon={<Bot className="size-4 stroke-[1.8]" aria-hidden />}
        title={data.name}
        note={known ? text.list.executors[executor] : executor}
      />
      <p className="mt-1.5 line-clamp-3 text-ui-caption [overflow-wrap:anywhere] text-muted-foreground">
        {data.redacted === true ? text.timeline.redacted : data.preview.text}
      </p>
      {data.reply?.text === undefined ? null : (
        <p className="mt-2 line-clamp-6 text-ui-body [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground/90">
          {data.reply.text.text}
        </p>
      )}
    </Card>
  );
});

export const ParkingCard = memo(function ParkingCard({ data }: { readonly data: ParkingItem }) {
  const text = useText();
  const failed = data.outcome === "failed";
  const Icon = failed ? CircleX : CirclePause;
  const unknown = (data.calls ?? []).filter((call) => call.started).length;
  return (
    <Card slot="parking" tone={failed ? "error" : "plain"}>
      <Head
        icon={<Icon className="size-4 stroke-[1.8]" aria-hidden />}
        title={
          failed
            ? text.timeline.park.failed
            : text.timeline.park.interrupted(
                data.reason === undefined ? "" : text.timeline.reasons[data.reason],
              )
        }
        tone={failed ? "error" : "plain"}
      />
      <div className="mt-1.5 flex flex-col gap-0.5 text-ui-caption text-muted-foreground">
        {failed && data.error !== undefined ? (
          <p className="[overflow-wrap:anywhere] text-foreground/85">{errorText(data.error)}</p>
        ) : null}
        {unknown === 0 ? null : <p>{`${text.timeline.park.unknownResult} · ${String(unknown)}`}</p>}
        {data.stop_evidence === "unconfirmed_timeout" ? (
          <p>{text.timeline.stopUnconfirmed}</p>
        ) : null}
        <p>{failed ? text.timeline.park.failedNoContinue : text.timeline.park.noAuto}</p>
        {data.queue_held === true ? <p>{text.timeline.park.queueHeld}</p> : null}
      </div>
    </Card>
  );
});
