import type { ChildState, ThreadChild, ThreadSnapshot, ThreadTool } from "./thread";
import type { Timeline } from "./turns";
import { plainOutput, toolLine, toolView } from "./tool-view";

export type AgentPhase = ChildState | "unknown";

export type Agent =
  | {
      readonly kind: "thread";
      readonly id: string;
      readonly child: ThreadChild;
      readonly phase: AgentPhase;
      readonly active: boolean;
      readonly asks: number;
    }
  | {
      readonly kind: "native";
      readonly id: string;
      readonly tool: ThreadTool;
      readonly title: string | null;
      readonly role: string | null;
      readonly phase: AgentPhase;
      readonly active: boolean;
      readonly steps: readonly ThreadTool[];
    };

export type AgentPick =
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "native"; readonly toolId: string };

export interface AgentsSignal {
  readonly total: number;
  readonly active: number;
  readonly asks: number;
}

const running: ReadonlySet<AgentPhase> = new Set(["queued", "working", "waiting"]);

export function childPhase(child: ThreadChild): ChildState {
  if (child.activity === "waiting") {
    return "waiting";
  }
  if (child.activity === "working" && child.state !== "queued") {
    return "working";
  }
  return child.state;
}

function nativePhase(tool: ThreadTool): AgentPhase {
  switch (tool.status) {
    case "running":
      return "working";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "unknown":
      return "unknown";
  }
}

export function agentsOf(snapshot: ThreadSnapshot): readonly Agent[] {
  const asks = new Map<string, number>();
  for (const request of snapshot.requests) {
    if (request.state === "open" && request.threadId !== null) {
      asks.set(request.threadId, (asks.get(request.threadId) ?? 0) + 1);
    }
  }
  const tools = snapshot.items.flatMap((item) => (item.type === "tool" ? [item] : []));
  const under = (id: string): ThreadTool[] =>
    tools
      .filter((tool) => tool.parentId === id)
      .sort((first, second) => first.order - second.order)
      .flatMap((tool) => [tool, ...under(tool.id)]);
  const placed: { readonly order: number; readonly agent: Agent }[] = [
    ...snapshot.children.map((child) => {
      const phase = childPhase(child);
      return {
        order: child.order,
        agent: {
          kind: "thread" as const,
          id: child.id,
          child,
          phase,
          active: running.has(phase),
          asks: asks.get(child.threadId) ?? 0,
        },
      };
    }),
    ...tools
      .filter((tool) => tool.kind === "agent" && tool.parentId === null)
      .map((tool) => {
        const line = toolLine(tool);
        const phase = nativePhase(tool);
        return {
          order: tool.order,
          agent: {
            kind: "native" as const,
            id: tool.id,
            tool,
            title: line.title,
            role: line.aside,
            phase,
            active: running.has(phase),
            steps: under(tool.id),
          },
        };
      }),
  ];
  return placed.sort((first, second) => first.order - second.order).map((entry) => entry.agent);
}

export function agentsSignal(agents: readonly Agent[]): AgentsSignal {
  return {
    total: agents.length,
    active: agents.filter((agent) => agent.active).length,
    asks: agents.reduce((sum, agent) => sum + (agent.kind === "thread" ? agent.asks : 0), 0),
  };
}

export interface AgentPreview {
  readonly text: string;
  readonly tone: "plain" | "alert";
}

