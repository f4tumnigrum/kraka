import { useCallback, useMemo, useRef, useState } from "react";
import {
  type AgentPick,
  type ListChange,
  type PermissionMode,
  type ThreadFacts,
  agentAsk,
  agentsOf,
  agentsSignal,
  asksOf,
  barrierOf,
  draftKeyOf,
  supports,
} from "@kraka/interface-core";
import { useReadable } from "../../hooks/use-readable";
import { navigate } from "../../navigation/route";
import type { Machine, MachineScope, Platform, WorkAccess } from "../../platform/contract";
import { MachineLine } from "../machines/MachineLine";
import { barrierText } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { TitlebarActions } from "../../shared/titlebar/titlebar-actions";
import { AskDock } from "./asks/AskDock";
import { useSeenReview } from "./asks/use-seen-review";
import { Composer } from "./composer/Composer";
import { conversationCommands } from "./composer/conversation-commands";
import { ContextWord } from "./composer/ContextWord";
import { ExecutorControl } from "./composer/ExecutorControl";
import { ModeControl } from "./composer/ModeControl";
import { QueueDrawer } from "./composer/QueueDrawer";
import { ReturnedNotice } from "./composer/ReturnedNotice";
import { recentPanel, rememberPanel } from "../repo/panel-memory";
import { RepoPanel } from "../repo/RepoPanel";
import { RepoButton, type RepoTab } from "../repo/RepoButton";
import { AgentPanel } from "./agents/AgentPanel";
import { AgentsButton } from "./agents/AgentsButton";
import { OriginCard } from "./agents/OriginCard";
import { ParentButton } from "./agents/ParentButton";
import { readDraft, writeDraft } from "./composer/drafts";
import { Timeline } from "./timeline/Timeline";
import { useThread } from "./timeline/thread-session";
import { useExecutorHelp } from "../executors/use-executor-help";

type ChatHost = Pick<Platform, "language" | "copyText" | "openLink" | "machines"> &
  Pick<MachineScope, "threads"> &
  WorkAccess<
    "connection" | "catalog" | "openThread" | "listFiles" | "searchFiles" | "executors" | "projects"
  >;

function withListedModel(
  facts: ThreadFacts,
  listed: { readonly instanceId: string; readonly model: string | null } | null,
): ThreadFacts {
  const executor = facts.executor;
  if (
    executor === null ||
    executor.model !== null ||
    listed?.model == null ||
    listed.instanceId !== executor.instanceId
  ) {
    return facts;
  }
  return { ...facts, executor: { ...executor, model: { id: listed.model, options: {} } } };
}

