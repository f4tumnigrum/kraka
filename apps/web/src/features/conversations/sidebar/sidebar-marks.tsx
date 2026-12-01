import {
  Archive,
  Bot,
  Eraser,
  FileInput,
  FileQuestionMark,
  FileWarning,
  FolderX,
  ListEnd,
  Lock,
  ShieldAlert,
  ShieldBan,
  ShieldHalf,
  ShieldOff,
  SquareTerminal,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../../../lib/utils";
import { type MarkKind, graveMark } from "@kraka/interface-core";

const icons: Readonly<Record<MarkKind, LucideIcon>> = {
  archived: Archive,
  imported: FileInput,
  frozen: Lock,
  damaged: FileWarning,
  missing: FolderX,
  cleaned: Eraser,
  unconfirmed: FileQuestionMark,
  policy_unavailable: ShieldBan,
  full_access: ShieldOff,
  gate: ShieldHalf,
  unguarded: ShieldAlert,
  queued: ListEnd,
  jobs: SquareTerminal,
  agents: Bot,
  timers: Timer,
};

export function MarkIcon({
  kind,
  className,
}: {
  readonly kind: MarkKind;
  readonly className?: string;
}) {
  const Icon = icons[kind];
  return (
    <Icon
      className={cn(
        "size-3 shrink-0 stroke-[1.75]",
        graveMark(kind) && "text-destructive",
        className,
      )}
      aria-hidden
    />
  );
}
