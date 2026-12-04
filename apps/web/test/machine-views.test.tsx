import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultFlags } from "../src/dev/sample-flags";
import { sampleMachines } from "../src/dev/sample-machines";
import { worldOf } from "../src/features/machines/machine-world";
import { MachineLine } from "../src/features/machines/MachineLine";
import { SettingsView } from "../src/features/settings/SettingsView";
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

function settings(page: "devices" | "usage" | "machines", machines: Machines): string {
  return renderToStaticMarkup(
    <SettingsView page={page} platform={platformOf(machines)} world={worldOf(machines)} />,
  );
}

test("with one machine the machine settings show no machine row", () => {
  const one = machinesWith({ machines: "one" });
  for (const page of ["devices", "usage"] as const) {
    const html = settings(page, one);
    expect(html).not.toContain('data-slot="machine-switch"');
    expect(html).not.toContain("studio");
  }
});

test("with two machines the machine settings start with the machine names", () => {
  const two = machinesWith({});
  const html = settings("devices", two);
  expect(html).toContain('data-slot="machine-switch"');
  expect(html).toContain("This computer");
  expect(html).toContain("studio");
  const offline = settings("devices", machinesWith({ remote: "offline" }));
  expect(offline).toContain("studio · offline");
});

test("the machines page lists every machine with how it is reached and its state", () => {
  const html = settings("machines", machinesWith({ remote: "outdated" }));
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
