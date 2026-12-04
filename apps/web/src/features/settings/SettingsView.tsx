import { machinePageOf } from "@kraka/interface-core";
import { useReadable } from "../../hooks/use-readable";
import { cn } from "../../lib/utils";
import type { SettingsPage } from "../../navigation/route";
import type { Platform } from "../../platform/contract";
import { bind } from "../machines/bind";
import type { MachineWorld } from "../machines/machine-world";
import { MachineSwitch } from "../machines/MachineSwitch";
import { MissingMachine } from "../machines/MissingMachine";
import { resolveMachine } from "../machines/resolve-machine";
import { AboutPage } from "./AboutPage";
import { AppearancePage } from "./appearance/AppearancePage";
import { GeneralPage } from "./GeneralPage";
import { KeysPage } from "./keys/KeysPage";
import { UsagePage } from "../usage/UsagePage";
import { DevicesPage } from "./DevicesPage";
import { ExecutorsPage } from "./ExecutorsPage";
import { MachinesPage } from "./MachinesPage";

function Page({
  page,
  machine,
  item,
  platform,
  world,
}: {
  readonly page: SettingsPage;
  readonly machine: string | undefined;
  readonly item: string | undefined;
  readonly platform: Platform;
  readonly world: MachineWorld;
}) {
  const machines = useReadable(world.list);
  const states = useReadable(world.states);
  const scoped = machinePageOf(page);
  if (scoped !== null) {
    const localStatus = states.find((state) => state.machine.local)?.status ?? null;
    const found = resolveMachine(machines, machine, localStatus);
    if (found.kind === "missing") return <MissingMachine id={found.id} platform={platform} />;
    if (found.kind === "pending") return null;
    const bound = bind(platform, found.machine);
    const route = found.machine.local ? undefined : found.machine.id;
    return (
      <>
        {machines.length > 1 ? (
          <MachineSwitch states={states} current={found.machine.id} page={scoped} />
        ) : null}
        {scoped === "usage" ? (
          <UsagePage platform={bound} />
        ) : scoped === "executors" ? (
          <ExecutorsPage item={item} machine={route} platform={bound} />
        ) : (
          <DevicesPage platform={bound} />
        )}
      </>
    );
  }
  switch (page) {
    case "general":
      return <GeneralPage platform={platform} />;
    case "appearance":
      return <AppearancePage platform={platform} />;
    case "keys":
      return <KeysPage platform={platform} />;
    case "machines":
      return <MachinesPage platform={platform} world={world} />;
    default:
      return <AboutPage platform={platform} />;
  }
}

export function SettingsView({
  page,
  machine,
  item,
  platform,
  world,
}: {
  readonly page: SettingsPage;
  readonly machine?: string | undefined;
  readonly item?: string | undefined;
  readonly platform: Platform;
  readonly world: MachineWorld;
}) {
  return (
    <div className="page-viewport">
      <div
        className={cn(
          "mx-auto flex w-full min-w-0 flex-col gap-3 px-4 pt-8 pb-14 sm:px-6",
          page === "executors" && item === undefined
            ? "max-w-[1180px]"
            : page === "usage"
              ? "max-w-[880px]"
              : "max-w-[720px]",
        )}
      >
        <Page page={page} machine={machine} item={item} platform={platform} world={world} />
      </div>
    </div>
  );
}
