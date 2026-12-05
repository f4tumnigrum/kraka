import { memo } from "react";
import type { Block } from "@kraka/interface-core";
import { MarkDivider } from "./MarkDivider";
import { NoteLine } from "./NoteLine";
import { TurnView } from "./TurnView";
import { UndoneFold } from "./UndoneFold";

export const BlockView = memo(function BlockView({ block }: { readonly block: Block }) {
  switch (block.type) {
    case "turn":
      return <TurnView turn={block.turn} />;
    case "mark":
      return <MarkDivider mark={block.mark} />;
    case "undone":
      return <UndoneFold id={block.key} turns={block.turns} />;
    case "note":
      return (
        <div className="py-2">
          <NoteLine note={block.note} />
        </div>
      );
  }
});
