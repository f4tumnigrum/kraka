import { TriangleAlert } from "lucide-react";
import { Button } from "../../components/ui/button";
import { useText } from "../../shared/i18n/text";

export function ConnectionProblem({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry: () => void;
}) {
  const text = useText();
  return (
    <div
      role="alert"
      data-testid="connection-problem"
      className="mx-3 mt-3 flex items-center gap-3 rounded-lg bg-(--control) px-3 py-2 text-ui-body ring-1 ring-foreground/10"
    >
      <TriangleAlert className="size-4 shrink-0 text-foreground/55" aria-hidden />
      <p className="min-w-0 flex-1">{message}</p>
      <Button size="sm" onClick={onRetry}>
        {text.pairing.retry}
      </Button>
    </div>
  );
}
