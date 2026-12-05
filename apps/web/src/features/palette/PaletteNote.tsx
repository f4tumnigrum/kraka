import { cn } from "../../lib/utils";

export function PaletteNote({
  text,
  tone,
}: {
  readonly text: string | null;
  readonly tone: "problem" | "quiet";
}) {
  return (
    <p
      role={tone === "problem" ? "alert" : "status"}
      className={cn(
        "truncate text-ui-caption",
        tone === "problem" ? "text-destructive" : "text-muted-foreground",
        text === null || text === "" ? "hidden" : "leading-6",
      )}
    >
      {text ?? ""}
    </p>
  );
}
