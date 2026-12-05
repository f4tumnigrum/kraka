import { type AgentVoice, liveVoice, toolLine } from "@kraka/interface-core";
import { useReadable } from "../../../hooks/use-readable";
import { useText } from "../../../shared/i18n/text";
import { useThread } from "../timeline/thread-session";
import { workIcons } from "../timeline/tool-icons";

export type VoiceSource = Parameters<typeof useThread>[0];

export function VoiceLine({ voice }: { readonly voice: AgentVoice }) {
  const text = useText();
  if (voice.kind === "saying") {
    return (
      <span className="line-clamp-2 min-w-0 text-ui-caption [overflow-wrap:anywhere] text-foreground/75">
        {voice.text}
      </span>
    );
  }
  const Icon = voice.kind === "tool" ? workIcons[voice.tool.kind] : workIcons.thought;
  const line = voice.kind === "tool" ? toolLine(voice.tool) : null;
  const running = voice.kind === "thinking" || voice.tool.status === "running";
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-ui-caption text-muted-foreground">
      <Icon aria-hidden className="size-3.5 shrink-0 stroke-[1.8] opacity-75" />
      <span className={running ? "ink-busy shrink-0" : "shrink-0"}>
        {voice.kind === "thinking"
          ? text.timeline.thinking
          : running
            ? text.timeline.doing[voice.tool.kind]
            : text.timeline.did[voice.tool.kind]}
      </span>
      {line === null || line.title === null ? null : (
        <span
          className={
            line.code
              ? "min-w-0 truncate font-mono text-code opacity-80"
              : "min-w-0 truncate opacity-80"
          }
        >
          {line.title}
        </span>
      )}
    </span>
  );
}

export function LiveVoice({
  work,
  threadId,
  fallback,
}: {
  readonly work: VoiceSource;
  readonly threadId: string;
  readonly fallback: string | null;
}) {
  const held = useThread(work, threadId);
  const timeline = useReadable(held.timeline);
  const voice = liveVoice(timeline);
  if (voice !== null) {
    return <VoiceLine voice={voice} />;
  }
  return fallback === null ? null : (
    <span className="line-clamp-2 min-w-0 text-ui-caption [overflow-wrap:anywhere] text-muted-foreground">
      {fallback}
    </span>
  );
}
