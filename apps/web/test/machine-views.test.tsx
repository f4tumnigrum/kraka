import { expect, test } from "bun:test";
import { texts } from "@kraka/interface-core";
import { renderToStaticMarkup } from "react-dom/server";
import { createDropdownMenuHandle } from "../src/components/ui/dropdown-menu";
import { createHoverCardHandle } from "../src/components/ui/hover-card";
import { defaultFlags } from "../src/dev/sample-flags";
import { sampleMachines, sampleRemote } from "../src/dev/sample-machines";
import { worldOf } from "../src/features/machines/machine-world";
import { MachineLine } from "../src/features/machines/MachineLine";
import { mergedThreads } from "../src/features/machines/merged-threads";
import { SettingsView } from "../src/features/settings/SettingsView";
import {
  placeWithMachine,
  type RowMachine,
  rowMachineOf,
} from "../src/features/machines/row-machine";
import { ThreadRow } from "../src/features/threads/thread-rows";
import { Store } from "../src/lib/store";
import type { Machines, Platform } from "../src/platform/contract";
import { machineNames } from "../src/platform/machines/machine-names";
import { machineClock } from "./machine-clock";

const now = Date.UTC(2026, 10, 20, 12);

function machinesWith(flags: Partial<typeof defaultFlags>): Machines {
  return sampleMachines({
    language: "en",
    now,
    timers: machineClock().timers,
    names: machineNames(null),
    flags: { ...defaultFlags, ...flags },
  });
}

function platformOf(machines: Machines): Platform {
  const base: Partial<Platform> = {
    kind: "web",
    os: "mac",
    version: "0.1.0",
    language: new Store({ choice: "en", system: "en", language: "en" } as const),
    machines,
    openLink: () => undefined,
    copyText: async () => undefined,
    folders: null,
  };
  return new Proxy(base, {
    get: (target, key) => {
      if (key in target) return target[key as keyof Platform];
      throw new Error(`the view read ${String(key)}`);
    },
  }) as Platform;
}

function settings(
  page: "usage" | "machines",
  machines: Machines,
  where: { readonly machine?: string; readonly item?: string } = {},
): string {
  return renderToStaticMarkup(
    <SettingsView
      page={page}
      machine={where.machine}
      item={where.item}
      platform={platformOf(machines)}
      world={worldOf(machines)}
    />,
  );
}

function remoteOf(machines: Machines): string {
  const remote = machines.list.get().find((machine) => !machine.local);
  if (remote === undefined) throw new Error("the sample has no second machine");
  return remote.id;
}

test("with one machine the machine settings show no machine choice", () => {
  const html = settings("usage", machinesWith({ machines: "one" }));
  expect(html).not.toContain('data-slot="machine-switch"');
  expect(html).not.toContain("studio");
});

test("with two machines the machine settings start with the machine choice", () => {
  const two = machinesWith({});
  const html = settings("usage", two);
  expect(html).toContain('data-slot="machine-switch"');
  expect(html).toContain("This computer");
  const offline = machinesWith({ remote: "offline" });
  expect(settings("usage", offline, { machine: remoteOf(offline) })).toContain("studio · offline");
});

test("a machine's page names it and holds its connections only while it is online", () => {
  const two = machinesWith({});
  const local = settings("machines", two, { item: "local" });
  expect(local).toContain('data-slot="machine-detail"');
  expect(local).toContain("This computer");
  expect(local).toContain("Connections");
  expect(local).toContain("Access and running");
  const offline = machinesWith({ remote: "offline" });
  const away = settings("machines", offline, { item: remoteOf(offline) });
  expect(away).toContain(">studio<");
  expect(away).toContain('data-status="offline"');
  expect(away).not.toContain("Connections");
});

test("the machines page lists every machine with how it is reached and its state", () => {
  const html = settings("machines", machinesWith({ remote: "outdated" }));
  expect(html.match(/>Machines</g)?.length).toBe(1);
  expect(html).toContain('data-machine="local"');
  expect(html).toContain("On this computer");
  expect(html).toContain("At studio.example-tail.ts.net");
  expect(html).toContain('data-status="outdated"');
});

test("the composer line speaks only when the machine cannot be reached", () => {
  const online = machinesWith({});
  const offline = machinesWith({ remote: "offline" });
  const outdated = machinesWith({ remote: "outdated" });
  const remoteOf = (machines: Machines) => {
    const found = machines.list.get()[1];
    if (found === undefined) throw new Error("remote expected");
    return found;
  };
  expect(renderToStaticMarkup(<MachineLine machine={remoteOf(online)} />)).toBe("");
  expect(renderToStaticMarkup(<MachineLine machine={remoteOf(offline)} />)).toContain(
    "studio is offline",
  );
  const old = renderToStaticMarkup(<MachineLine machine={remoteOf(outdated)} />);
  expect(old).toContain("studio needs an update");
  expect(old).toContain(">Update<");
});

function rowHtml(machine: RowMachine | null): string {
  const list = machinesWith({}).list.get();
  const remote = list[1];
  if (remote === undefined) throw new Error("remote expected");
  const thread = mergedThreads(machinesWith({}).list)
    .state.get()
    .rows.find((row) => row.summary.threadId.startsWith(`${remote.id}/`))?.summary;
  if (thread === undefined) throw new Error("remote thread expected");
  return renderToStaticMarkup(
    <ThreadRow
      thread={thread}
      machine={machine}
      state={null}
      needsHuman={false}
      moment={{ kind: "activity", at: now }}
      project="dotfiles"
      slim={false}
      selected={false}
      picked={false}
      active={false}
      renaming={false}
      drag={null}
      dragging={false}
      clock={null}
      language="en"
      quick={[]}
      snoozes={createDropdownMenuHandle<string>()}
      cards={createHoverCardHandle<string>()}
      onQuick={() => undefined}
      onOpen={() => undefined}
      onPick={() => undefined}
      onRename={() => undefined}
    />,
  );
}

test("a sidebar row names another machine and says when it is offline", () => {
  const local = rowHtml(null);
  expect(local).toContain("dotfiles");
  expect(local).not.toContain("studio");
  expect(local).not.toContain("data-offline");
  const away = rowHtml({ name: "studio", offline: false });
  expect(away).toContain("dotfiles · studio");
  expect(away).not.toContain("data-offline");
  const offline = rowHtml({ name: "studio", offline: true });
  expect(offline).toContain("dotfiles · studio · offline");
  expect(offline).toContain("data-offline");
  expect(offline).toContain("opacity-65");
});

test("only threads on another machine carry its name, and only when there are several", () => {
  const text = texts.en;
  const one = machinesWith({ machines: "one" });
  const two = machinesWith({ remote: "offline" });
  const states = (machines: Machines) => worldOf(machines).states.get();
  expect(rowMachineOf(text, states(one), `local/cnv_x`)).toBeNull();
  expect(rowMachineOf(text, states(two), `local/cnv_x`)).toBeNull();
  expect(rowMachineOf(text, states(two), `${sampleRemote}/cnv_x`)).toEqual({
    name: "studio",
    offline: true,
  });
  expect(rowMachineOf(text, states(two), "nobody/cnv_x")).toBeNull();
  expect(placeWithMachine(text, "dotfiles", null)).toBe("dotfiles");
  expect(placeWithMachine(text, null, { name: "studio", offline: false })).toBe(
    `${text.list.noProject} · studio`,
  );
});
