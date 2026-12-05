import type { AddableExecutor, Language } from "@kraka/interface-core";
import { X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { explain } from "../../shared/i18n/conversations";
import { useText } from "../../shared/i18n/text";
import { Palette } from "../palette/Palette";
import { type PaletteCrumb, PaletteCrumbs } from "../palette/PaletteCrumbs";
import { AddExecutorForm } from "./AddExecutorForm";
import { AddExecutorList } from "./AddExecutorList";
import type { ExecutorHelp } from "./executor-help";

type View =
  | { readonly kind: "list" }
  | { readonly kind: "item"; readonly id: string }
  | { readonly kind: "command" };

export function AddExecutor({
  help,
  language,
  onClose,
  onAdded,
}: {
  readonly help: ExecutorHelp;
  readonly language: Language;
  readonly onClose: () => void;
  readonly onAdded: (instanceId: string) => void;
}) {
  const text = useText();
  const words = text.executors;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>({ kind: "list" });
  const [filter, setFilter] = useState("");
  const [items, setItems] = useState<readonly AddableExecutor[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const client = help.client;
  const load = useCallback(
    (live: () => boolean) => {
      client.addable().then(
        (list) => {
          if (!live()) return;
          setItems(list);
          setFailed(null);
        },
        (error: unknown) => {
          if (live()) setFailed(explain(text, language, error));
        },
      );
    },
    [client, text, language],
  );
  useEffect(() => {
    let live = true;
    load(() => live);
    return () => {
      live = false;
    };
  }, [load]);
  const picked =
    view.kind === "item"
      ? (items?.find((item) => `${item.kind}:${item.id}` === view.id) ?? null)
      : null;
  const show = (next: View): void => {
    setView(next);
    queueMicrotask(() => inputRef.current?.focus());
  };
  const back = (): void => {
    if (view.kind === "list") onClose();
    else show({ kind: "list" });
  };
  const crumbs: PaletteCrumb[] = [
    {
      key: "list",
      label: words.add,
      onSelect: () => {
        show({ kind: "list" });
      },
    },
    ...(view.kind === "list"
      ? []
      : [
          {
            key: view.kind,
            label: view.kind === "command" ? words.adding.command : (picked?.name ?? ""),
            onSelect: () => undefined,
          },
        ]),
  ];
  return (
    <Palette
      open
      label={words.add}
      focus={inputRef}
      returnFocus
      onBack={back}
      onClose={onClose}
      header={
        <>
          <PaletteCrumbs label={words.adding.crumbs} crumbs={crumbs} />
          <button
            type="button"
            aria-label={words.close}
            className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
            onClick={onClose}
          >
            <X aria-hidden className="size-3.5 stroke-[1.8]" />
          </button>
        </>
      }
    >
      {view.kind === "list" || (view.kind === "item" && picked === null) ? (
        <AddExecutorList
          key="list"
          items={items}
          failed={failed}
          filter={filter}
          listId={listId}
          inputRef={inputRef}
          onFilter={setFilter}
          onPick={(item) => {
            show({ kind: "item", id: `${item.kind}:${item.id}` });
          }}
          onCommand={() => {
            show({ kind: "command" });
          }}
        />
      ) : (
        <AddExecutorForm
          key={`${view.kind}:${view.kind === "item" ? view.id : ""}:${String(picked?.installed ?? false)}:${String(round)}`}
          item={picked}
          help={help}
          language={language}
          listId={listId}
          inputRef={inputRef}
          onAdded={onAdded}
          onRecheck={() => {
            setRound(round + 1);
            load(() => true);
          }}
        />
      )}
    </Palette>
  );
}