export function ConversationView({
  id,
  machine,
  platform,
  panelWidth,
  onPanelWidth,
  embedded = null,
}: {
  readonly id: string;
  readonly machine: Machine;
  readonly platform: ChatHost;
  readonly panelWidth: number;
  readonly onPanelWidth: (width: number) => void;
  readonly embedded?: {
    readonly onOpenAgent: (pick: AgentPick | null) => void;
    readonly onBringBack: (text: string) => void;
  } | null;
}) {
  const text = useText();
  const openThread = useCallback(
    (thread: string): void => {
      navigate({ kind: "conversation", machine: machine.id, id: thread });
    },
    [machine.id],
  );
  const many = useReadable(platform.machines.list).length > 1;
  const connection = useReadable(platform.work.connection);
  const catalog = useReadable(platform.work.catalog);
  const { language } = useReadable(platform.language);
  const help = useExecutorHelp(platform);
  const held = useThread(platform.work, id);
  const timeline = useReadable(held.timeline);
  const snapshot = useReadable(held.session.state);
  const threads = useReadable(platform.threads.state);
  const asks = useMemo(() => asksOf(snapshot), [snapshot]);
  const [choosing, setChoosing] = useState(false);
  const [panel, setShown] = useState<RepoTab | null>(recentPanel);
  const setPanel = useCallback((next: RepoTab | null): void => {
    rememberPanel(next);
    setShown(next);
  }, []);
  const [picked, setPicked] = useState<AgentPick | null>(null);
  const [listing, setListing] = useState(false);
  const agents = useMemo(() => agentsOf(snapshot), [snapshot]);
  const signal = useMemo(() => agentsSignal(agents), [agents]);
  const onOpenAgent = embedded?.onOpenAgent;
  const openAgent = useCallback(
    (pick: AgentPick | null): void => {
      if (onOpenAgent !== undefined) {
        onOpenAgent(pick);
        return;
      }
      setListing(true);
      setPicked(pick);
    },
    [onOpenAgent],
  );
  const repo = useReadable(held.session.repo);
  const [focus, setFocus] = useState(0);
  const [completing, setCompleting] = useState(false);
  const [seed, setSeed] = useState<{ readonly id: number; readonly text: string } | null>(null);
  const { facts } = snapshot;
  const executor = catalog.executors.find((known) => known.id === facts?.executor?.instanceId);
  const ceiling = executor?.ceiling ?? "ask";
  const [wanted, setWanted] = useState<PermissionMode | null>(null);
  const [modeFailure, setModeFailure] = useState<{ readonly error: unknown } | null>(null);
  const modeTurn = useRef(0);
  const modeChange = facts?.modeChange === true;
  const shownMode = wanted ?? facts?.mode ?? (modeChange ? (executor?.mode ?? null) : null);
  const session = held.session;
  const changeMode = useCallback(
    (mode: PermissionMode): void => {
      modeTurn.current += 1;
      const turn = modeTurn.current;
      setWanted(mode);
      setModeFailure(null);
      session.setMode(mode).then(
        () => {
          if (turn === modeTurn.current) {
            setWanted(null);
          }
        },
        (error: unknown) => {
          if (turn === modeTurn.current) {
            setWanted(null);
            setModeFailure({ error });
          }
        },
      );
    },
    [session],
  );
  const redraft = useCallback((draft: string): void => {
    setSeed((current) => ({ id: (current?.id ?? 0) + 1, text: draft }));
  }, []);
  const thread =
    threads.rows.find((row) => row.summary.threadId === id)?.summary ??
    threads.earlier.find((known) => known.threadId === id);
  const change = useCallback(
    (next: ListChange): Promise<void> =>
      thread === undefined
        ? Promise.reject(new Error("thread not listed"))
        : platform.threads.change(thread, next),
    [platform.threads, thread],
  );
  const rename = useCallback(
    (title: string): Promise<void> =>
      thread === undefined
        ? Promise.reject(new Error("thread not listed"))
        : platform.threads.rename(thread, title),
    [platform.threads, thread],
  );
  const state = thread?.lifecycle.state;
  const { origin } = snapshot;
  const parentTitle =
    origin === null
      ? null
      : (threads.rows.find((row) => row.summary.threadId === origin.parentId)?.summary.title ??
        threads.earlier.find((known) => known.threadId === origin.parentId)?.title ??
        null);
  const ownTitle = thread?.title ?? null;
  const onBringBack = embedded?.onBringBack;
  const bringBack = useMemo(() => {
    if (origin === null) {
      return null;
    }
    return (answer: string): void => {
      const quoted = answer
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
      const note = `${text.timeline.agents.brought(ownTitle ?? text.timeline.agents.title)}\n\n${quoted}\n\n`;
      if (onBringBack !== undefined) {
        onBringBack(note);
        return;
      }
      const key =
        draftKeyOf({ kind: "conversation", machine: machine.id, id: origin.parentId }) ??
        origin.parentId;
      const before = readDraft(key);
      writeDraft(key, before === "" ? note : `${before}\n\n${note}`);
      openThread(origin.parentId);
    };
  }, [origin, ownTitle, onBringBack, text, machine.id, openThread]);
  const agentsShown = embedded === null && listing && (agents.length > 0 || picked !== null);
  const dockAsks = useMemo(() => {
    if (!agentsShown) {
      return asks;
    }
    const open =
      picked?.kind === "thread"
        ? agents.find(
            (agent) => agent.kind === "thread" && agent.child.threadId === picked.threadId,
          )
        : undefined;
    const elsewhere = new Set(
      picked === null
        ? agents.flatMap((agent) => agentAsk(snapshot, agent)?.id ?? [])
        : snapshot.requests.flatMap((request) =>
            picked.kind === "thread" &&
            (request.threadId === picked.threadId ||
              (open !== undefined && request.via === open.id))
              ? [request.id]
              : [],
          ),
    );
    return asks.filter((ask) => !("request" in ask) || !elsewhere.has(ask.request.id));
  }, [agentsShown, asks, agents, picked, snapshot]);
  const shownAsks = useMemo(() => dockAsks.filter((ask) => ask.kind !== "review"), [dockAsks]);
  useSeenReview(asks, held.session);
  const shownPanel =
    embedded !== null ||
    agentsShown ||
    (repo.status.kind !== "ready" && repo.status.kind !== "unavailable")
      ? null
      : panel;
  const lastRound =
    [...timeline.blocks]
      .reverse()
      .find((block) => block.type === "turn" && block.turn.phase === "settled") ?? null;
  const snooze = useCallback((until: number) => change({ kind: "snooze", until }), [change]);
  const files = useMemo(() => {
    if (facts === null) {
      return null;
    }
    const target = { projectId: facts.projectId, worktreeId: facts.worktreeId };
    return {
      scope: `${target.projectId}:${target.worktreeId ?? ""}`,
      list: (path: string) => platform.work.listFiles(target, path),
      search: (query: string) => platform.work.searchFiles(target, query),
    };
  }, [platform.work, facts]);
  return (
    <Timeline
      id={id}
      platform={platform}
      catalog={catalog}
      held={held}
      onOpenThread={openThread}
      onOpenAgent={openAgent}
      pickedAgent={agentsShown ? picked : null}
      onBringBack={bringBack}
      onRedraft={redraft}
      lead={
        origin === null || embedded !== null ? null : (
          <OriginCard
            origin={origin}
            title={parentTitle}
            onOpen={() => {
              openThread(origin.parentId);
            }}
          />
        )
      }
      side={
        agentsShown ? (
          <AgentPanel
            snapshot={snapshot}
            agents={agents}
            work={platform.work}
            picked={picked}
            width={panelWidth}
            renderThread={(threadId) => (
              <ConversationView
                key={threadId}
                id={threadId}
                machine={machine}
                platform={platform}
                panelWidth={panelWidth}
                onPanelWidth={onPanelWidth}
                embedded={{ onOpenAgent: openAgent, onBringBack: redraft }}
              />
            )}
            onPick={setPicked}
            onWidth={onPanelWidth}
            onClose={() => {
              setListing(false);
              setPicked(null);
            }}
          />
        ) : shownPanel === null ? null : (
          <RepoPanel
            tab={shownPanel}
            repo={repo}
            lastRound={
              lastRound?.type === "turn" && lastRound.turn.round.changes !== null
                ? lastRound.turn.round.id
                : null
            }
            focus={focus}
            width={panelWidth}
            onWidth={onPanelWidth}
            onTab={setPanel}
            onClose={() => {
              setPanel(null);
            }}
          />
        )
      }
    >
      {embedded !== null ? null : (
        <TitlebarActions>
          {origin === null ? null : (
            <ParentButton
              title={parentTitle}
              onOpen={() => {
                openThread(origin.parentId);
              }}
            />
          )}
          <AgentsButton
            signal={signal}
            open={agentsShown}
            onToggle={() => {
              setPicked(null);
              setListing(!agentsShown);
            }}
          />
          <RepoButton
            repo={repo}
            shown={shownPanel}
            language={language}
            onOpen={(next) => {
              setListing(false);
              setPicked(null);
              setPanel(next);
            }}
            onAct={() => {
              setListing(false);
              setPicked(null);
              setPanel("changes");
              setFocus((current) => current + 1);
            }}
          />
        </TitlebarActions>
      )}
      <QueueDrawer
        queue={timeline.queue}
        session={held.session}
        stacked={shownAsks.length > 0}
        language={language}
      />
      <div className={completing ? "invisible" : undefined} inert={completing}>
        <AskDock asks={shownAsks} session={held.session} language={language} onSnooze={snooze} />
      </div>
      {many ? <MachineLine machine={machine} /> : null}
      <Composer
        platform={platform}
        draftKey={draftKeyOf({ kind: "conversation", machine: machine.id, id }) ?? id}
        placeholder={text.composer.placeholder}
        activity={{
          running: timeline.live !== null,
          stopping: timeline.live?.round.state === "stopping",
        }}
        blocked={barrierText(text, barrierOf(connection, "thread.send"))}
        locked={null}
        autoFocus={embedded === null}
        seed={seed}
        top={
          snapshot.returned.length === 0 ? undefined : (
            <ReturnedNotice
              returned={snapshot.returned}
              session={held.session}
              language={language}
              onRestore={redraft}
            />
          )
        }
        onCompleting={setCompleting}
        commands={conversationCommands({
          text,
          projectId: facts?.projectId ?? null,
          executor,
          session: held.session,
          pinned: state?.kind === "active" && state.pinnedAt !== null,
          lastRound: lastRound?.type === "turn" ? lastRound.turn.key : null,
          change,
          rename,
          chooseModel: () => {
            setChoosing(true);
          },
          openThread,
          startNew: (project) => {
            navigate({ kind: "draft", machine: machine.id, project });
          },
        })}
        files={files}
        failure={modeFailure}
        onSend={async (input) => {
          setModeFailure(null);
          const idle = timeline.live === null;
          const after = timeline.blocks.at(-1)?.key ?? null;
          await held.session.send(input);
          if (idle) {
            held.hold = { after };
            held.poke?.();
          }
        }}
        onStop={() => held.session.stop()}
        tools={
          facts === null || shownMode === null ? undefined : (
            <ModeControl
              mode={shownMode}
              ceiling={ceiling}
              language={language}
              onMode={modeChange ? changeMode : undefined}
            />
          )
        }
        controls={
          facts === null ? undefined : (
            <>
              <ContextWord
                context={snapshot.context}
                language={language}
                onCompact={
                  supports(executor, "compactContext") ? () => held.session.compact(null) : null
                }
              />
              <ExecutorControl
                session={held.session}
                catalog={catalog}
                facts={withListedModel(facts, thread?.executor ?? null)}
                language={language}
                help={help}
                open={choosing}
                onOpenChange={setChoosing}
              />
            </>
          )
        }
      />
    </Timeline>
  );
}
