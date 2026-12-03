import { resolve } from "node:path";
import * as v from "valibot";
import {
  AdapterFamilySchema,
  PermissionModeSchema,
  ProjectIdSchema,
  type CommandReceipt,
  type EnvironmentId,
  type ExecutorListing,
  type ExecutorNextStep,
} from "@kraka/protocol";
import { connectGitClient } from "./git-client";
import { clientDeviceFile } from "./identity";
import { bootstrapLocalOwner } from "./owner-bootstrap";
import { openDeviceCredentials } from "./pairing";

export type ExecutorAddOptions = {
  name?: string | undefined;
  executable?: string | undefined;
  configRoot?: string | undefined;
  project?: string | undefined;
  ceiling?: string | undefined;
};

export function registerPayload(familyName: string, options: ExecutorAddOptions) {
  const family = v.safeParse(AdapterFamilySchema, familyName);
  if (!family.success) throw Error(`Unknown executor family ${familyName}`);
  const ceiling = v.safeParse(v.nullable(PermissionModeSchema), options.ceiling ?? null);
  if (!ceiling.success) throw Error("Expected --ceiling ask, edits or open");
  return {
    family: family.output,
    executable: options.executable === undefined ? null : resolve(options.executable),
    configurationRoot: options.configRoot === undefined ? null : resolve(options.configRoot),
    displayName: options.name ?? null,
    ceiling: ceiling.output,
  };
}

function failure(receipt: CommandReceipt) {
  if (receipt.kind === "accepted") return null;
  if (receipt.kind === "rejected") {
    const f = receipt.failure;
    return f.kind === "missingPermission"
      ? `refused: this CLI device lacks ${f.permission} on the ${f.target.kind}; only the environment owner may manage executors`
      : `refused: ${f.kind}`;
  }
  return "the environment failed to handle the request";
}

export function nextStepLine(step: ExecutorNextStep) {
  const run = (command: string, inProgram: string | null) =>
    `run \`${command}\` in a terminal${inProgram ? ` and type ${inProgram}` : ""}`;
  switch (step.kind) {
    case "none":
      return null;
    case "wait":
      return "a check is running; run kraka executor list again shortly";
    case "enable":
      return "the instance is disabled";
    case "checkAgain":
      return "the last check was inconclusive; run kraka executor recheck";
    case "install":
      return step.command ? `install it: ${run(step.command, null)}` : "install the program";
    case "signIn":
      return `sign in: ${run(step.command, step.inProgram)}, then run kraka executor recheck`;
    case "signInHere":
      return `sign in from the app${step.command ? `, or ${run(step.command, step.inProgram)}` : ""}, then run kraka executor recheck`;
    case "update":
      return `update it${step.minimum ? ` to ${step.minimum} or newer` : ""}${step.command ? `: ${run(step.command, null)}` : ""}`;
  }
}

export function readinessReport(
  result: Extract<
    Extract<CommandReceipt, { kind: "accepted" }>["result"],
    { kind: "executorRefreshed" }
  >,
  listing?: ExecutorListing,
) {
  const r = result.readiness;
  const lines = [
    `instance ${result.instanceId} (version ${result.configurationVersion})`,
    `program: ${result.binaryVersion ?? "version unknown"}`,
    `models: ${result.models?.models.map((m) => m.id + (m.isDefault ? " (default)" : "")).join(", ") || "none found"}`,
    `signed in: ${r.authenticated.state}`,
  ];
  const usable = (key: keyof typeof r) =>
    r[key].state === "yes" ||
    (r.operation.state === "yes" &&
      (key === "authenticated" || key === "model") &&
      r[key].state === "unknown");
  const ready = (["installed", "authenticated", "model", "operation"] as const).every(usable);
  if (ready && r.authenticated.state === "unknown")
    lines.push(
      `sign-in not reported${result.authenticationReason ? ` (${result.authenticationReason})` : ""}; conversations can start and will fail if the program is not signed in`,
    );
  const setup = listing?.setup;
  const step = setup ? nextStepLine(setup.nextStep) : null;
  if (!ready)
    lines.push(
      `not ready${result.authenticationReason ? ` (${result.authenticationReason})` : ""}${step ? `: ${step}` : ""}`,
    );
  const advice = setup?.versionAdvice;
  if (advice?.kind === "updateRecommended" && advice.minimum)
    lines.push(`advice: version ${advice.minimum} or newer is recommended`);
  if (ready) lines.push("ready");
  return { ready, lines };
}

function listingLine(entry: ExecutorListing) {
  const r = entry.readiness;
  const step = entry.setup ? nextStepLine(entry.setup.nextStep) : null;
  return [
    entry.instanceId,
    entry.family,
    JSON.stringify(entry.displayName),
    entry.enabled ? "enabled" : "disabled",
    ...(entry.setup ? [entry.setup.origin] : []),
    `installed=${r?.installed.state ?? "unprobed"}`,
    `signedIn=${r?.authenticated.state ?? "unprobed"}`,
    ...(step ? [`next: ${step}`] : []),
  ].join("  ");
}

