import {
  type SignInState,
  type SignInWay,
  signInSettled,
  signInStarting,
} from "@kraka/interface-core";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { MiddleText } from "../../design-system/MiddleText";
import { cn } from "../../lib/utils";
import { useText } from "../../shared/i18n/text";
import { askPrimary, askQuiet } from "../chat/asks/AskStrip";
import { CommandLine } from "./CommandLine";
import type { ExecutorHelp } from "./executor-help";

export function SignInPanel({
  instanceId,
  help,
  onClose,
  onRetry,
  way,
}: {
  readonly way?: SignInWay;
  readonly onRetry: () => void;
  readonly instanceId: string;
  readonly help: ExecutorHelp;
  readonly onClose: (done: boolean) => void;
}) {
  const text = useText();
  const words = text.executors.signing;
  const [state, setState] = useState<SignInState>(signInStarting);
  const leave = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    leave.current?.focus();
  }, []);
  useEffect(() => {
    const flow = help.client.signIn(instanceId, way);
    setState(flow.state.get());
    const stop = flow.state.subscribe(() => {
      setState(flow.state.get());
    });
    return () => {
      stop();
      if (!signInSettled(flow.state.get())) flow.cancel();
    };
  }, [help.client, instanceId, way]);
  useEffect(() => {
    if (state.phase !== "done") return;
    const timer = setTimeout(() => {
      onClose(true);
    }, 900);
    return () => {
      clearTimeout(timer);
    };
  }, [state.phase, onClose]);
  const line =
    state.phase === "open"
      ? state.code === null
        ? words.open
        : words.code
      : words[state.phase === "starting" ? "starting" : state.phase];
  const busy = state.phase === "starting" || state.phase === "verifying";
  const ended =
    state.phase === "failed" || state.phase === "expired" || state.phase === "cancelled";
  return (
    <fieldset
      aria-label={text.executors.signIn}
      data-slot="sign-in"
      data-phase={state.phase}
      className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || state.phase === "done") return;
        event.stopPropagation();
        onClose(false);
      }}
    >
      <p
        role="status"
        className={cn(
          "text-ui-caption",
          busy ? "ink-busy w-fit" : ended ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {line}
      </p>
      {state.phase === "open" && state.url !== null ? (
        <div className="flex min-w-0 items-center gap-1">
          <span className="flex min-w-0 flex-1 text-ui-caption text-muted-foreground">
            <MiddleText text={state.url.replace(/^https?:\/\//, "")} tail={12} />
          </span>
          <Button
            size="xs"
            className={askPrimary}
            onClick={() => {
              if (state.url !== null) help.open(state.url);
            }}
          >
            {text.executors.open}
          </Button>
        </div>
      ) : null}
      {state.phase === "open" && state.code !== null ? (
        <p
          data-slot="sign-in-code"
          className="font-mono text-[length:calc(var(--type-heading-size)*1.05)] leading-tight font-medium tracking-[0.18em] text-foreground"
        >
          {state.code}
        </p>
      ) : null}
      {state.phase === "open" && state.instructions !== null ? (
        <CommandLine command={state.instructions} onCopy={help.copy} />
      ) : null}
      <div className="-ml-1.5 flex items-center gap-0.5">
        {ended ? (
          <Button variant="ghost" size="xs" className={askQuiet} onClick={onRetry}>
            {text.executors.retry}
          </Button>
        ) : null}
        {state.phase === "done" ? null : (
          <Button
            ref={leave}
            variant="ghost"
            size="xs"
            className={askQuiet}
            onClick={() => {
              onClose(false);
            }}
          >
            {ended ? text.executors.back : text.executors.cancel}
          </Button>
        )}
      </div>
    </fieldset>
  );
}
