import { type ProjectRelation, lastSegmentOf, parentOf } from "@kraka/interface-core";
import { type RefObject, useState } from "react";
import type { FolderPicker, ProjectsClient } from "../../platform/contract";
import type { PalettePlaces } from "./usePalettePlaces";

export type DirectState =
  | { readonly kind: "idle" }
  | { readonly kind: "choosing" }
  | { readonly kind: "adding"; readonly name: string }
  | { readonly kind: "failed"; readonly error: unknown };

export interface DirectAdd {
  readonly state: DirectState;
  readonly choose: () => void;
  readonly add: (path: string) => void;
}

export function useDirectAdd({
  projects,
  folders,
  places,
  inputRef,
  onDone,
}: {
  readonly projects: Pick<ProjectsClient, "add">;
  readonly folders: FolderPicker | null;
  readonly places: PalettePlaces;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onDone: (projectId: string, relations: readonly ProjectRelation[]) => void;
}): DirectAdd | null {
  const [state, setState] = useState<DirectState>({ kind: "idle" });
  if (folders === null) return null;
  const separator = places.places?.separator ?? "/";
  const busy = state.kind === "choosing" || state.kind === "adding";
  const settle = (next: DirectState): void => {
    setState(next);
    queueMicrotask(() => inputRef.current?.focus());
  };
  const add = (path: string): void => {
    setState({ kind: "adding", name: lastSegmentOf(path, separator) });
    projects.add(path, false).then(
      (added) => {
        const parent = parentOf(path, separator);
        if (parent !== null) places.remember(parent);
        setState({ kind: "idle" });
        onDone(added.projectId, added.relations);
      },
      (error: unknown) => {
        settle({ kind: "failed", error });
      },
    );
  };
  return {
    state,
    add,
    choose: () => {
      if (busy) return;
      setState({ kind: "choosing" });
      folders.choose(places.recent[0] ?? null).then(
        (path) => {
          if (path === null) settle({ kind: "idle" });
          else add(path);
        },
        (error: unknown) => {
          settle({ kind: "failed", error });
        },
      );
    },
  };
}
