import { Search } from "lucide-react";
import { useState } from "react";
import {
  type Agent,
  type AgentAsk,
  type AgentPick,
  type ThreadSnapshot,
  agentAsk,
  conversationOrder,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { useTimelineScope } from "../timeline/timeline-context";
import { AgentCell } from "./AgentCell";
import type { VoiceSource } from "./LiveVoice";

interface Entry {
  readonly agent: Agent;
  readonly ask: AgentAsk | null;
}

const crowded = 8;
const keptQueued = 2;
const keptEnded = 4;

const fold =
  "mx-1.5 flex h-7 items-center rounded-md px-1.5 text-start text-ui-caption text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60";

export function AgentInbox({
  snapshot,
  agents,
  work,
  onPick,
}: {
  readonly snapshot: ThreadSnapshot;
  readonly agents: readonly Agent[];
  readonly work: VoiceSource;
  readonly onPick: (pick: AgentPick) => void;
}) {
  const text = useText();
  const words = text.timeline.agents;
  const { session } = useTimelineScope();
  const [query, setQuery] = useState("");
  const [allQueued, setAllQueued] = useState(false);
  const [allEnded, setAllEnded] = useState(false);
  const needle = query.trim().toLocaleLowerCase();
  const entries: readonly Entry[] = conversationOrder(agents)
    .map((agent) => ({ agent, ask: agentAsk(snapshot, agent) }))
    .filter(({ agent }) => {
      if (needle === "") {
        return true;
      }
      const title = (agent.kind === "thread" ? agent.child.title : agent.title) ?? "";
      const model = agent.kind === "thread" ? (agent.child.executor?.model ?? "") : "";
      return `${title}\n${model}`.toLocaleLowerCase().includes(needle);
    });
  const asking = entries.filter((entry) => entry.ask !== null);
  const rest = entries.filter((entry) => entry.ask === null);
  const working = rest.filter((entry) => entry.agent.active && entry.agent.phase !== "queued");
  const queued = rest.filter((entry) => entry.agent.phase === "queued");
  const ended = rest.filter((entry) => !entry.agent.active);
  const folds = needle === "" && agents.length > crowded;
  const shownQueued = folds && !allQueued ? queued.slice(0, keptQueued) : queued;
  const shownEnded = folds && !allEnded ? ended.slice(0, keptEnded) : ended;
  const cell = ({ agent, ask }: Entry) => {
    const once = ask?.once ?? null;
    const open = (): void => {
      onPick(
        agent.kind === "thread"
          ? { kind: "thread", threadId: agent.child.threadId }
          : { kind: "native", toolId: agent.id },
      );
    };
    return (
      <AgentCell
        key={`${agent.kind}:${agent.id}`}
        agent={agent}
        ask={ask}
        work={work}
        onOpen={open}
        onAnswer={() => {
          if (ask === null) {
            open();
          } else {
            onPick({ kind: "thread", threadId: ask.threadId });
          }
        }}
        onDecide={
          ask === null || once === null
            ? null
            : (decision) => {
                void session
                  .decide(ask.id, { key: once, decision, scope: "once" })
                  .catch(() => undefined);
              }
        }
        onStop={
          agent.kind === "thread" && agent.active
            ? () => {
                void session.cancelChild(agent.id).catch(() => undefined);
              }
            : null
        }
      />
    );
  };
  return (
    <div data-slot="agent-inbox" className="flex min-h-0 flex-1 flex-col">
      {agents.length <= crowded ? null : (
        <label className="mx-3 mb-2 flex h-7 shrink-0 items-center gap-2 rounded-md bg-foreground/[0.05] px-2 text-muted-foreground focus-within:text-foreground">
          <Search aria-hidden className="size-3.5 shrink-0 stroke-[1.8]" />
          <input
            type="search"
            value={query}
            aria-label={words.search}
            placeholder={words.search}
            className="min-w-0 flex-1 bg-transparent text-ui-caption text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </label>
      )}
      <div className="scrollbar-none flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-3">
        {entries.length === 0 ? (
          <p className="m-0 px-4 py-2 text-ui-caption text-muted-foreground">{words.noMatch}</p>
        ) : null}
        <ul className="m-0 flex list-none flex-col gap-1 px-1.5 py-0">
          {asking.map(cell)}
          {working.map(cell)}
          {shownQueued.map(cell)}
        </ul>
        {folds && queued.length > keptQueued ? (
          <button
            type="button"
            data-slot="agent-fold"
            aria-expanded={allQueued}
            className={fold}
            onClick={() => {
              setAllQueued(!allQueued);
            }}
          >
            {allQueued ? words.fewer : words.moreQueued(queued.length - keptQueued)}
          </button>
        ) : null}
        <ul className="m-0 flex list-none flex-col gap-1 px-1.5 py-0">{shownEnded.map(cell)}</ul>
        {folds && ended.length > keptEnded ? (
          <button
            type="button"
            data-slot="agent-fold"
            aria-expanded={allEnded}
            className={fold}
            onClick={() => {
              setAllEnded(!allEnded);
            }}
          >
            {allEnded ? words.fewer : words.moreEnded(ended.length - keptEnded)}
          </button>
        ) : null}
      </div>
    </div>
  );
}