type Client = Awaited<ReturnType<typeof connectGitClient>>;
export async function executorRequests(
  environment: EnvironmentId,
  endpoint: string,
  work: (request: Client["request"]) => Promise<void>,
  stateDirectory?: string,
) {
  const device = await openDeviceCredentials(clientDeviceFile());
  let client: Client | undefined;
  try {
    let reg = device.load(environment);
    if (reg?.kind !== "registered" && stateDirectory !== undefined) {
      const bootstrapped = await bootstrapLocalOwner({ stateDirectory, device });
      if (
        bootstrapped.kind === "registered" &&
        bootstrapped.registration.identity.id === environment
      ) {
        device.saveHostRegistration(bootstrapped.registration);
        reg = device.load(environment);
      }
    }
    if (reg?.kind !== "registered")
      throw Error(
        "This CLI device is not registered in the environment; finish the first-use registration in the terminal running kraka start",
      );
    client = await connectGitClient(
      endpoint,
      {
        identity: reg.identity,
        principal: reg.principal,
        signer: { kind: "device", deviceId: device.deviceId, keyId: device.keyId },
        sign: device.sign,
      },
      () => {},
      false,
      () => {},
    );
    await work(client.request);
  } finally {
    client?.close();
    device.close();
  }
}

export async function executorCommand(
  action: "list" | "add" | "recheck" | "forget",
  environment: EnvironmentId,
  endpoint: string,
  options: ExecutorAddOptions & {
    family?: string | undefined;
    instance?: string | undefined;
    json?: boolean | undefined;
  },
  print: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  stateDirectory?: string,
  pause: (ms: number) => Promise<void> = (ms) => Bun.sleep(ms),
) {
  let succeeded = true;
  await executorRequests(
    environment,
    endpoint,
    async (request) => {
      const list = async () => {
        const listed = await request("executor.list", {});
        const refused = failure(listed);
        if (refused || listed.kind !== "accepted" || listed.result.kind !== "executorList")
          throw Error(`executor.list ${refused ?? "returned an unexpected result"}`);
        return listed.result.executors;
      };
      const executors = await list();
      if (action === "list") {
        if (options.json) print(JSON.stringify(executors));
        else if (!executors.length) print("no executor instances; add one with kraka executor add");
        else for (const entry of executors) print(listingLine(entry));
        return;
      }
      if (action === "forget") {
        const entry = executors.find((e) => e.instanceId === options.instance);
        if (!entry) throw Error(`No executor instance ${options.instance ?? ""}`);
        const forgotten = await request("executor.forget", {
          instanceId: entry.instanceId,
          expectedVersion: entry.configurationVersion,
        });
        const refused = failure(forgotten);
        if (refused) throw Error(`executor.forget ${refused}`);
        print(`forgot ${entry.instanceId}; it is not added again automatically`);
        return;
      }
      if (action === "recheck") {
        const target = options.instance
          ? executors.find((e) => e.instanceId === options.instance)
          : null;
        if (options.instance && !target) throw Error(`No executor instance ${options.instance}`);
        const asked = await request("executor.recheck", {
          instanceId: target?.instanceId ?? null,
        });
        const refused = failure(asked);
        if (refused || asked.kind !== "accepted" || asked.result.kind !== "executorRecheck")
          throw Error(`executor.recheck ${refused ?? "returned an unexpected result"}`);
        if (asked.result.retryAfter !== null) await pause(asked.result.retryAfter);
        let current = await list();
        for (let waited = 0; waited < 120 && current.some((e) => e.setup?.checking); waited++) {
          await pause(1000);
          current = await list();
        }
        const shown = target ? current.filter((e) => e.instanceId === target.instanceId) : current;
        if (options.json) print(JSON.stringify(shown));
        else for (const entry of shown) print(listingLine(entry));
        succeeded = shown.every((e) => e.setup?.nextStep.kind === "none");
        return;
      }
      const registered = await request(
        "executor.register",
        registerPayload(options.family ?? "", options),
      );
      const refused = failure(registered);
      if (
        refused ||
        registered.kind !== "accepted" ||
        registered.result.kind !== "executorRegistered"
      )
        throw Error(
          `executor.register ${refused === "refused: notFound" ? "found no runnable program; install it or pass --executable PATH" : (refused ?? "returned an unexpected result")}`,
        );
      const added = registered.result;
      let projectId = null as v.InferOutput<typeof ProjectIdSchema> | null;
      if (options.project !== undefined) {
        const projects = await request("project.list", {});
        if (projects.kind !== "accepted" || projects.result.kind !== "projectList")
          throw Error(`project.list ${failure(projects) ?? "returned an unexpected result"}`);
        const wanted = resolve(options.project);
        const match = projects.result.projects.find(
          (p) => p.id === options.project || p.root?.realPath === wanted,
        );
        if (!match) throw Error(`No registered project ${options.project}`);
        projectId = match.id;
      }
      print(
        `${added.created ? "configured" : "already registered as"} ${added.instanceId}: ${added.executable}, configuration ${added.configurationRoot ?? "the program's default"}`,
      );
      const refreshed = await request("executor.refresh", {
        projectId,
        instanceId: added.instanceId,
      });
      const refreshRefused = failure(refreshed);
      if (
        refreshRefused ||
        refreshed.kind !== "accepted" ||
        refreshed.result.kind !== "executorRefreshed"
      )
        throw Error(`executor.refresh ${refreshRefused ?? "returned an unexpected result"}`);
      const listing = (await list()).find((e) => e.instanceId === added.instanceId);
      const report = readinessReport(refreshed.result, listing);
      if (options.json) print(JSON.stringify(refreshed.result));
      else for (const line of report.lines) print(line);
      succeeded = report.ready;
    },
    stateDirectory,
  );
  return succeeded;
}
