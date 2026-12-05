import { type ExecutorInstance, problemOf } from "@kraka/interface-core";
import { BadgeCheck, CircleAlert } from "lucide-react";
import { Badge } from "../../design-system/Badge";
import { useText } from "../../shared/i18n/text";
import { executorStatus } from "./executor-words";

export function ExecutorStatusBadge({ instance }: { readonly instance: ExecutorInstance }) {
  const text = useText();
  const ready = problemOf(instance.readiness) === null;
  return (
    <Badge variant={ready ? "success" : "outline"}>
      {ready ? <BadgeCheck aria-hidden /> : <CircleAlert aria-hidden />}
      <span className="inline-block first-letter:uppercase">{executorStatus(text, instance)}</span>
    </Badge>
  );
}
