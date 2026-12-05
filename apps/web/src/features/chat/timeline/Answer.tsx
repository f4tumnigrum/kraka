import { memo } from "react";
import type { ThreadMessage } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { Prose, useStreamed } from "./Prose";

export const Answer = memo(function Answer({ message }: { readonly message: ThreadMessage }) {
  const text = useText();
  const streamed = useStreamed(message.text, message.streaming ? message.id : null, true);
  return (
    <div data-slot="answer" data-message={message.id} className="min-w-0">
      {streamed.text === "" && !streamed.live ? (
        <p className="text-ui-body text-muted-foreground">{text.timeline.emptyResponse}</p>
      ) : (
        <Prose text={streamed.text} live={streamed.live} />
      )}
    </div>
  );
});