export function leadLine(text: string | null): string | null {
  for (const row of (text ?? "").split("\n")) {
    const line = row
      .replace(/^[#>*\-\s|]+/u, "")
      .replace(/[`*_]/gu, "")
      .trim();
    if (line !== "" && !/^[-:|\s]+$/u.test(line)) {
      return line.slice(0, 240);
    }
  }
  return null;
}

export function agentPreview(agent: Agent): AgentPreview | null {
  if (agent.kind === "thread") {
    const { child } = agent;
    const said = leadLine(child.result);
    if (child.state === "failed") {
      return said === null ? null : { text: said, tone: "alert" };
    }
    if (child.state === "completed" && said !== null) {
      return { text: said, tone: "plain" };
    }
    return null;
  }
  const said = leadLine(plainOutput(agent.tool.output));
  if (agent.tool.status === "failed") {
    return said === null ? null : { text: said, tone: "alert" };
  }
  if (agent.tool.status === "completed" && said !== null) {
    return { text: said, tone: "plain" };
  }
  return null;
}

export function agentBrief(agent: Agent): string | null {
  if (agent.kind === "native") {
    const view = toolView(agent.tool, null);
    return view.kind === "agent" ? leadLine(view.prompt) : null;
  }
  const { brief, title } = agent.child;
  const rest =
    brief !== null && brief.startsWith(title)
      ? brief.slice(title.length).replace(/^[\s。．.!！?？,，;；:：]+/u, "")
      : brief;
  const text = leadLine(rest);
  return text === title ? null : text;
}

export interface AgentAsk {
  readonly id: string;
  readonly threadId: string;
  readonly from: string | null;
  readonly kind: "approval" | "question" | "secret";
  readonly text: string | null;
  readonly once: string | null;
}

export function agentAsk(snapshot: ThreadSnapshot, agent: Agent): AgentAsk | null {
  if (agent.kind !== "thread") {
    return null;
  }
  const { child } = agent;
  const mine = (threadId: string | null, via: string | null): boolean =>
    threadId === child.threadId || via === child.id;
  const open =
    snapshot.requests.find(
      (request) => request.state === "open" && request.threadId === child.threadId,
    ) ??
    snapshot.requests.find(
      (request) => request.state === "open" && mine(request.threadId, request.via),
    );
  if (open === undefined) {
    return null;
  }
  const { body } = open;
  const base = {
    id: open.id,
    threadId: open.threadId ?? child.threadId,
    from: open.threadId === child.threadId ? null : open.from,
    kind: body.kind,
  };
  if (body.kind === "approval") {
    return {
      ...base,
      text: body.command ?? body.title ?? body.reason,
      once:
        (body.choices.find((choice) => choice.scope === "once") ?? body.choices[0])?.key ?? null,
    };
  }
  return {
    ...base,
    text:
      body.kind === "question"
        ? (body.questions[0]?.text.replace(/`/gu, "") ?? null)
        : body.purpose,
    once: null,
  };
}

export type AgentVoice =
  | { readonly kind: "tool"; readonly tool: ThreadTool }
  | { readonly kind: "thinking" }
  | { readonly kind: "saying"; readonly text: string };

export function liveVoice(timeline: Timeline): AgentVoice | null {
  const last = timeline.live?.shown.at(-1);
  if (last === undefined) {
    return null;
  }
  if (last.type === "work") {
    const tail = last.items.at(-1);
    return tail === undefined
      ? null
      : tail.type === "tool"
        ? { kind: "tool", tool: tail }
        : { kind: "thinking" };
  }
  if (last.type === "text") {
    const rows = last.message.text.split("\n").filter((row) => row.trim() !== "");
    const text = leadLine(rows.at(-1) ?? null);
    return text === null ? null : { kind: "saying", text };
  }
  return null;
}

const rank: Readonly<Record<AgentPhase, number>> = {
  waiting: 0,
  working: 1,
  queued: 2,
  completed: 3,
  failed: 3,
  cancelled: 3,
  unknown: 3,
};

export function conversationOrder(agents: readonly Agent[]): readonly Agent[] {
  const touched = (agent: Agent): number =>
    agent.kind === "thread"
      ? (agent.child.endedAt ?? agent.child.startedAt ?? agent.child.order)
      : (agent.tool.endedAt ?? agent.tool.at);
  return [...agents].sort(
    (first, second) =>
      rank[first.phase] - rank[second.phase] ||
      (rank[first.phase] === 3 ? touched(second) - touched(first) : 0),
  );
}
