import { File as FileIcon, Folder, SquareSlash } from "lucide-react";
import { useEffect } from "react";
import { LiquidGlass } from "../../../components/ui/liquid-glass";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import type { Option, Status } from "./useCompletion";

export function optionId(list: string, index: number): string {
  return `${list}-${String(index)}`;
}

function iconOf(option: Option) {
  return option.kind === "command" ? SquareSlash : option.kind === "dir" ? Folder : FileIcon;
}

export function CompletionList({
  id,
  kind,
  options,
  highlighted,
  status,
  explain,
  onPick,
  onHover,
}: {
  readonly id: string;
  readonly kind: "/" | "@";
  readonly options: readonly Option[];
  readonly highlighted: number;
  readonly status: Status;
  readonly explain: (error: unknown) => string;
  readonly onPick: (option: Option) => void;
  readonly onHover: (index: number) => void;
}) {
  const text = useText();

  useEffect(() => {
    document.getElementById(optionId(id, highlighted))?.scrollIntoView({ block: "nearest" });
  }, [id, highlighted]);

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-full z-30 mb-1.5 flex justify-center"
      data-slot="composer-completion"
    >
      <LiquidGlass
        intensity={0.8}
        interactive={false}
        className="pointer-events-auto w-[min(560px,calc(100vw-2rem))] overflow-hidden rounded-[calc(var(--radius)+8px)] shadow-none!"
      >
        <ul
          id={id}
          role="listbox"
          aria-label={kind === "/" ? text.composer.commands : text.composer.files}
          className="scrollbar-none relative z-10 m-0 max-h-[208px] list-none overflow-y-auto p-1.5"
        >
          <li
            role="presentation"
            className="px-1.5 py-0.5 text-ui-micro font-medium text-muted-foreground/60"
          >
            {kind === "/" ? text.composer.commands : text.composer.files}
          </li>
          {options.map((option, index) => {
            const Icon = iconOf(option);
            const active = index === highlighted;
            const meta =
              option.kind === "command"
                ? `/${option.command.name}${option.command.argument === undefined ? "" : ` ${option.command.argument}`}`
                : option.path.includes("/")
                  ? option.path.slice(0, option.path.lastIndexOf("/"))
                  : null;
            return (
              <li
                key={option.key}
                id={optionId(id, index)}
                role="option"
                aria-selected={active}
                className={cn(
                  "flex h-6 w-full min-w-0 cursor-default items-center gap-2 overflow-hidden rounded-[calc(var(--radius)-2px)] px-2 text-ui-caption font-medium text-foreground/85",
                  active && "bg-foreground/[0.08] text-foreground",
                )}
                onPointerDown={(event) => {
                  event.preventDefault();
                }}
                onPointerMove={() => {
                  if (!active) {
                    onHover(index);
                  }
                }}
                onClick={() => {
                  onPick(option);
                }}
              >
                <Icon
                  aria-hidden
                  className={cn(
                    "size-3 shrink-0 stroke-[1.8]",
                    active ? "text-foreground/90" : "text-muted-foreground/60",
                  )}
                />
                <span className="min-w-0 flex-1 truncate">
                  {option.kind === "command" ? option.command.label : option.name}
                  {option.kind === "dir" ? "/" : ""}
                </span>
                {meta === null ? null : (
                  <span className="ml-auto max-w-[60%] min-w-0 shrink-0 truncate text-ui-nano font-medium text-muted-foreground/50">
                    {meta}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {options.length === 0 && status === null ? (
          <div className="relative z-10 px-3 pb-2 text-ui-micro text-muted-foreground/60">
            {text.composer.noMatch}
          </div>
        ) : null}
        {status?.kind === "loading" ? (
          <div
            role="status"
            className="relative z-10 px-3 pb-2 text-ui-micro text-muted-foreground/60"
          >
            {text.composer.loading}
          </div>
        ) : null}
        {status?.kind === "failed" ? (
          <div role="status" className="relative z-10 px-3 pb-2 text-ui-micro text-destructive">
            {text.list.failed(explain(status.error))}
          </div>
        ) : null}
      </LiquidGlass>
    </div>
  );
}
