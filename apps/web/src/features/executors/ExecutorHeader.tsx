import { type ExecutorInstance, problemOf } from "@kraka/interface-core";
import { Badge } from "../../design-system/Badge";
import { useText } from "../../shared/i18n/text";
import { SettingsBack } from "../settings/SettingsBack";
import { ExecutorAccount } from "./ExecutorAccount";
import type { ExecutorHelp } from "./executor-help";
import { ExecutorStatusBadge } from "./ExecutorStatusBadge";

export function ExecutorHeader({
  instance,
  plan,
  help,
  onBack,
}: {
  readonly instance: ExecutorInstance;
  readonly plan: string | null;
  readonly help: ExecutorHelp;
  readonly onBack: () => void;
}) {
  const text = useText();
  const words = text.executors;
  const { detail } = instance;
  return (
    <header className="mb-2 flex min-w-0 flex-col px-1">
      <SettingsBack label={text.settings.executors} onBack={onBack} />
      <h1 className="min-w-0 truncate text-heading">{instance.name}</h1>
      <ExecutorAccount
        instance={instance}
        plan={plan}
        help={help}
        signedOut={problemOf(instance.readiness) === "signedOut"}
      >
        <ExecutorStatusBadge instance={instance} />
        {detail.version === null ? null : <Badge>{detail.version}</Badge>}
        {detail.advisedVersion === null ? null : (
          <Badge variant="caution">{words.advised(detail.advisedVersion)}</Badge>
        )}
        <Badge>{detail.source === "added" ? words.added : words.found}</Badge>
      </ExecutorAccount>
    </header>
  );
}
