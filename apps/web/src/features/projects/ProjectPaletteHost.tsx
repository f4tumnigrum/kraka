import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useReadable } from "../../hooks/use-readable";
import type { Machine, Platform } from "../../platform/contract";
import { localOf, type MachineWorld } from "../machines/machine-world";
import { MachinePalette } from "../machines/MachinePalette";
import { machineName } from "../machines/machine-name";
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

type PaletteHost = Pick<Platform, "os" | "language" | "folders">;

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
  world,
  onOpenProject,
  children,
}: {
  readonly platform: PaletteHost;
  readonly world: MachineWorld;
  readonly onOpenProject: (machine: string, projectId: string) => void;
  readonly children: ReactNode;
}) {
  const machines = useReadable(world.list);
  const local = localOf(machines);
  return local === undefined ? (
    children
  ) : (
    <MachinePaletteHost
      platform={platform}
      world={world}
      machines={machines}
      local={local}
      onOpenProject={onOpenProject}
    >
      {children}
    </MachinePaletteHost>
  );
}

function MachinePaletteHost({
  platform,
  world,
  machines,
  local,
  onOpenProject,
  children,
}: {
  readonly platform: PaletteHost;
  readonly world: MachineWorld;
  readonly machines: readonly Machine[];
  readonly local: Machine;
  readonly onOpenProject: (machine: string, projectId: string) => void;
  readonly children: ReactNode;
}) {
  const text = useText();
  const states = useReadable(world.access);
  const many = machines.length > 1;
  const [target, setTarget] = useState<string | null>(null);
  const machine = machines.find((known) => known.id === target) ?? local;
  const access = useReadable(machine.work.projects.access);
  const connection = useReadable(machine.work.connection);
  const { language } = useReadable(platform.language);
  const catalog = useReadable(machine.work.catalog);
  const [opening, setOpening] = useState<PaletteOpening | null>(null);
  const choosing = many && target === null;
  const suggestions = useRecentFolders(
    machine.work.projects,
    catalog.projects,
    opening !== null && !choosing && connection.link === "connected",
  );
  const [round, setRound] = useState(0);
  const [added, setAdded] = useState<AddedNote | null>(null);
  const latest = useRef(0);
  const blockOf = (held: Machine): string | null => {
    const found = states.find((state) => state.machine.id === held.id)?.access.add ?? null;
    return found === null ? null : text.projects.blocks[found];
  };
  const block = many
    ? machines.some((held) => blockOf(held) === null)
      ? null
      : blockOf(local)
    : access.add === null
      ? null
      : text.projects.blocks[access.add];
  const folders = connection.local ? platform.folders : null;
  const localConnection = useReadable(local.work.connection);
  const localFolders = localConnection.local ? platform.folders : null;

  const open = (next: PaletteOpening = {}): void => {
    if (block !== null) return;
    latest.current += 1;
    setRound(latest.current);
    setAdded(null);
    setTarget(many && next.add === undefined && next.dropped !== true ? null : local.id);
    setOpening(next);
  };
  const closeLater = (): void => {
    const mine = latest.current;
    setTimeout(() => {
      if (latest.current === mine) setOpening(null);
    }, closeMs);
  };
  useCommandHandlers({ "project.add": () => open() });

  const drop = useEffectEvent((event: DragEvent) => {
    if (event.defaultPrevented || block !== null) return;
    const file = droppedFolder(event);
    if (file === null) return;
    event.preventDefault();
    const path = localFolders?.dropped(file) ?? null;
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
      {opening === null ? null : choosing ? (
        <MachinePalette
          key={`${String(round)}:machines`}
          world={world}
          onPick={setTarget}
          onClose={closeLater}
        />
      ) : (
        <ProjectPalette
          key={`${String(round)}:${machine.id}`}
          opening={opening}
          machine={machine.id}
          chooser={
            many
              ? {
                  label: machineName(text, machine),
                  onSelect: () => {
                    setTarget(null);
                  },
                }
              : null
          }
          projects={machine.work.projects}
          environment={connection.environmentId ?? machine.id}
          os={platform.os}
          language={language}
          folders={folders}
          suggestions={suggestions}
          block={block}
          online={connection.link === "connected"}
          onClose={closeLater}
          onDone={(projectId, relations) => {
            setAdded({ machine: machine.id, projectId, relations });
            onOpenProject(machine.id, projectId);
            focusComposer();
          }}
          onPending={(creationId) => {
            onOpenProject(machine.id, creationId);
          }}
        />
      )}
    </ProjectPaletteContext>
  );
}
