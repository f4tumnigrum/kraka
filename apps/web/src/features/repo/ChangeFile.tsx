import { Check } from "lucide-react";
import { memo, useState } from "react";
import type { DiffFile } from "@kraka/interface-core";
import { useText } from "../../shared/i18n/text";
import { ChangeRow } from "../chat/timeline/ChangeRow";

export const ChangeFile = memo(function ChangeFile({
  file,
  included,
  onInclude,
}: {
  readonly file: DiffFile;
  readonly included: boolean | null;
  readonly onInclude: (path: string, included: boolean) => void;
}) {
  const text = useText();
  const [open, setOpen] = useState(false);
  const name = file.path.slice(file.path.lastIndexOf("/") + 1);
  return (
    <ChangeRow
      file={file}
      open={open}
      dimmed={included === false}
      onToggle={() => {
        setOpen((current) => !current);
      }}
      lead={
        included === null ? undefined : (
          <label className="relative grid size-4 shrink-0 place-items-center">
            <input
              type="checkbox"
              aria-label={text.repo.selectFile(name)}
              checked={included}
              className="peer absolute inset-0 cursor-pointer opacity-0"
              onChange={(event) => {
                onInclude(file.path, event.target.checked);
              }}
            />
            <span
              aria-hidden
              className="grid size-3.5 place-items-center rounded-sm bg-foreground/[0.07] text-transparent transition-colors duration-100 peer-checked:bg-foreground/[0.13] peer-checked:text-foreground/85 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/60"
            >
              <Check className="size-2.5 stroke-[3.2]" />
            </span>
          </label>
        )
      }
    />
  );
});
