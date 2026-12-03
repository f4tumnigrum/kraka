import { Cloud, Laptop, Settings } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { Connection } from "@kraka/interface-core";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { Tip } from "./Tip";

const glyph = "size-4 stroke-[1.6]";

export interface Undo {
  readonly label: string;
  readonly run: () => void;
}

export function SidebarFooter({
  connection,
  undo,
  settingsShortcut,
  usage,
  devices,
  onLinger,
  onSettings,
}: {
  readonly devices: ((trigger: ReactElement, tip: string) => ReactNode) | null;
  readonly connection: Connection;
  readonly undo: Undo | null;
  readonly settingsShortcut: string | null;
  readonly usage: ReactNode;
  readonly onLinger: (lingering: boolean) => void;
  readonly onSettings: () => void;
}) {
  const text = useText();
  const linked = connection.link === "connected";
  const standing = text.conn.standings[linked ? "serving" : connection.link];
  const where =
    connection.environmentId === null
      ? null
      : connection.local
        ? text.conn.local
        : text.conn.remote;
  const detail = [where, standing, connection.version].filter((part) => part !== null).join(" · ");
  const Place = connection.local || connection.environmentId === null ? Laptop : Cloud;
  return (
    <div className="flex h-11 shrink-0 items-center gap-1 px-2 pb-1">
      {undo === null && linked && devices !== null ? (
        <div className="flex min-w-0 flex-1 items-center">
          {devices(
            <button
              type="button"
              data-slot="devices-button"
              data-standing={connection.link}
              className="grid size-7 shrink-0 place-items-center rounded-md text-sidebar-foreground/62 outline-none transition-colors duration-100 hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-ring/60 data-popup-open:text-sidebar-foreground"
            >
              <Place className={glyph} aria-hidden />
              <span className="sr-only">{detail}</span>
            </button>,
            detail,
          )}
        </div>
      ) : undo === null ? (
        <Tip label={detail} side="top">
          <p
            role="status"
            data-standing={connection.link}
            className="flex min-w-0 flex-1 items-center gap-2 pr-2 pl-[7px] text-ui-caption text-sidebar-foreground/62"
          >
            {linked ? (
              <>
                <Place className={cn(glyph, "shrink-0")} aria-hidden />
                <span className="sr-only">{detail}</span>
              </>
            ) : (
              <span className="min-w-0 truncate">{standing}</span>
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
      {usage}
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
