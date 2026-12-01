import { Bell, Info, Settings, TriangleAlert } from "lucide-react";
import { Button } from "../../../components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "../../../components/ui/popover";
import { cn } from "../../../lib/utils";
import {
  type Environment,
  type Notice,
  type Text,
  gate,
  pressing,
  standingNotices,
  standingOf,
} from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { standingDot } from "./state";
import { Tip } from "./Tip";

function noticeText(text: Text, notice: Notice): string {
  switch (notice.kind) {
    case "device":
      return text.conn.newDevice(
        notice.device.name,
        text.conn.deviceKinds[notice.device.kind],
        notice.device.platform ?? text.conn.unknown,
        notice.device.paired_ts_ms,
      );
    case "safe_mode":
    case "draining":
    case "prev_crash":
    case "staged":
    case "probation":
    case "rolled_back":
      return text.conn.notice[notice.kind];
  }
}

function noticeKey(notice: Notice): string {
  return notice.kind === "device" ? notice.device.device_id : notice.kind;
}

export function SidebarFooter({
  environment,
  settingsShortcut,
  onAcknowledge,
  onSettings,
}: {
  readonly environment: Environment;
  readonly settingsShortcut: string | null;
  readonly onAcknowledge: (device_id: string) => void;
  readonly onSettings: () => void;
}) {
  const text = useText();
  const standing = standingOf(environment);
  const session = environment.session;
  const where = session === null ? null : session.local ? text.conn.local : text.conn.remote;
  const label =
    standing === "serving" ? (where ?? text.conn.standings.serving) : text.conn.standings[standing];
  const detail = [where, text.conn.standings[standing], environment.daemon?.version ?? null]
    .filter((part) => part !== null)
    .join(" · ");
  const notices = standingNotices(environment);
  const urgent = notices.filter(pressing).length;
  const acknowledging = gate(environment, "full");
  return (
    <div className="flex shrink-0 items-center gap-1 px-2 pt-2 pb-2">
      <Tip label={detail} side="top">
        <p
          role="status"
          data-standing={standing}
          className="flex min-w-0 flex-1 items-center gap-2 px-2 text-ui-caption text-muted-foreground"
        >
          <span className="grid size-3.5 shrink-0 place-items-center" aria-hidden>
            <span className={cn("size-2 rounded-full", standingDot[standing])} />
          </span>
          <span className="min-w-0 truncate">{label}</span>
          {session === null || session.effective_tier === "full" ? null : (
            <span className="shrink-0 rounded-sm bg-(--control) px-1 text-ui-micro text-sidebar-foreground/70">
              {text.conn.tiers[session.effective_tier]}
            </span>
          )}
        </p>
      </Tip>
      <Popover>
        <Tip label={text.conn.notices} side="top">
          <PopoverTrigger
            render={
              <Button
                variant="sidebar"
                size="icon-sm"
                aria-label={text.conn.notices}
                className={cn(
                  "relative size-(--row)",
                  notices.length === 0 && "text-sidebar-foreground/40",
                )}
              />
            }
          >
            <Bell />
            {urgent === 0 ? null : (
              <span
                className="absolute top-[calc(50%-9px)] left-[calc(50%+3px)] size-1.5 rounded-full bg-highlight"
                data-testid="notice-badge"
              >
                <span className="sr-only">{urgent}</span>
              </span>
            )}
          </PopoverTrigger>
        </Tip>
        <PopoverContent
          side="top"
          align="end"
          sideOffset={8}
          alignOffset={0}
          className="w-80 max-w-[calc(100vw-1rem)] gap-(--sidebar-section-gap) p-3"
        >
          <PopoverTitle className="text-ui-body font-semibold text-popover-foreground">
            {text.conn.notices}
          </PopoverTitle>
          {notices.length === 0 ? (
            <PopoverDescription className="text-ui-caption">
              {text.conn.noNotices}
            </PopoverDescription>
          ) : (
            <ul className="flex max-h-[60vh] min-w-0 flex-col gap-(--sidebar-section-gap) overflow-y-auto">
              {notices.map((notice) => {
                const Icon = pressing(notice) ? TriangleAlert : Info;
                return (
                  <li
                    key={noticeKey(notice)}
                    className="flex min-w-0 items-start gap-2 text-ui-caption"
                  >
                    <Icon
                      className={cn(
                        "mt-0.5 size-3.5 shrink-0 stroke-[1.75]",
                        pressing(notice) ? "text-highlight" : "text-muted-foreground",
                      )}
                      aria-hidden
                    />
                    <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                      <p className="text-popover-foreground [overflow-wrap:anywhere] first-letter:uppercase">
                        {noticeText(text, notice)}
                      </p>
                      {notice.kind !== "device" ? null : acknowledging === null ? (
                        <Button
                          variant="sidebar"
                          size="xs"
                          onClick={() => {
                            onAcknowledge(notice.device.device_id);
                          }}
                        >
                          {text.conn.acknowledge}
                        </Button>
                      ) : (
                        <Tip label={text.list.reasons[acknowledging]} side="top" described>
                          <Button variant="sidebar" size="xs" disabled focusableWhenDisabled>
                            {text.conn.acknowledge}
                          </Button>
                        </Tip>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </PopoverContent>
      </Popover>
      <Tip label={text.settings.title} shortcut={settingsShortcut} side="top">
        <Button
          variant="sidebar"
          size="icon-sm"
          aria-label={text.settings.title}
          className="size-(--row)"
          onClick={onSettings}
        >
          <Settings />
        </Button>
      </Tip>
    </div>
  );
}
