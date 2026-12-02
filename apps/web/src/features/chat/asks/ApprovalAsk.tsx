import { ChevronDown, Hand } from "lucide-react";
import type { ApprovalBody, ApprovalScope, Ask } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import type { ApprovalDecision } from "../../../platform/contract";
import { useText } from "../../../shared/i18n/text";
import { cn } from "../../../lib/utils";
import { type AskFrame, AskNote, AskStrip, AskTitle, askWell } from "./AskStrip";

export function onceOf(body: ApprovalBody): string {
  return (body.choices.find((choice) => choice.scope === "once") ?? body.choices[0])?.key ?? "once";
}

export function ApprovalAsk({
  ask,
  frame,
  busy,
  onDecide,
}: {
  readonly ask: Extract<Ask, { kind: "approval" }>;
  readonly frame: AskFrame;
  readonly busy: boolean;
  readonly onDecide: (decision: ApprovalDecision) => void;
}) {
  const text = useText();
  const body = ask.body;
  const once = onceOf(body);
  const wider = body.choices.filter(
    (choice): choice is { key: string; scope: Exclude<ApprovalScope, "once"> } =>
      choice.scope === "session" || choice.scope === "project" || choice.scope === "persistent",
  );
  const where = [body.cwd, ...body.paths].filter((part) => part !== null);
  return (
    <AskStrip
      frame={frame}
      icon={Hand}
      lead={
        <>
          {ask.request.from === null ? null : <AskNote>{ask.request.from}</AskNote>}
          <AskTitle>{body.title ?? text.timeline.requests[body.tool]}</AskTitle>
          {where.length === 0 || body.command !== null ? null : (
            <AskNote code>{where.join("  ")}</AskNote>
          )}
        </>
      }
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              onDecide({ key: once, decision: "deny", scope: "once" });
            }}
          >
            {text.timeline.decline}
          </Button>
          <div className="flex items-center">
            <Button
              size="sm"
              disabled={busy}
              className={wider.length > 0 ? "rounded-r-none" : undefined}
              onClick={() => {
                onDecide({ key: once, decision: "allow", scope: "once" });
              }}
            >
              {text.timeline.approve}
            </Button>
            {wider.length === 0 ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      size="sm"
                      disabled={busy}
                      aria-label={text.timeline.moreChoices}
                      className="rounded-l-none border-l-background/25 px-1.5"
                    />
                  }
                >
                  <ChevronDown aria-hidden className="size-3.5 stroke-2" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top">
                  {wider.map((choice) => (
                    <DropdownMenuItem
                      key={choice.key}
                      onClick={() => {
                        onDecide({ key: choice.key, decision: "allow", scope: choice.scope });
                      }}
                    >
                      {text.timeline.approveScopes[choice.scope]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </>
      }
    >
      {body.command === null && body.reason === null ? null : (
        <>
          {body.command === null ? null : (
            <div className={cn(askWell, "flex items-start gap-1 font-mono text-code")}>
              <pre className="scrollbar-none max-h-[4.5rem] min-w-0 flex-1 overflow-auto py-1.5 pr-4 pl-2 whitespace-pre text-foreground/90 [mask-image:linear-gradient(to_right,black_calc(100%-1.25rem),transparent)]">
                {body.command}
              </pre>
              {where.length === 0 ? null : (
                <span className="max-w-[45%] shrink-0 truncate py-1.5 pr-2 text-muted-foreground">
                  {where.join("  ")}
                </span>
              )}
            </div>
          )}
          {body.reason === null ? null : (
            <p className="line-clamp-2 px-2 pb-1 text-ui-caption text-muted-foreground [overflow-wrap:anywhere]">
              {body.reason}
            </p>
          )}
        </>
      )}
    </AskStrip>
  );
}
