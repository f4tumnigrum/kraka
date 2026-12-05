import { type ExecutorInstance, problemOf, stepView } from "@kraka/interface-core";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { askPrimary, askQuiet } from "../chat/asks/AskStrip";
import { CommandLine } from "./CommandLine";
import type { ExecutorHelp } from "./executor-help";
import { stepSentence } from "./executor-words";
import { SignInPanel } from "./SignInPanel";

export function ExecutorStep({
  instance,
  help,
}: {
  readonly instance: ExecutorInstance;
  readonly help: ExecutorHelp;
}) {
  const text = useText();
  const [signing, setSigning] = useState(false);
  const [round, setRound] = useState(0);
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState(false);
  const signIn = useRef<HTMLButtonElement>(null);
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    if (signing || !returning) return;
    setReturning(false);
    signIn.current?.focus();
  }, [signing, returning]);
  const readiness = instance.readiness;
  const step = stepView(readiness.step, help.owner);
  const version = readiness.step?.kind === "update" ? readiness.step.version : null;
  const problem = problemOf(readiness);
  const checking = readiness.checking;
  if (signing) {
    return (
      <SignInPanel
        key={round}
        onRetry={() => {
          setRound(round + 1);
        }}
        instanceId={instance.id}
        help={help}
        onClose={() => {
          setSigning(false);
          setReturning(true);
        }}
      />
    );
  }
  const recheck = (): void => {
    setAsked(true);
    setFailed(false);
    help.client.recheck([instance.id]).catch(() => {
      setFailed(true);
    });
  };
  return (
    <div data-slot="executor-step" className="flex min-w-0 flex-col gap-1.5">
      <p className="text-ui-caption text-foreground">{stepSentence(text, step, version)}</p>
      {step.command === null || step.action === "signIn" ? null : (
        <CommandLine command={step.command} onCopy={help.copy} />
      )}
      {step.inProgram === null || step.action === "signIn" ? null : (
        <CommandLine command={step.inProgram} onCopy={help.copy} />
      )}
      <div className="-ml-1.5 flex min-w-0 items-center gap-0.5">
        {step.action === "signIn" ? (
          <Button
            ref={signIn}
            size="xs"
            className={cn(askPrimary, "ml-1.5")}
            onClick={() => {
              setSigning(true);
            }}
          >
            {text.executors.signIn}
          </Button>
        ) : null}
        {step.action === "enable" && !instance.detail.canDisable ? (
          <span className="ml-1.5 min-w-0 truncate text-ui-micro text-muted-foreground">
            {text.executors.toggleUnavailable}
          </span>
        ) : null}
        {step.action === "enable" && instance.detail.canDisable ? (
          <Button
            size="xs"
            className={cn(askPrimary, "ml-1.5")}
            onClick={() => {
              help.client.setEnabled(instance.id, true).catch(() => {
                setFailed(true);
              });
            }}
          >
            {text.executors.turnOn}
          </Button>
        ) : null}
        {step.url === null ? null : (
          <Button
            variant="ghost"
            size="xs"
            className={askQuiet}
            onClick={() => {
              if (step.url !== null) help.open(step.url);
            }}
          >
            {text.executors.download}
          </Button>
        )}
        <Button
          variant="ghost"
          size="xs"
          disabled={checking}
          className={cn(askQuiet, checking && "disabled:opacity-100")}
          onClick={recheck}
        >
          <span className={checking ? "ink-busy" : undefined}>
            {checking ? text.executors.checking : text.executors.checkAgain}
          </span>
        </Button>
        {asked && !checking && problem !== null ? (
          <span
            role="status"
            className="ml-auto min-w-0 truncate text-ui-micro text-muted-foreground"
          >
            {failed
              ? text.executors.steps.check
              : text.executors.still(text.executors.states[problem])}
          </span>
        ) : null}
      </div>
    </div>
  );
}
