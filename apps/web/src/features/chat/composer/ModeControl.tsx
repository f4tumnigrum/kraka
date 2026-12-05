import { FilePenLine, ShieldCheck, ShieldOff, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  type Language,
  type PermissionMode,
  permissionModes,
  withinCeiling,
} from "@kraka/interface-core";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { cn } from "../../../lib/utils";
import { phrases } from "../../../shared/i18n/conversations";
import { useText } from "../../../shared/i18n/text";
import { chip, chipIcon, chipLabel } from "./chrome";

const modeIcons: Record<PermissionMode, LucideIcon> = {
  ask: ShieldCheck,
  edits: FilePenLine,
  open: ShieldOff,
};

export function ModeControl({
  mode,
  ceiling,
  language,
  onMode,
}: {
  readonly mode: PermissionMode;
  readonly ceiling: PermissionMode;
  readonly language: Language;
  readonly onMode?: ((mode: PermissionMode) => void) | undefined;
}) {
  const text = useText();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const choices = useId();
  const Icon = modeIcons[mode];
  const danger = mode === "open";
  const others = permissionModes.filter((known) => known !== mode && withinCeiling(known, ceiling));
  const label = phrases(language, [text.composer.policy, text.composer.modeNames[mode]]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const outside = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || group.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  if (onMode === undefined || others.length === 0) {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        data-slot="mode"
        className={cn(chipLabel, danger && "text-destructive")}
      >
        <Icon className="size-3.5 shrink-0 stroke-[1.8] opacity-80" aria-hidden />
        <span className="truncate @max-[26rem]/composer:hidden">{text.composer.modes[mode]}</span>
      </span>
    );
  }

  const pick = (known: PermissionMode): void => {
    setOpen(false);
    trigger.current?.focus();
    if (known === "open") {
      setConfirming(true);
      return;
    }
    onMode(known);
  };

  return (
    <>
      <div
        ref={group}
        role="group"
        aria-label={text.composer.policy}
        data-slot="mode"
        className="flex min-w-0 items-center"
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            setOpen(false);
            trigger.current?.focus();
          }
        }}
        onBlur={(event) => {
          if (
            !(event.relatedTarget instanceof Node) ||
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            setOpen(false);
          }
        }}
      >
        <button
          ref={trigger}
          type="button"
          aria-label={label}
          title={label}
          aria-expanded={open}
          aria-controls={choices}
          className={cn(
            chip,
            open && "text-foreground",
            danger && "text-destructive hover:text-destructive",
          )}
          onClick={() => {
            setOpen((current) => !current);
          }}
        >
          <Icon
            className={cn(chipIcon, open && "opacity-100", !danger && "text-(--highlight)")}
            aria-hidden
          />
          <span className={cn("truncate", !open && "@max-[26rem]/composer:hidden")}>
            {text.composer.modes[mode]}
          </span>
        </button>
        <div id={choices} className="flex items-center" hidden={!open}>
          {open
            ? others.map((known) => {
                const ItemIcon = modeIcons[known];
                const risky = known === "open";
                return (
                  <button
                    key={known}
                    type="button"
                    aria-label={text.composer.modeNames[known]}
                    className={cn(
                      chip,
                      "animate-in duration-150 ease-out fade-in-0 [animation-fill-mode:both]",
                      risky && "text-destructive/75 hover:text-destructive",
                    )}
                    onClick={() => {
                      pick(known);
                    }}
                  >
                    <ItemIcon
                      aria-hidden
                      className={cn(
                        "size-3.5 shrink-0 stroke-[1.8] opacity-60 transition-[opacity,color] duration-150 group-hover/option:opacity-100",
                        risky ? "text-destructive" : "group-hover/option:text-(--highlight)",
                      )}
                    />
                    <span className="whitespace-nowrap">{text.composer.modes[known]}</span>
                  </button>
                );
              })
            : null}
        </div>
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="text-destructive">
              <ShieldOff aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>{text.composer.fullAccessTitle}</AlertDialogTitle>
            <AlertDialogDescription>{text.composer.fullAccessWarn}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{text.list.cancel}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirming(false);
                onMode("open");
              }}
            >
              {text.composer.modeNames.open}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
