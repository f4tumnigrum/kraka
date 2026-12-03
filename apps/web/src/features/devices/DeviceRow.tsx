import { maxDeviceName } from "@kraka/interface-core";
import { useRef, useState } from "react";
import { cn } from "../../lib/utils";
import type { DeviceEntry } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { DeviceMoreMenu } from "./DeviceMoreMenu";
import { deviceName } from "./device-words";

export function DeviceRow({
  device,
  facts,
  onRename,
  onRevoke,
}: {
  readonly device: DeviceEntry;
  readonly facts: string;
  readonly onRename: (name: string) => Promise<void>;
  readonly onRevoke: () => void;
}) {
  const text = useText();
  const [editing, setEditing] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const shown = deviceName(text, device);
  const settle = (): void => {
    setEditing(null);
    requestAnimationFrame(() => {
      row.current?.querySelector<HTMLElement>('[data-slot="device-more"]')?.focus();
    });
  };
  const save = (): void => {
    if (editing === null) return;
    const next = editing.trim();
    if (next === "" || next === shown) {
      setEditing(null);
      return;
    }
    onRename(next).then(
      () => {
        setEditing(null);
      },
      () => {
        setFailed(true);
      },
    );
  };
  return (
    <li
      ref={row}
      data-slot="device"
      data-device={device.id}
      className="group/device flex min-h-9 min-w-0 items-center gap-2 rounded-[calc(var(--radius)-2px)] px-2 py-1"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        {editing === null ? (
          <span className="min-w-0 truncate text-ui-label text-foreground">{shown}</span>
        ) : (
          <input
            value={editing}
            maxLength={maxDeviceName}
            aria-label={text.devices.rename}
            aria-invalid={failed || undefined}
            spellCheck={false}
            ref={(node) => {
              node?.focus();
            }}
            className={cn(
              "min-w-0 rounded-sm bg-transparent text-ui-label text-foreground outline-none",
              failed && "text-destructive",
            )}
            onChange={(event) => {
              setEditing(event.target.value);
              setFailed(false);
            }}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                const next = editing.trim();
                if (next === "" || next === shown) settle();
                else
                  onRename(next).then(settle, () => {
                    setFailed(true);
                  });
              }
              if (event.key === "Escape") {
                event.stopPropagation();
                settle();
              }
            }}
          />
        )}
        <span className="min-w-0 truncate text-ui-micro text-muted-foreground">{facts}</span>
      </div>
      <DeviceMoreMenu
        name={shown}
        revocable={!device.self && !device.owner}
        onRename={() => {
          setFailed(false);
          setEditing(shown);
        }}
        onRevoke={onRevoke}
      />
    </li>
  );
}
