import { Copy, Pencil } from "lucide-react";
import { memo, useState } from "react";
import { type ThreadMessage, type Turn, supports } from "@kraka/interface-core";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { Bubble } from "./Bubble";
import { ActionButton, Stamp, actionsBar } from "./MessageActions";
import { PromptChips, PromptImages } from "./PromptAttachments";
import { RevertDialog } from "./RevertDialog";
import { useTimelineScope } from "./timeline-context";
import { clockLabel, fullTime } from "./words";

export const Prompt = memo(function Prompt({
  turn,
  message,
}: {
  readonly turn: Turn;
  readonly message: ThreadMessage;
}) {
  const text = useText();
  const { platform, session, language, busy, redraft, held, catalog } = useTimelineScope();
  const [reverting, setReverting] = useState(false);
  const images = message.attachments.filter((attachment) => attachment.kind === "image");
  const files = message.attachments.filter((attachment) => attachment.kind !== "image");
  const executorId = session.state.get().facts?.executor?.instanceId;
  const executor = catalog.executors.find((known) => known.id === executorId);
  const rewinds = executor === undefined || supports(executor, "rollbackRounds");
  const settled = turn.phase === "settled" && !turn.round.rolledBack && rewinds;
  const later = (): readonly Turn[] => {
    const { blocks } = held.timeline.get();
    const from = blocks.findIndex((block) => block.type === "turn" && block.turn.key === turn.key);
    return from === -1
      ? [turn]
      : blocks.slice(from).flatMap((block) => (block.type === "turn" ? [block.turn] : []));
  };
  return (
    <div data-slot="prompt" className="-mb-1.5 flex flex-col items-end gap-0.5">
      <PromptImages images={images} />
      {message.text === "" && files.length === 0 && message.mentions.length === 0 ? null : (
        <Bubble text={message.text}>
          <PromptChips files={files} mentions={message.mentions} />
        </Bubble>
      )}
      <div className={cn(actionsBar, "-mr-1")}>
        {message.at === null ? null : (
          <Stamp label={clockLabel(language, message.at)} title={fullTime(language, message.at)} />
        )}
        {settled ? (
          <ActionButton
            icon={Pencil}
            label={text.timeline.editFromHere}
            disabled={busy}
            confirms={false}
            onAct={() => {
              setReverting(true);
            }}
          />
        ) : null}
        <ActionButton
          icon={Copy}
          label={text.timeline.copyMessage}
          onAct={() => platform.copyText(message.text)}
        />
      </div>
      {reverting ? (
        <RevertDialog
          open
          later={later().length - 1}
          files={later().some((known) => known.round.changes !== null)}
          onClose={() => {
            setReverting(false);
          }}
          onRevert={(mode) => session.revert(turn.round.id, mode).then(redraft)}
        />
      ) : null}
    </div>
  );
});
