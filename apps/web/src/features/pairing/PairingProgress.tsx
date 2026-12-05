import type { PairingView } from "../../platform/contract";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";

const order = ["identify", "request", "approve"] as const;

export function PairingProgress({ stage }: { readonly stage: PairingView["stage"] }) {
  const text = useText();
  const at = stage === null ? -1 : order.indexOf(stage);
  return (
    <ol className="m-0 flex list-none flex-wrap gap-x-3 p-0 text-ui-caption">
      {order.map((step, index) => (
        <li
          key={step}
          aria-current={index === at ? "step" : undefined}
          className={cn(
            index === at
              ? "text-foreground"
              : index < at
                ? "text-muted-foreground"
                : "text-muted-foreground/50",
          )}
        >
          {text.pairing.steps[step]}
        </li>
      ))}
    </ol>
  );
}
