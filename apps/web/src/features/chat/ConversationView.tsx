import { useMemo, useState } from "react";
import { useReadable } from "../../hooks/use-readable";
import type { EnvironmentAccess, Platform } from "../../platform/contract";
import {
  type Conversation,
  type ConversationMeta,
  type ExecutorChoice,
  type ModelChoice,
  type PolicyPreset,
  type Text,
  activityOf,
  choiceOf,
  draftKeyOf,
  gate,
  sameExecutor,
} from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { Composer } from "./composer/Composer";
import { navigate } from "../../navigation/route";
import { BindingMenu, executorName } from "./composer/BindingMenu";
import { HandoffDialog } from "./composer/HandoffDialog";
import type { SlashCommand } from "./composer/useCompletion";
import { QueueBar } from "./composer/QueueBar";
import { PolicyButton } from "./composer/TurnTools";
import { explain } from "../../shared/i18n/conversations";
import { Timeline } from "./timeline/Timeline";
import { useTimeline } from "./timeline/timelines";

type ChatHost = Pick<Platform, "language" | "copyText" | "openLink"> &
  EnvironmentAccess<
    | "state"
    | "openConversation"
    | "setConversationMeta"
    | "compactConversation"
    | "listFiles"
    | "previewHandoff"
    | "commitHandoff"
    | "cancelHandoff"
    | "submitTurn"
    | "interruptTurn"
    | "releaseQueue"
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
  const [preset, setPreset] = useState<PolicyPreset | null>(null);
  const [selection, setSelection] = useState<{
    readonly seq: number | undefined;
    readonly model: ModelChoice | undefined;
    readonly effort: string | null;
  } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [handoff, setHandoff] = useState<ExecutorChoice | null>(null);
  const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
  const held = useTimeline(platform.environment, id);
  const conversation = useMemo(
    () => environment.conversations.find((row) => row.conv_id === id),
    [environment.conversations, id],
  );
  const reason = gate(environment, "restricted");
  const current = conversation ? choiceOf(conversation) : null;
  const seq = conversation?.binding_seq;
  const staged = selection?.seq === seq ? selection : null;
  const kernel = conversation?.executor === "kernel";
  const binding =
    current?.executor === "kernel" && staged?.model ? { ...current, model: staged.model } : current;
  const pending = conversation?.handoff_seq;
  const meta = (change: ConversationMeta) => () =>
    platform.environment.setConversationMeta(id, change);
  const commands: readonly SlashCommand[] =
    conversation === undefined
      ? []
      : [
          {
            name: "compact",
            label: text.composer.compact,
            run: () => platform.environment.compactConversation(id),
          },
          ...(kernel
            ? [
                {
                  name: "model",
                  label: text.composer.switchModel,
                  run: () => {
                    setChoosing(true);
                  },
                },
              ]
            : []),
          {
            name: "rename",
            label: text.list.conversation.rename,
            argument: text.composer.renameHint,
            run: (title: string) =>
              title === "" ? undefined : platform.environment.setConversationMeta(id, { title }),
          },
          {
            name: "pin",
            label: conversation.pinned ? text.list.conversation.unpin : text.list.conversation.pin,
            run: meta({ pinned: !conversation.pinned }),
          },
          { name: "archive", label: text.list.conversation.archive, run: meta({ archived: true }) },
          {
            name: "new",
            label: text.list.new,
            run: () => {
              navigate({ kind: "draft", project: conversation.project_id });
            },
          },
        ];
  const workspace = conversation?.workspace_id;
  const files =
    workspace === undefined
      ? null
      : {
          scope: workspace,
          list: (path: string) => platform.environment.listFiles(workspace, path),
        };
  return (
    <Timeline
      id={id}
      platform={platform}
      held={held}
      observed={conversation?.executor !== undefined && conversation.executor !== "kernel"}
    >
      {pending === undefined ? null : (
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-ui-caption text-muted-foreground">
          <span role="status">
            {text.handoff.pending(
              current
                ? executorName(
                    text,
                    current,
                    environment.executors.find((row) => row.executor === current.executor),
                  )
                : text.composer.binding,
            )}
          </span>
          <button
            type="button"
            className="rounded-sm text-foreground hover:underline focus-visible:outline-ring"
            onClick={() => {
              setFailure(null);
              platform.environment.cancelHandoff(id, pending).catch((error: unknown) => {
                setFailure({ error });
              });
            }}
          >
            {text.handoff.cancel}
          </button>
        </div>
      )}
      {failure !== null ? (
        <p role="alert" className="text-ui-caption text-destructive">
          {explain(text, language, failure.error)}
        </p>
      ) : null}
      <Composer
        platform={platform}
        draftKey={draftKeyOf({ kind: "conversation", id }) ?? id}
        placeholder={text.composer.placeholder}
        activity={activityOf(conversation)}
        blocked={reason === null ? null : text.list.reasons[reason]}
        locked={lockOf(text, conversation)}
        autoFocus
        commands={commands}
        files={files}
        onSend={async (input) => {
          const idle = conversation?.running_turn === undefined;
          const after = held.store.outline().order.at(-1) ?? null;
          await platform.environment.submitTurn(id, input);
          if (idle) {
            held.hold = { after };
            held.poke?.();
          }
        }}
        onStop={() => platform.environment.interruptTurn(id)}
        top={
          conversation === undefined || conversation.queued === 0 ? undefined : (
            <QueueBar
              queued={conversation.queued}
              held={conversation.queue_state === "held"}
              onRelease={() => platform.environment.releaseQueue(id)}
              explain={(error) => explain(text, language, error)}
            />
          )
        }
        tools={
          <PolicyButton
            preset={preset ?? conversation?.policy?.preset ?? "workspace_auto"}
            language={language}
            onPreset={setPreset}
          />
        }
        controls={
          conversation === undefined ? undefined : (
            <BindingMenu
              open={choosing}
              onOpenChange={setChoosing}
              environment={environment}
              binding={binding}
              side="top"
              handoffReason={
                conversation.parent ? text.handoff.child : (lockOf(text, conversation) ?? undefined)
              }
              effort={staged?.effort ?? null}
              language={language}
              onBinding={(next) => {
                setFailure(null);
                if (current && sameExecutor(current, next)) {
                  if (next.model) setSelection({ seq, model: next.model, effort: null });
                } else {
                  setHandoff(next);
                }
              }}
              onEffort={(effort) => {
                setSelection({ seq, model: staged?.model, effort });
              }}
            />
          )
        }
      />
      {handoff && conversation ? (
        <HandoffDialog
          client={platform.environment}
          conversation={conversation}
          to={handoff}
          name={executorName(
            text,
            handoff,
            environment.executors.find((row) => row.executor === handoff.executor),
          )}
          language={language}
          onClose={() => {
            setHandoff(null);
          }}
        />
      ) : null}
    </Timeline>
  );
}
