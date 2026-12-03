import type { ExecutorInstance, Language, QuotaAccount, SignInWay } from "@kraka/interface-core";
import { UserRound } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Section } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { QuotaMeter } from "../usage/QuotaMeter";
import { inkOf } from "../usage/usage-colors";
import type { ExecutorHelp } from "./executor-help";
import { FactRow } from "./FactRow";
import { SignInPanel } from "./SignInPanel";

export function ExecutorAccount({
  instance,
  quota,
  help,
  language,
  now,
  signedOut,
}: {
  readonly instance: ExecutorInstance;
  readonly quota: QuotaAccount | null;
  readonly help: ExecutorHelp;
  readonly language: Language;
  readonly now: number;
  readonly signedOut: boolean;
}) {
  const text = useText();
  const words = text.executors;
  const [signing, setSigning] = useState<SignInWay | null>(null);
  const [round, setRound] = useState(0);
  const { detail } = instance;
  const plan = quota?.plan ?? null;
  const lines = instance.enabled ? (quota?.lines ?? []) : [];
  const ways = help.owner && !signedOut ? detail.signInWays : [];
  if (detail.account === null && plan === null && lines.length === 0 && ways.length === 0) {
    return null;
  }
  const wayNames: Readonly<Record<SignInWay, string>> = {
    browser: words.signInBrowser,
    deviceCode: words.signInCode,
  };
  return (
    <Section icon={UserRound} title={words.account} data-section="account">
      {detail.account === null ? null : (
        <FactRow label={words.signedInAs}>
          <span className="min-w-0 truncate">{detail.account}</span>
        </FactRow>
      )}
      {plan === null ? null : <FactRow label={words.plan}>{plan}</FactRow>}
      {lines.length === 0 ? null : (
        <div className="grid min-w-0 grid-cols-1 gap-x-8 gap-y-3 px-2.5 py-3 @min-[34rem]/roster:grid-cols-2">
          {lines.map((line) => (
            <QuotaMeter
              key={line.id}
              roomy
              line={line}
              ink={inkOf(instance.family)}
              language={language}
              now={now}
            />
          ))}
        </div>
      )}
      {ways.length === 0 ? null : signing === null ? (
        <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-0.5 px-1 pb-1">
          {ways.map((way) => (
            <Button
              key={way}
              variant="ghost"
              size="xs"
              className={askQuiet}
              onClick={() => {
                setSigning(way);
              }}
            >
              {way === ways[0] ? words.switchAccount : wayNames[way]}
            </Button>
          ))}
        </div>
      ) : (
        <div className="px-2.5 pt-1 pb-2.5">
          <SignInPanel
            key={round}
            way={signing}
            instanceId={instance.id}
            help={help}
            onRetry={() => {
              setRound(round + 1);
            }}
            onClose={() => {
              setSigning(null);
            }}
          />
        </div>
      )}
    </Section>
  );
}
