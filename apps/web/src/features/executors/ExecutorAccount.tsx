import type { ExecutorInstance, SignInWay } from "@kraka/interface-core";
import { type ReactNode, useState } from "react";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { askQuiet } from "../chat/asks/AskStrip";
import { AccountName } from "./AccountName";
import type { ExecutorHelp } from "./executor-help";
import { SignInPanel } from "./SignInPanel";

export function ExecutorAccount({
  instance,
  plan,
  help,
  signedOut,
  children,
}: {
  readonly instance: ExecutorInstance;
  readonly plan: string | null;
  readonly help: ExecutorHelp;
  readonly signedOut: boolean;
  readonly children: ReactNode;
}) {
  const text = useText();
  const words = text.executors;
  const [signing, setSigning] = useState<SignInWay | null>(null);
  const [round, setRound] = useState(0);
  const account = instance.detail.account;
  const ways = help.owner && !signedOut ? instance.detail.signInWays : [];
  const wayNames: Readonly<Record<SignInWay, string>> = {
    browser: words.signInBrowser,
    deviceCode: words.signInCode,
  };
  const [first] = ways;
  const switcher =
    signing !== null || first === undefined ? null : ways.length === 1 ? (
      <Button
        variant="ghost"
        size="xs"
        className={askQuiet}
        onClick={() => {
          setSigning(first);
        }}
      >
        {words.switchAccount}
      </Button>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger
          data-slot="switch-account"
          className={cn(
            askQuiet,
            "inline-flex h-6 items-center rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring/60 data-popup-open:text-foreground",
          )}
        >
          {words.switchAccount}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={4} className="w-max min-w-[9rem]">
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
    <div className="mt-1.5 flex min-w-0 flex-col gap-2">
      <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        {children}
        {account === null && plan === null ? null : (
          <span
            data-slot="executor-account"
            className="ml-2 flex min-w-0 items-center gap-1.5 text-ui-caption text-muted-foreground"
          >
            {account === null ? null : <AccountName account={account} />}
            {plan === null ? null : (
              <span className="shrink-0">{account === null ? plan : `· ${plan}`}</span>
            )}
          </span>
        )}
        {switcher}
      </div>
      {signing === null ? null : (
        <div className="max-w-[30rem]">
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
    </div>
  );
}
