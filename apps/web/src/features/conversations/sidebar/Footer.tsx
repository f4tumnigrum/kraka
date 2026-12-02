import { Bell, Cloud, Info, Laptop, Settings, TriangleAlert } from "lucide-react";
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
import { Tip } from "./Tip";

const glyph = "size-4 stroke-[1.6]";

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

export interface Undo {
  readonly label: string;
  readonly run: () => void;
}

export function SidebarFooter({
  environment,
  undo,
  settingsShortcut,
  onAcknowledge,
  onLinger,
  onSettings,
}: {
  readonly environment: Environment;
  readonly undo: Undo | null;
  readonly settingsShortcut: string | null;
  readonly onAcknowledge: (device_id: string) => void;
  readonly onLinger: (lingering: boolean) => void;
  readonly onSettings: () => void;
}) {
  const text = useText();
  const standing = standingOf(environment);
  const session = environment.session;
  const where = session === null ? null : session.local ? text.conn.local : text.conn.remote;
  const detail = [where, text.conn.standings[standing], environment.daemon?.version ?? null]
    .filter((part) => part !== null)
    .join(" · ");
  const Place = session?.local === false ? Cloud : Laptop;
  const notices = standingNotices(environment);
  const urgent = notices.filter(pressing).length;
  const acknowledging = gate(environment, "full");
  return (
    <div className="flex h-11 shrink-0 items-center gap-1 px-2 pb-1">
      {undo === null ? (
        <Tip label={detail} side="top">
          <p
            role="status"
            data-standing={standing}
            className="flex min-w-0 flex-1 items-center gap-2 pr-2 pl-[7px] text-ui-caption text-sidebar-foreground/62"
          >
            {standing === "serving" ? (
              <>
                <Place className={cn(glyph, "shrink-0")} aria-hidden />
                <span className="sr-only">{detail}</span>
              </>
            ) : (
              <span
                className={cn("min-w-0 truncate", standing === "safe_mode" && "text-destructive")}
              >
                {text.conn.standings[standing]}
              </span>
            )}
            {session === null || session.effective_tier === "full" ? null : (
              <span className="shrink-0 rounded-sm bg-(--control) px-1 text-ui-micro text-sidebar-foreground/70">
                {text.conn.tiers[session.effective_tier]}
              </span>
            )}
          </p>
        </Tip>
      ) : (
        <p
          role="status"
          onPointerEnter={() => {
            onLinger(true);
          }}
          onPointerLeave={() => {
            onLinger(false);
          }}
          className="flex min-w-0 flex-1 items-center gap-2 pr-2 pl-2 text-ui-caption text-sidebar-foreground/62"
        >
          <span className="min-w-0 truncate">{undo.label}</span>
          <Button
            variant="sidebar"
            size="xs"
            className="shrink-0 bg-(--control)"
            onClick={undo.run}
          >
            {text.threads.undo}
          </Button>
        </p>
      )}
      {notices.length === 0 ? null : (
        <Popover>
          <Tip label={text.conn.notices} side="top">
            <PopoverTrigger
              render={
                <Button
                  variant="sidebar"
                  size="sm"
                  aria-label={text.conn.notices}
                  className={cn("gap-1 px-1.5", urgent > 0 && "text-highlight")}
                  data-testid="notice-badge"
                />
              }
            >
              <Bell className={glyph} />
              <span className="text-ui-caption font-medium tabular-nums">{notices.length}</span>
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
            <PopoverDescription className="sr-only">{detail}</PopoverDescription>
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
          </PopoverContent>
        </Popover>
      )}
      <Tip label={text.settings.title} shortcut={settingsShortcut} side="top">
        <Button
          variant="sidebar"
          size="icon-sm"
          aria-label={text.settings.title}
          onClick={onSettings}
        >
          <Settings className={glyph} />
        </Button>
      </Tip>
    </div>
  );
}
