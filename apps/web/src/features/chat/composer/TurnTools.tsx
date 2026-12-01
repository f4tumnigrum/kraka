import { FilePenLine, ShieldCheck, ShieldHalf, ShieldOff, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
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
import type { Language, PolicyPreset } from "@kraka/interface-core";
import { useText } from "../../../shared/i18n/text";
import { phrases } from "../../../shared/i18n/conversations";
import { chip, chipIcon } from "./chrome";

const presetOrder: readonly PolicyPreset[] = ["ask", "workspace_auto", "unattended", "full_access"];

const presetIcons: Record<PolicyPreset, LucideIcon> = {
  ask: ShieldCheck,
  workspace_auto: FilePenLine,
  unattended: ShieldHalf,
  full_access: ShieldOff,
};

export function PolicyButton({
  preset,
  language,
  onPreset,
}: {
  readonly preset: PolicyPreset;
  readonly language: Language;
  readonly onPreset: (preset: PolicyPreset) => void;
}) {
  const text = useText();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const choices = useId();
  const Icon = presetIcons[preset];
  const danger = preset === "full_access";
  const others = presetOrder.filter((known) => known !== preset);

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

  const pick = (known: PolicyPreset): void => {
    setOpen(false);
    trigger.current?.focus();
    if (known === "full_access") {
      setConfirming(true);
      return;
    }
    onPreset(known);
  };

  return (
    <>
      <div
        ref={group}
        role="group"
        aria-label={text.composer.policy}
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
          aria-label={phrases(language, [text.composer.policy, text.list.presets[preset]])}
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
          <span className="truncate">{text.composer.presets[preset]}</span>
        </button>
        <div id={choices} className="flex items-center" hidden={!open}>
          {open
            ? others.map((known, index) => {
                const ItemIcon = presetIcons[known];
                const risky = known === "full_access";
                return (
                  <button
                    key={known}
                    type="button"
                    aria-label={text.list.presets[known]}
                    style={{ animationDelay: `${String(index * 40)}ms` }}
                    className={cn(
                      chip,
                      "animate-in duration-200 ease-out fade-in-0 slide-in-from-left-2 [animation-fill-mode:both]",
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
                    <span className="whitespace-nowrap">{text.composer.presets[known]}</span>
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
                onPreset("full_access");
              }}
            >
              {text.list.presets.full_access}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
