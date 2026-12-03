import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useReadable } from "../../hooks/use-readable";
import type { Platform } from "../../platform/contract";
import { useCommandHandlers } from "../../navigation/command-hub";
import { useText } from "../../shared/i18n/text";
import { focusComposer } from "./focus-composer";
import {
  type AddedNote,
  type PaletteOpening,
  ProjectPaletteContext,
} from "./project-palette-context";
import { ProjectPalette } from "./ProjectPalette";
import { useRecentFolders } from "./use-recent-folders";

type PaletteHost = Pick<Platform, "os" | "language" | "folders"> & {
  readonly work: Pick<Platform["work"], "projects" | "connection" | "catalog">;
};

const closeMs = 160;

function droppedFolder(event: DragEvent): File | null {
  const items = event.dataTransfer?.items;
  if (items === undefined) return null;
  for (const item of items) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry();
    if (entry?.isDirectory === true) return item.getAsFile();
  }
  return null;
}

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

export function ProjectPaletteHost({
  platform,
  onOpenProject,
  children,
}: {
  readonly platform: PaletteHost;
  readonly onOpenProject: (projectId: string) => void;
  readonly children: ReactNode;
}) {
  const text = useText();
  const access = useReadable(platform.work.projects.access);
  const connection = useReadable(platform.work.connection);
  const { language } = useReadable(platform.language);
  const catalog = useReadable(platform.work.catalog);
  const [opening, setOpening] = useState<PaletteOpening | null>(null);
  const suggestions = useRecentFolders(
    platform.work.projects,
    catalog.projects,
    opening !== null && connection.link === "connected",
  );
  const [round, setRound] = useState(0);
  const [added, setAdded] = useState<AddedNote | null>(null);
  const latest = useRef(0);
  const block = access.add === null ? null : text.projects.blocks[access.add];
  const folders = connection.local ? platform.folders : null;

  const open = (next: PaletteOpening = {}): void => {
    if (block !== null) return;
    latest.current += 1;
    setRound(latest.current);
    setAdded(null);
    setOpening(next);
  };
  useCommandHandlers({ "project.add": () => open() });

  const drop = useEffectEvent((event: DragEvent) => {
    if (event.defaultPrevented || block !== null) return;
    const file = droppedFolder(event);
    if (file === null) return;
    event.preventDefault();
    const path = folders?.dropped(file) ?? null;
    open(
      path === null
        ? { view: { kind: "folder", purpose: "add" }, input: "", dropped: true }
        : { add: path },
    );
  });
  useEffect(() => {
    const over = (event: DragEvent): void => {
      if (!event.defaultPrevented && carriesFiles(event)) event.preventDefault();
    };
    const dropped = (event: DragEvent): void => {
      drop(event);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", dropped);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", dropped);
    };
  }, []);

  return (
    <ProjectPaletteContext value={{ open, block, added }}>
      {children}
      {opening === null ? null : (
        <ProjectPalette
          key={round}
          opening={opening}
          projects={platform.work.projects}
          environment={connection.environmentId ?? "local"}
          os={platform.os}
          language={language}
          folders={folders}
          suggestions={suggestions}
          block={block}
          online={connection.link === "connected"}
          onClose={() => {
            const mine = latest.current;
            setTimeout(() => {
              if (latest.current === mine) setOpening(null);
            }, closeMs);
          }}
          onDone={(projectId, relations) => {
            setAdded({ projectId, relations });
            onOpenProject(projectId);
            focusComposer();
          }}
          onPending={(creationId) => {
            onOpenProject(creationId);
          }}
        />
      )}
    </ProjectPaletteContext>
  );
}
