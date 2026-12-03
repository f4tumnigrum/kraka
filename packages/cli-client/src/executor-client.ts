import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import * as v from "valibot";
import {
  ExecutorInstanceIdSchema,
  ProjectIdSchema,
  RegistrationInputSchema,
  type CommandReceipt,
  type EnvironmentId,
  type ExecutorListing,
} from "@kraka/protocol";
import { connectGitClient } from "./git-client";
import { clientDeviceFile } from "./identity";
import { bootstrapLocalOwner } from "./owner-bootstrap";
import { openDeviceCredentials } from "./pairing";

type Environment = Readonly<Record<string, string | undefined>>;
type Family = "claude-code" | "codex";
const families: Readonly<
  Record<
    Family,
    {
      label: string;
      command: string;
      installed: (home: string) => string[];
      rootVariable: string;
      defaultRoot: string;
      signIn: string;
    }
  >
> = {
  "claude-code": {
    label: "Claude Code",
    command: "claude",
    installed: (home) => [
      join(home, ".local", "bin", "claude"),
      join(home, ".claude", "local", "claude"),
    ],
    rootVariable: "CLAUDE_CONFIG_DIR",
    defaultRoot: "~/.claude",
    signIn: "run `claude` in a terminal and sign in with /login",
  },
  codex: {
    label: "Codex",
    command: "codex",
    installed: () => [],
    rootVariable: "CODEX_HOME",
    defaultRoot: "~/.codex",
    signIn: "run `codex login` in a terminal",
  },
};
export const EXECUTOR_FAMILIES = Object.keys(families) as readonly Family[];

export type ExecutorAddOptions = {
  name?: string | undefined;
  executable?: string | undefined;
  configRoot?: string | undefined;
  project?: string | undefined;
  ceiling?: string | undefined;
};

function runnable(path: string) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function locateExecutable(
  family: Family,
  given: string | undefined,
  environment: Environment,
  home = homedir(),
) {
  const spec = families[family];
  if (given !== undefined) {
    const path = resolve(given);
    if (!runnable(path)) throw Error(`No runnable ${spec.label} program at ${path}`);
    return path;
  }
  const found =
    Bun.which(spec.command, { PATH: environment.PATH ?? "" }) ??
    spec.installed(home).find(runnable);
  if (!found)
    throw Error(
      `${spec.command} was not found on PATH${spec.installed(home).length ? ` or in ${spec.installed(home).join(", ")}` : ""}. Install ${spec.label} or pass --executable PATH.`,
    );
  return found;
}

