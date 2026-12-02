import { useCallback, useMemo, useState } from "react";
import {
  type Conversation,
  type ListChange,
  type PolicyPreset,
  type Text,
  activityOf,
  asksOf,
  draftKeyOf,
  gate,
} from "@kraka/interface-core";
import { useReadable } from "../../hooks/use-readable";
import { navigate } from "../../navigation/route";
import type { EnvironmentAccess, Platform } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { AskDock } from "./asks/AskDock";
import { BindingControl } from "./composer/BindingControl";
import { Composer } from "./composer/Composer";
import { conversationCommands } from "./composer/conversation-commands";
import { HandoffNotice } from "./composer/HandoffNotice";
import { QueueList } from "./composer/QueueList";
import { PolicyButton } from "./composer/TurnTools";
import { Timeline } from "./timeline/Timeline";
import { useThread } from "./timeline/thread-session";

type ChatHost = Pick<Platform, "language" | "copyText" | "openLink" | "threads"> &
  EnvironmentAccess<
    | "state"
    | "openThread"
    | "listFiles"
    | "searchFiles"
    | "previewHandoff"
    | "commitHandoff"
    | "cancelHandoff"
    | "interruptTurn"
  >;

function lockOf(text: Text, conversation: Conversation | undefined): string | null {
  if (conversation === undefined) {
    return null;
  }
  if (conversation.imported === true) {
    return text.list.mark("imported", 1);
  }
  if (conversation.log_status === "frozen" || conversation.log_status === "damaged") {
    return text.list.mark(conversation.log_status, 1);
  }
  return null;
}

function openThread(id: string): void {
  navigate({ kind: "conversation", id });
}

export function ConversationView({
  id,
  platform,
}: {
  readonly id: string;
  readonly platform: ChatHost;
}) {
  const text = useText();
  const environment = useReadable(platform.environment.state);
  const { language } = useReadable(platform.language);
  const held = useThread(platform.environment, id);
  const timeline = useReadable(held.timeline);
  const snapshot = useReadable(held.session.state);
  const threads = useReadable(platform.threads.state);
  const asks = useMemo(() => asksOf(snapshot), [snapshot]);
  const [preset, setPreset] = useState<PolicyPreset | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [seed, setSeed] = useState<{ readonly id: number; readonly text: string } | null>(null);
  const conversation = environment.conversations.find((row) => row.conv_id === id);
  const reason = gate(environment, "restricted");
  const locked = lockOf(text, conversation);
  const workspace = conversation?.workspace_id;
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
  const lastRound =
    [...timeline.blocks]
      .reverse()
      .find((block) => block.type === "turn" && block.turn.phase === "settled") ?? null;
  const settle = useCallback(() => change({ kind: "settle" }), [change]);
  const snooze = useCallback((until: number) => change({ kind: "snooze", until }), [change]);
  return (
    <Timeline id={id} platform={platform} held={held} onOpenThread={openThread} onRedraft={redraft}>
      <QueueList queue={timeline.queue} session={held.session} />
      <HandoffNotice
        id={id}
        platform={platform}
        environment={environment}
        conversation={conversation}
        language={language}
      />
      <div className={completing ? "invisible" : undefined} inert={completing}>
        <AskDock
          asks={asks}
          session={held.session}
          language={language}
          onSettle={settle}
          onSnooze={snooze}
        />
      </div>
      <Composer
        platform={platform}
        draftKey={draftKeyOf({ kind: "conversation", id }) ?? id}
        placeholder={text.composer.placeholder}
        activity={activityOf(conversation)}
        blocked={reason === null ? null : text.list.reasons[reason]}
        locked={locked}
        autoFocus
        seed={seed}
        onCompleting={setCompleting}
        commands={conversationCommands({
          text,
          conversation,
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
            navigate({ kind: "draft", project });
          },
        })}
        files={
          workspace === undefined
            ? null
            : {
                scope: workspace,
                list: (path: string) => platform.environment.listFiles(workspace, path),
                search: (query: string) => platform.environment.searchFiles(workspace, query),
              }
        }
        onSend={async (input) => {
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
          <PolicyButton
            preset={preset ?? conversation?.policy?.preset ?? "workspace_auto"}
            language={language}
            onPreset={setPreset}
          />
        }
        controls={
          conversation === undefined ? undefined : (
            <BindingControl
              platform={platform}
              environment={environment}
              conversation={conversation}
              language={language}
              locked={locked}
              open={choosing}
              onOpenChange={setChoosing}
            />
          )
        }
      />
    </Timeline>
  );
}
