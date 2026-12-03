import { useRef } from "react";
import {
  type Agent,
  type AgentAsk,
  agentBrief,
  agentPreview,
  executorFace,
} from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { primaryButton, quietButton, raised } from "../../repo/repo-chrome";
import { useTimelineScope } from "../timeline/timeline-context";
import { useNow } from "../timeline/use-now";
import { useVisible } from "../timeline/use-visible";
import { spanLabel } from "../timeline/words";
import { LiveVoice, type VoiceSource, VoiceLine } from "./LiveVoice";

const plain = "line-clamp-2 min-w-0 text-ui-caption [overflow-wrap:anywhere] text-muted-foreground";
const quote =
  "min-w-0 rounded-md bg-foreground/[0.05] px-2 py-1 [overflow-wrap:anywhere] text-foreground/90";

export function AgentCell({
  agent,
  ask,
  work,
  onOpen,
  onAnswer,
  onDecide,
  onStop,
}: {
  readonly agent: Agent;
  readonly ask: AgentAsk | null;
  readonly work: VoiceSource;
  readonly onOpen: () => void;
  readonly onAnswer: () => void;
  readonly onDecide: ((decision: "allow" | "deny") => void) | null;
  readonly onStop: (() => void) | null;
}) {
  const text = useText();
  const words = text.timeline.agents;
  const title = (agent.kind === "thread" ? agent.child.title : agent.title) ?? words.title;
  const started = agent.kind === "thread" ? agent.child.startedAt : agent.tool.at;
  const ended = agent.kind === "thread" ? agent.child.endedAt : agent.tool.endedAt;
  const ticking = agent.active && agent.phase !== "queued" && started !== null && ended === null;
  const now = useNow(ticking);
  const span =
    started === null ? null : ended !== null ? ended - started : ticking ? now - started : null;
  const preview = agentPreview(agent);
  const step = agent.kind === "native" ? (agent.steps.at(-1) ?? null) : null;
  const { catalog } = useTimelineScope();
  const cell = useRef<HTMLLIElement>(null);
  const visible = useVisible(cell);
  return (
    <li
      ref={cell}
      data-slot="agent-cell"
      data-kind={agent.kind}
      data-phase={agent.phase}
      className={cn("group/cell relative min-w-0 rounded-lg", ask !== null && raised)}
    >
      <button
        type="button"
        className="group/agent flex w-full min-w-0 flex-col gap-1 rounded-lg px-3 py-2 text-start outline-none focus-visible:ring-1 focus-visible:ring-ring/60"
        onClick={onOpen}
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 text-ui-label [overflow-wrap:anywhere]",
              ask !== null ? "font-semibold" : "font-medium",
              ask === null && !agent.active ? "text-foreground/85" : "text-foreground",
            )}
          >
            {title}
          </span>
          {span === null || span < 1000 ? null : (
            <span
              className={cn(
                "shrink-0 text-ui-micro text-muted-foreground tabular-nums transition-opacity duration-100",
                onStop !== null &&
                  ask === null &&
                  "group-focus-within/cell:opacity-0 group-hover/cell:opacity-0",
              )}
            >
              {spanLabel(text, span)}
            </span>
          )}
        </span>
        {ask !== null ? (
          <span className="flex min-w-0 flex-col gap-1 text-ui-caption">
            <span className="min-w-0 [overflow-wrap:anywhere] text-muted-foreground">
              {[
                ask.from === null ? null : words.via(ask.from),
                ask.kind === "approval"
                  ? words.wantsRun
                  : ask.kind === "question"
                    ? words.asksYou
                    : words.wantsSecret,
              ]
                .filter((part) => part !== null)
                .join(" ")}
            </span>
            {ask.text === null ? null : (
              <span className={cn(quote, ask.kind === "approval" && "font-mono text-code")}>
                {ask.text}
              </span>
            )}
          </span>
        ) : agent.phase === "working" ? (
          agent.kind === "thread" ? (
            visible ? (
              <LiveVoice work={work} threadId={agent.child.threadId} fallback={agentBrief(agent)} />
            ) : (
              <span className={plain}>{agentBrief(agent)}</span>
            )
          ) : step === null ? null : (
            <VoiceLine voice={{ kind: "tool", tool: step }} />
          )
        ) : agent.phase === "queued" ? (
          <span className={plain}>{text.timeline.children.queued}</span>
        ) : agent.phase === "failed" ? (
          <span className={cn(plain, "text-destructive/90")}>
            {preview === null ? words.unfinished : `${words.unfinished}：${preview.text}`}
          </span>
        ) : agent.phase === "cancelled" ? (
          <span className={plain}>{text.timeline.children.cancelled}</span>
        ) : preview === null ? null : (
          <span className={plain}>{preview.text}</span>
        )}
      </button>
      {ask === null ? null : (
        <div className="flex min-h-7 min-w-0 items-center gap-1.5 pr-2 pb-2 pl-3">
          <span className="min-w-0 flex-1 truncate text-ui-micro text-muted-foreground">
            {agent.kind === "thread" ? executorFace(catalog, agent.child.executor).label : null}
          </span>
          {onDecide === null ? (
            <button type="button" className={cn(primaryButton, "h-6 px-2.5")} onClick={onAnswer}>
              {words.answer}
            </button>
          ) : (
            <>
              <button
                type="button"
                className={quietButton}
                onClick={() => {
                  onDecide("deny");
                }}
              >
                {text.timeline.decline}
              </button>
              <button
                type="button"
                className={cn(primaryButton, "h-6 px-2.5")}
                onClick={() => {
                  onDecide("allow");
                }}
              >
                {text.timeline.approve}
              </button>
            </>
          )}
        </div>
      )}
      {onStop === null || ask !== null ? null : (
        <button
          type="button"
          className="absolute top-2 right-2 h-5 rounded-sm px-1.5 text-ui-micro font-medium text-muted-foreground opacity-0 outline-none transition-[opacity,color] duration-100 group-hover/cell:opacity-100 hover:text-destructive focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring/60"
          onClick={onStop}
        >
          {words.stop}
        </button>
      )}
    </li>
  );
}
