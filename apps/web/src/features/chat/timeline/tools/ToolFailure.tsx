import { useText } from "../../../../shared/i18n/text";
import { card } from "./tool-chrome";

export function ToolFailure({ message }: { readonly message: string | null }) {
  const text = useText();
  return (
    <div data-slot="tool-card" data-kind="failure" className={card}>
      <p className="m-0 max-h-40 min-w-0 overflow-y-auto px-2.5 py-1.5 text-ui-caption [overflow-wrap:anywhere] whitespace-pre-wrap text-destructive">
        {message === null || message.trim() === "" ? text.timeline.noOutput : message}
      </p>
    </div>
  );
}
