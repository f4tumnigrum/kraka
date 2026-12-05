import { maxMachineName } from "@kraka/interface-core";
import { useState } from "react";
import { cn } from "../../lib/utils";
import type { Machine } from "../../platform/contract";
import { useText } from "../../shared/i18n/text";
import { machineName } from "./machine-name";

export function MachineNameField({
  machine,
  className,
  onRename,
  onDone,
}: {
  readonly machine: Machine;
  readonly className?: string;
  readonly onRename: (name: string | null) => Promise<void>;
  readonly onDone: (refocus: boolean) => void;
}) {
  const text = useText();
  const [value, setValue] = useState(machine.localName ?? "");
  const [failed, setFailed] = useState(false);
  const save = (refocus: boolean): void => {
    const next = value.trim();
    if (next === (machine.localName ?? "")) {
      onDone(refocus);
      return;
    }
    onRename(next === "" ? null : next).then(
      () => {
        onDone(refocus);
      },
      () => {
        setFailed(true);
      },
    );
  };
  return (
    <input
      value={value}
      maxLength={maxMachineName}
      placeholder={machine.hostLabel ?? machineName(text, machine)}
      aria-label={text.machines.name}
      aria-invalid={failed || undefined}
      spellCheck={false}
      ref={(node) => {
        node?.focus();
      }}
      className={cn(
        "min-w-0 rounded-sm bg-transparent text-foreground outline-none placeholder:text-muted-foreground",
        failed && "text-destructive",
        className,
      )}
      onChange={(event) => {
        setValue(event.target.value);
        setFailed(false);
      }}
      onBlur={() => {
        save(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          save(true);
        }
        if (event.key === "Escape") {
          event.stopPropagation();
          onDone(true);
        }
      }}
    />
  );
}
