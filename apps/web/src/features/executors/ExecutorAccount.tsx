import type { ExecutorInstance, SignInWay } from "@kraka/interface-core";
import { UserRound } from "lucide-react";
import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { ControlRow, Section } from "../../design-system/controls";
import { useText } from "../../shared/i18n/text";
import { AccountName } from "./AccountName";
import { controlButton } from "./executor-chrome";
import type { ExecutorHelp } from "./executor-help";
import { SignInPanel } from "./SignInPanel";

export function ExecutorAccount({
  instance,
  plan,
  help,
  signedOut,
}: {
  readonly instance: ExecutorInstance;
  readonly plan: string | null;
  readonly help: ExecutorHelp;
  readonly signedOut: boolean;
}) {
  const text = useText();
  const words = text.executors;
  const [signing, setSigning] = useState<SignInWay | null>(null);
  const [round, setRound] = useState(0);
  const account = instance.detail.account;
  const ways = help.owner && !signedOut ? instance.detail.signInWays : [];
  if (account === null && plan === null && ways.length === 0) return null;
  const wayNames: Readonly<Record<SignInWay, string>> = {
    browser: words.signInBrowser,
    deviceCode: words.signInCode,
  };
  const [first] = ways;
  const switcher =
    first === undefined ? null : ways.length === 1 ? (
      <button
        type="button"
        className={controlButton}
        disabled={signing !== null}
        onClick={() => {
          setSigning(first);
        }}
      >
        {words.switchAccount}
      </button>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger
          data-slot="switch-account"
          disabled={signing !== null}
          className={controlButton}
        >
          {words.switchAccount}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={4} className="w-max min-w-[9rem]">
          {ways.map((way) => (
            <DropdownMenuItem
              key={way}
              className="sidebar-menu-item"
              onClick={() => {
                setSigning(way);
              }}
            >
              {wayNames[way]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  return (
    <Section icon={UserRound} title={words.account} data-section="account">
      {account === null && switcher === null ? null : (
        <ControlRow
          title={words.signedInAs}
          description={account === null ? undefined : <AccountName account={account} />}
          control={switcher ?? <span />}
        />
      )}
      {signing === null ? null : (
        <div className="px-2.5 pt-1 pb-3">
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
      {plan === null ? null : (
        <ControlRow
          title={words.plan}
          control={<span className="text-ui-label text-muted-foreground">{plan}</span>}
        />
      )}
    </Section>
  );
}
