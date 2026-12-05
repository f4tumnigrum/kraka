import { createContext, useContext, useEffect, useRef } from "react";
import { type CommandId, isCommandId } from "@kraka/interface-core";

export type Handlers = Partial<Record<CommandId, () => void>>;

export class CommandHub {
  readonly #handlers = new Map<CommandId, () => void>();

  register(handlers: () => Handlers, ids: readonly CommandId[]): () => void {
    const added = ids.map((id) => {
      const handler = (): void => {
        handlers()[id]?.();
      };
      this.#handlers.set(id, handler);
      return [id, handler] as const;
    });
    return () => {
      for (const [id, handler] of added) {
        if (this.#handlers.get(id) === handler) {
          this.#handlers.delete(id);
        }
      }
    };
  }

  run(id: CommandId): boolean {
    const handler = this.#handlers.get(id);
    handler?.();
    return handler !== undefined;
  }
}

export const CommandContext = createContext<CommandHub | null>(null);

export function useCommandHandlers(handlers: Handlers): void {
  const hub = useContext(CommandContext);
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const ids = Object.keys(handlers).sort().join(" ");
  useEffect(() => {
    if (hub === null || ids === "") {
      return;
    }
    return hub.register(() => latest.current, ids.split(" ").filter(isCommandId));
  }, [hub, ids]);
}
