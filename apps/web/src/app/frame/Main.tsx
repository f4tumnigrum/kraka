import { useState, type ReactNode } from "react";
import { ConversationView } from "../../features/chat/ConversationView";
import { StartView } from "../../features/chat/StartView";
import { recentStart } from "../../features/chat/composer/start-memory";
import { cn } from "../../lib/utils";
import type { Machine, Platform } from "../../platform/contract";
import { SettingsView } from "../../features/settings/SettingsView";
import { ConnectionNotice } from "../../features/pairing/ConnectionNotice";
import { HostNotice } from "./HostNotice";
import { MachineRechecks } from "../../features/executors/MachineRechecks";
import { bind } from "../../features/machines/bind";
import { localOf, type MachineWorld } from "../../features/machines/machine-world";
import { MissingMachine } from "../../features/machines/MissingMachine";
import { resolveMachine } from "../../features/machines/resolve-machine";
import { draftFolder } from "../../features/projects/draft-folder";
import { useReadable } from "../../hooks/use-readable";
import { tabPanel } from "./TabStrip";
import type { Route } from "../../navigation/route";
import { TitlebarSlot } from "../../shared/titlebar/titlebar-actions";
import { TitlebarLeadSlot } from "../../shared/titlebar/titlebar-leading";

export interface MainProps {
  readonly route: Route;
  readonly platform: Platform;
  readonly world: MachineWorld;
  readonly leading: boolean;
  readonly header: ReactNode;
  readonly panel: string | null;
  readonly panelWidth: number;
  readonly onPanelWidth: (width: number) => void;
}

function homeMachine(machines: readonly Machine[], folder: string | null): Machine | undefined {
  const wanted = folder ?? recentStart().machine;
  return machines.find((machine) => machine.id === wanted) ?? localOf(machines);
}

function View({
  route,
  platform,
  world,
  panelWidth,
  onPanelWidth,
}: Pick<MainProps, "route" | "platform" | "world" | "panelWidth" | "onPanelWidth">) {
  const machines = useReadable(world.list);
  const states = useReadable(world.states);
  const folder = useReadable(draftFolder);
  const localStatus = states.find((state) => state.machine.local)?.status ?? null;
  const start = (machine: Machine | undefined, project: string | null) =>
    machine === undefined ? null : (
      <StartView
        key={`${project === null ? "home" : "draft"}:${machine.id}:${project ?? ""}`}
        machine={machine}
        world={world}
        project={project}
        platform={bind(platform, machine)}
      />
    );
  switch (route.kind) {
    case "home":
      return start(homeMachine(machines, folder?.machine ?? null), null);
    case "draft": {
      if (route.project === null)
        return start(homeMachine(machines, folder?.machine ?? null), null);
      const found = resolveMachine(machines, route.machine, localStatus);
      return found.kind === "missing" ? (
        <MissingMachine id={found.id} platform={platform} />
      ) : found.kind === "pending" ? null : (
        start(found.machine, route.project)
      );
    }
    case "conversation": {
      const found = resolveMachine(machines, route.machine, localStatus);
      return found.kind === "missing" ? (
        <MissingMachine id={found.id} platform={platform} />
      ) : found.kind === "pending" ? null : (
        <ConversationView
          key={`${found.machine.id}/${route.id}`}
          id={route.id}
          machine={found.machine}
          platform={bind(platform, found.machine)}
          panelWidth={panelWidth}
          onPanelWidth={onPanelWidth}
        />
      );
    }
    case "settings":
      return (
        <SettingsView
          key={`${route.page}:${route.machine ?? ""}`}
          page={route.page}
          machine={route.machine}
          item={route.item}
          platform={platform}
          world={world}
        />
      );
  }
}

export function Main({
  route,
  platform,
  world,
  leading,
  header,
  panel,
  panelWidth,
  onPanelWidth,
}: MainProps) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [lead, setLead] = useState<HTMLElement | null>(null);
  const machines = useReadable(world.list);
  const local = localOf(machines);
  return (
    <main className="relative col-start-2 row-start-1 flex min-w-0 flex-col overflow-hidden">
      <MachineRechecks machines={machines} />
      <div className={cn("titlebar titlebar-end drag", leading && "titlebar-lead")}>
        <div
          ref={setLead}
          className="flex shrink-0 items-center empty:hidden"
          data-slot="titlebar-lead"
        />
        {header}
        <div
          ref={setSlot}
          className="mr-1 ml-auto flex min-w-0 shrink-0 items-center pl-2 empty:hidden"
          data-slot="titlebar-actions"
        />
      </div>
      <div
        className="content-card"
        data-region="main"
        tabIndex={-1}
        role={panel === null ? undefined : "tabpanel"}
        id={panel === null ? undefined : tabPanel}
        aria-labelledby={panel ?? undefined}
      >
        <HostNotice platform={platform} />
        {local === undefined ? null : <ConnectionNotice platform={bind(platform, local)} />}
        <TitlebarSlot value={slot}>
          <TitlebarLeadSlot value={lead}>
            <View
              route={route}
              platform={platform}
              world={world}
              panelWidth={panelWidth}
              onPanelWidth={onPanelWidth}
            />
          </TitlebarLeadSlot>
        </TitlebarSlot>
      </div>
    </main>
  );
}
