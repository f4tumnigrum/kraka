import { File as FileIcon, Folder, SquareSlash } from "lucide-react";
import { useEffect } from "react";
import { cn } from "../../../lib/utils";
import { useText } from "../../../shared/i18n/text";
import { ComposerDrawer } from "./ComposerDrawer";
import type { Option, Status } from "./useCompletion";

export function optionId(list: string, index: number): string {
  return `${list}-${String(index)}`;
}

function iconOf(option: Option) {
  return option.kind === "command"
    ? (option.command.icon ?? SquareSlash)
    : option.kind === "dir"
      ? Folder
      : FileIcon;
}

const note = "px-2 text-ui-caption leading-7 text-muted-foreground";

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
  const label = kind === "/" ? text.composer.commands : text.composer.files;

  useEffect(() => {
    document.getElementById(optionId(id, highlighted))?.scrollIntoView({ block: "nearest" });
  }, [id, highlighted]);

  return (
    <ComposerDrawer kind={kind === "/" ? "commands" : "files"} label={label} over>
      <ul
        id={id}
        role="listbox"
        aria-label={label}
        data-slot="composer-completion"
        className="scrollbar-none m-0 flex max-h-[12.5rem] list-none flex-col overflow-y-auto p-1"
      >
        {options.map((option, index) => {
          const Icon = iconOf(option);
          const active = index === highlighted;
          const meta =
            option.kind === "command"
              ? `/${option.command.name}${option.command.argument === undefined ? "" : ` ${option.command.argument}`}`
              : option.path.includes("/")
                ? option.path.slice(0, option.path.lastIndexOf("/") + 1)
                : null;
          return (
            <li
              key={option.key}
              id={optionId(id, index)}
              role="option"
              aria-selected={active}
              className={cn(
                "flex h-7 w-full min-w-0 shrink-0 cursor-default items-center gap-2 rounded-[10px] px-2 text-ui-label",
                active ? "bg-foreground/[0.07] text-foreground" : "text-foreground/85",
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
                  "size-3.5 shrink-0 stroke-[1.8]",
                  active ? "text-(--highlight)" : "text-muted-foreground",
                )}
              />
              <span className="min-w-0 truncate">
                {option.kind === "command" ? option.command.label : option.name}
                {option.kind === "dir" ? "/" : ""}
              </span>
              {meta === null ? null : (
                <span className="ml-auto max-w-[60%] min-w-0 shrink-0 truncate pl-3 font-mono text-code font-normal text-muted-foreground">
                  {meta}
                </span>
              )}
            </li>
          );
        })}
        {options.length === 0 && status === null ? (
          <li role="presentation" className={note}>
            {text.composer.noMatch}
          </li>
        ) : null}
        {status?.kind === "loading" && options.length === 0 ? (
          <li role="status" className={note}>
            {text.composer.loading}
          </li>
        ) : null}
        {status?.kind === "failed" ? (
          <li role="status" className={cn(note, "text-destructive")}>
            {text.list.failed(explain(status.error))}
          </li>
        ) : null}
      </ul>
    </ComposerDrawer>
  );
}
