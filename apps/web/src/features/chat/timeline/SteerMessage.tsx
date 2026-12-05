import { memo } from "react";
import type { ThreadMessage } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { Bubble } from "./Bubble";

export const SteerMessage = memo(function SteerMessage({
  message,
  read,
}: {
  readonly message: ThreadMessage;
  readonly read: boolean;
}) {
  const text = useText();
  return (
    <div
      data-slot="steer"
      data-read={read ? "" : undefined}
      className="flex flex-col items-end gap-1"
    >
      <p className="px-1 text-ui-micro text-muted-foreground">
        {read ? text.timeline.steer : text.timeline.steerPending}
      </p>
      <Bubble text={message.text} dashed={!read} />
    </div>
  );
});
