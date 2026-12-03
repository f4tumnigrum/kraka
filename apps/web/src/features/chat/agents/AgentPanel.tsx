import { ArrowUpRight, ChevronLeft, X } from "lucide-react";
import type { ReactNode } from "react";
import type { Agent, AgentPick, ThreadSnapshot } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { Tip } from "../../conversations/sidebar/Tip";
import { quietButton } from "../../repo/repo-chrome";
import { PanelShell } from "../panel/PanelShell";
import { useTimelineScope } from "../timeline/timeline-context";
import { AgentInbox } from "./AgentInbox";
import type { VoiceSource } from "./LiveVoice";
import { NativeAgentView } from "./NativeAgentView";

const iconButton =
  "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60";

function pickOf(agent: Agent): AgentPick {
  return agent.kind === "thread"
    ? { kind: "thread", threadId: agent.child.threadId }
    : { kind: "native", toolId: agent.id };
}

function matches(agent: Agent, pick: AgentPick): boolean {
  return pick.kind === "thread"
    ? agent.kind === "thread" && agent.child.threadId === pick.threadId
    : agent.kind === "native" && agent.id === pick.toolId;
}

export function AgentPanel({
  snapshot,
  agents,
  work,
  picked,
  width,
  renderThread,
  onPick,
  onWidth,
  onClose,
}: {
  readonly snapshot: ThreadSnapshot;
  readonly agents: readonly Agent[];
  readonly work: VoiceSource;
  readonly picked: AgentPick | null;
  readonly width: number;
  readonly renderThread: (threadId: string) => ReactNode;
  readonly onPick: (pick: AgentPick | null) => void;
  readonly onWidth: (width: number) => void;
  readonly onClose: () => void;
}) {
  const text = useText();
  const words = text.timeline.agents;
  const { session, openThread } = useTimelineScope();
  const stop = (taskId: string): void => {
    void session.cancelChild(taskId).catch(() => undefined);
  };
  const close = (
    <button
      type="button"
      aria-label={text.repo.closePanel}
      className={iconButton}
      onClick={onClose}
    >
      <X className="size-4 stroke-[1.7]" aria-hidden />
    </button>
  );
  if (picked === null) {
    const stoppable = agents.filter((known) => known.kind === "thread" && known.active).length;
    return (
      <PanelShell
        label={words.title}
        slot="agent-panel"
        width={width}
        onWidth={onWidth}
        onClose={onClose}
      >
        <header className="flex min-h-10 shrink-0 items-center gap-3 py-1.5 pr-1.5 pl-4">
          <h2 className="m-0 flex min-w-0 flex-1 items-baseline gap-1.5 text-ui-label font-medium text-foreground/90">
            {words.title}
            <span className="font-normal text-muted-foreground tabular-nums">
              {String(agents.length)}
            </span>
          </h2>
          {stoppable < 2 ? null : (
            <button
              type="button"
              className={quietButton}
              onClick={() => {
                void session.stopChildren().catch(() => undefined);
              }}
            >
              {words.stopAll}
            </button>
          )}
          {close}
        </header>
        <AgentInbox snapshot={snapshot} agents={agents} work={work} onPick={onPick} />
      </PanelShell>
    );
  }
  const agent = agents.find((known) => matches(known, picked)) ?? null;
  const title = agent === null ? null : agent.kind === "thread" ? agent.child.title : agent.title;
  return (
    <PanelShell
      label={words.title}
      slot="agent-panel"
      width={width}
      onWidth={onWidth}
      onClose={onClose}
    >
      <header className="flex min-h-10 shrink-0 items-center gap-0.5 py-1.5 pr-1.5 pl-1.5">
        <Tip label={words.back} side="bottom">
          <button
            type="button"
            aria-label={words.back}
            data-slot="agent-back"
            className={iconButton}
            onClick={() => {
              onPick(null);
            }}
          >
            <ChevronLeft className="size-4 stroke-[1.8]" aria-hidden />
          </button>
        </Tip>
        <span className="flex min-w-0 flex-1 items-baseline gap-2 px-0.5">
          <span
            className="min-w-0 truncate text-ui-label font-medium text-foreground/90"
            title={title ?? undefined}
          >
            {title ?? words.title}
          </span>
          {agent === null || agent.phase === "unknown" ? null : (
            <span
              className={cn(
                "shrink-0 text-ui-micro text-muted-foreground",
                agent.phase === "working" && "ink-busy",
                agent.phase === "waiting" && "font-medium text-(--highlight)",
                agent.phase === "failed" && "text-destructive",
              )}
            >
              {text.timeline.children[agent.phase]}
            </span>
          )}
        </span>
        {agent?.kind === "thread" && agent.active ? (
          <button
            type="button"
            className={quietButton}
            onClick={() => {
              stop(agent.id);
            }}
          >
            {words.stop}
          </button>
        ) : null}
        {picked.kind === "thread" ? (
          <Tip label={text.timeline.openThread} side="bottom">
            <button
              type="button"
              aria-label={text.timeline.openThread}
              className={iconButton}
              onClick={() => {
                openThread(picked.threadId);
              }}
            >
              <ArrowUpRight className="size-4 stroke-[1.8]" aria-hidden />
            </button>
          </Tip>
        ) : null}
        {close}
      </header>
      {picked.kind === "thread" ? (
        <div
          data-slot="agent-thread"
          className="flex min-h-0 flex-1 overflow-hidden rounded-b-xl [--chat-width:100%]"
        >
          {renderThread(picked.threadId)}
        </div>
      ) : agent?.kind === "native" ? (
        <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          <NativeAgentView agent={agent} />
        </div>
      ) : null}
    </PanelShell>
  );
}
