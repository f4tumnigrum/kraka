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
        "min-h-5 truncate py-0.5 text-ui-caption transition-opacity duration-150",
        tone === "problem" ? "text-destructive" : "text-muted-foreground",
        text === null && "opacity-0",
      )}
    >
      {text ?? ""}
    </p>
  );
}