export function executorRegistration(
  familyName: string,
  options: ExecutorAddOptions,
  taken: readonly string[],
  environment: Environment,
  home = homedir(),
) {
  if (!(familyName in families))
    throw Error(
      `Unknown executor family ${familyName}, expected ${EXECUTOR_FAMILIES.join(" or ")}`,
    );
  const family = familyName as Family;
  const spec = families[family];
  const ceiling = options.ceiling ?? "edits";
  if (ceiling !== "ask" && ceiling !== "edits" && ceiling !== "open")
    throw Error("Expected --ceiling ask, edits or open");
  const executable = locateExecutable(family, options.executable, environment, home);
  const named = options.configRoot ?? environment[spec.rootVariable];
  const configurationRoot = named === undefined || named === "" ? null : resolve(named);
  let instanceId = family as string;
  for (let n = 2; taken.includes(instanceId); n++) instanceId = `${family}-${n}`;
  return v.parse(RegistrationInputSchema, {
    family,
    instanceId: v.parse(ExecutorInstanceIdSchema, instanceId),
    displayName: options.name ?? spec.label,
    enabled: true,
    driver: {
      executable,
      endpoint: null,
      configurationRoot,
      historyRoot: null,
      variables: {},
    },
    credential: null,
    model: null,
    permission: { ceiling, selected: "ask" },
  });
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

export function readinessReport(
  family: string,
  result: Extract<
    Extract<CommandReceipt, { kind: "accepted" }>["result"],
    { kind: "executorRefreshed" }
  >,
) {
  const spec = family in families ? families[family as Family] : null;
  const r = result.readiness;
  const lines = [
    `instance ${result.instanceId} (version ${result.configurationVersion})`,
    `program: ${result.binaryVersion ?? "version unknown"}`,
    `models: ${result.models?.models.map((m) => m.id + (m.isDefault ? " (default)" : "")).join(", ") || "none found"}`,
    `signed in: ${r.authenticated.state}`,
  ];
  let ready = true;
  if (r.installed.state === "no") {
    ready = false;
    lines.push(
      `not ready: the program could not be started${spec ? `; install ${spec.label}` : ""}`,
    );
  } else if (r.authenticated.state === "no") {
    ready = false;
    lines.push(
      `not ready: not signed in${result.authenticationReason ? ` (${result.authenticationReason})` : ""}${spec ? `; ${spec.signIn}, then run kraka executor list` : ""}`,
    );
  } else if (r.authenticated.state === "unknown" && r.operation.state === "yes") {
    lines.push(
      `sign-in not reported${result.authenticationReason ? ` (${result.authenticationReason})` : ""}; conversations can start and will fail if the program is not signed in`,
    );
  } else if (r.authenticated.state === "unknown") {
    ready = false;
    lines.push(
      `not ready: sign-in could not be confirmed${result.authenticationReason ? ` (${result.authenticationReason})` : ""}${spec ? `; check that ${spec.command} starts in a terminal and is signed in (${spec.signIn}), then run kraka executor list` : ""}`,
    );
  } else if (r.model.state === "no" || r.operation.state === "no") {
    ready = false;
    lines.push(
      `not ready: ${r.model.state === "no" ? "no usable model" : "the program did not answer a probe"}${result.compatibilityAdvisory ? ` (${result.compatibilityAdvisory} version)` : ""}`,
    );
  }
  if (result.versionAdvisory) lines.push(`advice: ${result.versionAdvisory}`);
  if (ready) lines.push("ready");
  return { ready, lines };
}

function listingLine(entry: ExecutorListing) {
  const r = entry.readiness;
  return [
    entry.instanceId,
    entry.family,
    JSON.stringify(entry.displayName),
    entry.enabled ? "enabled" : "disabled",
    `installed=${r?.installed.state ?? "unprobed"}`,
    `signedIn=${r?.authenticated.state ?? "unprobed"}`,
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
  action: "list" | "add",
  environment: EnvironmentId,
  endpoint: string,
  options: ExecutorAddOptions & { family?: string | undefined; json?: boolean | undefined },
  print: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  processEnvironment: Environment = process.env,
  stateDirectory?: string,
) {
  let succeeded = true;
  await executorRequests(
    environment,
    endpoint,
    async (request) => {
      const listed = await request("executor.list", {});
      const refusedList = failure(listed);
      if (refusedList || listed.kind !== "accepted" || listed.result.kind !== "executorList")
        throw Error(`executor.list ${refusedList ?? "returned an unexpected result"}`);
      const executors = listed.result.executors;
      if (action === "list") {
        if (options.json) print(JSON.stringify(executors));
        else if (!executors.length) print("no executor instances; add one with kraka executor add");
        else for (const entry of executors) print(listingLine(entry));
        return;
      }
      const registration = executorRegistration(
        options.family ?? "",
        options,
        executors.map((entry) => entry.instanceId),
        processEnvironment,
      );
      const configured = await request("executor.configure", {
        expectedVersion: null,
        registration,
      });
      const refused = failure(configured);
      if (refused) throw Error(`executor.configure ${refused}`);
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
        `configured ${registration.instanceId}: ${registration.driver.executable}, configuration ${registration.driver.configurationRoot ?? `${families[registration.family as Family].defaultRoot} (the program's default)`}`,
      );
      const refreshed = await request("executor.refresh", {
        projectId,
        instanceId: registration.instanceId,
      });
      const refreshRefused = failure(refreshed);
      if (
        refreshRefused ||
        refreshed.kind !== "accepted" ||
        refreshed.result.kind !== "executorRefreshed"
      )
        throw Error(`executor.refresh ${refreshRefused ?? "returned an unexpected result"}`);
      const report = readinessReport(registration.family, refreshed.result);
      if (options.json) print(JSON.stringify(refreshed.result));
      else for (const line of report.lines) print(line);
      succeeded = report.ready;
    },
    stateDirectory,
  );
  return succeeded;
}
