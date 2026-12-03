import {
  bindExecutorAdapter,
  type ExecutorFamily,
  type ExecutorRegistration,
  type ExecutorSetup,
  type FamilyProbe,
} from "@kraka/environment";
import { canonicalJson } from "@kraka/protocol";
import { acpAttachmentCarrier } from "./attachments";
import { acpAccount } from "./history";
import {
  AcpVersionError,
  acpDeclaration,
  modelOption,
  signInStep,
  type AcpNegotiation,
} from "./negotiation";
import type { AcpConfigOption } from "./native";
import { AcpDuplex } from "./rpc";
import { createAcpTransport } from "./transport";
import { createAcpAdapter, initializeAcp } from "./adapter";
import { acpProfileFor, type AcpAgentProfile } from "./profiles";
import type { AcpLaunchSpec } from "./acp";
import type { AcpFamilyName } from "./session";

type Registration = Omit<ExecutorRegistration, "version">;
export type AcpFamilyConfig<F extends AcpFamilyName> = {
  family: F;
  setup?: ExecutorSetup;
  supports(registration: Registration): boolean;
  launch(registration: Registration): { args: readonly string[]; profile: AcpAgentProfile | null };
  probeTimeout?: number;
};

type Catalog = NonNullable<FamilyProbe["models"]>;
export function acpCatalog(options: readonly AcpConfigOption[], checkedAt: number): Catalog {
  const model = options.find((o) => o.kind === "select" && o.category === "model");
  const extra = Object.fromEntries(
    options.flatMap((o) =>
      o === model || o.category === "mode"
        ? []
        : [
            [
              o.id,
              o.kind === "boolean"
                ? { kind: "boolean" as const }
                : { kind: "enum" as const, values: o.values.map((x) => x.value) },
            ],
          ],
    ),
  );
  const fallback = {
    id: "default",
    displayName: "Selected by the agent",
    slug: "default",
    isDefault: model?.kind !== "select",
    options: extra,
  };
  if (model?.kind !== "select") return { checkedAt, models: [fallback] };
  return {
    checkedAt,
    models: [
      fallback,
      ...model.values.map((x) => ({
        id: x.value,
        displayName: x.name || x.value,
        slug: x.value,
        isDefault: x.value === model.current,
        options: extra,
      })),
    ],
  };
}

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Error(`The agent did not answer within ${ms / 1000} s.`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function createAcpFamily<F extends AcpFamilyName>(
  config: AcpFamilyConfig<F>,
): ExecutorFamily {
  const learned = new Map<string, Catalog>();
  return {
    family: config.family,
    ...(config.setup ? { setup: config.setup } : {}),
    traits: {
      sessionPolicy: "declared",
      storedText: "streamed",
      failureText: "message",
      publishesPermissionChange: false,
    },
    supports: config.supports,
    async probe(reg, cwd, environment) {
      const command = reg.driver.executable;
      if (!command) throw Error("Missing ACP executable");
      const { args, profile } = config.launch(reg);
      const launch: AcpLaunchSpec = { command, args, workingDirectory: cwd, environment };
      const instance = { family: config.family, instanceId: reg.instanceId };
      async function discover(previous?: FamilyProbe): Promise<FamilyProbe> {
        const transport = createAcpTransport();
        const opened = await transport.open(launch);
        let negotiation: AcpNegotiation | null = null;
        let failure: string | null = opened.kind === "rejected" ? opened.message : null;
        let authenticated: "no" | "unknown" = "unknown";
        if (opened.kind === "ok") {
          const rpc = new AcpDuplex(transport, opened.value);
          try {
            negotiation = await within(initializeAcp(rpc), config.probeTimeout ?? 15000);
            if (negotiation.list) {
              const call = rpc.request("session/list", { cwd });
              await call.written;
              const listed = await within(call.reply, config.probeTimeout ?? 15000).catch(
                () => null,
              );
              if (listed && "code" in listed && listed.code === -32000) authenticated = "no";
            }
          } catch (e) {
            failure =
              e instanceof AcpVersionError
                ? e.message
                : `The registered command did not complete an ACP v1 initialize: ${e instanceof Error ? e.message : "unknown failure"}`;
          } finally {
            await rpc.close();
          }
        }
        const checkedAt = Date.now();
        const catalog = learned.get(reg.instanceId) ?? null;
        const declaration = acpDeclaration(
          negotiation,
          checkedAt,
          previous?.declaration.version ?? 1,
          {
            family: config.family,
            profile,
            models: catalog,
            failure,
            authenticated,
          },
        );
        if (previous && !Bun.deepEquals(previous.declaration.matrix, declaration.matrix))
          declaration.version++;
        const step = signInStep(launch, negotiation, profile);
        const models = negotiation ? (catalog ?? acpCatalog([], checkedAt)) : null;
        const probe: FamilyProbe = {
          canStartWithUnknownAccountAndModel: true,
          declaration,
          binaryVersion: negotiation?.agent?.version ?? null,
          models,
          ...(authenticated === "no"
            ? {
                authenticationReason: step
                  ? `Sign in by running: ${step}`
                  : "The agent answered Authentication required.",
              }
            : {}),
          compatibilityAdvisory: negotiation ? null : "unsupported",
          versionAdvisory: null,
          retryAt: Date.now() + 60000,
          bindingContext: canonicalJson({
            instance: reg.instanceId,
            credential: reg.credential,
            endpoint: reg.driver.endpoint,
            configurationRoot: reg.driver.configurationRoot,
            historyRoot: reg.driver.historyRoot,
            cwd,
          }),
          ...(negotiation
            ? {
                sessionTransition: {
                  account: acpAccount(launch, negotiation.agent?.name ?? null),
                  continuationKey: canonicalJson([launch.command, launch.args]),
                  handoff: true,
                  modelChange: modelOption(catalog) ? ("nextTurn" as const) : null,
                },
              }
            : {}),
          selectModel: (model) => {
            if (!negotiation) return null;
            if (!model) return { id: "default", options: {} };
            const known = models?.models.find((m) => m.id === model.id);
            if (!known) return null;
            for (const [key, value] of Object.entries(model.options)) {
              const option = known.options[key];
              if (
                !option ||
                (option.kind === "enum"
                  ? typeof value !== "string" || !option.values.includes(value)
                  : typeof value !== option.kind)
              )
                return null;
            }
            return { id: model.id, options: { ...model.options } };
          },
          driver: (previousEpoch) =>
            bindExecutorAdapter(
              instance,
              createAcpAdapter<F>(
                transport,
                {
                  launch,
                  instance,
                  previousEpoch,
                  declaration,
                  profile,
                  onOptions: (options) =>
                    learned.set(reg.instanceId, acpCatalog(options, Date.now())),
                },
                config.family,
              ),
              (h) => ({
                processId: () => h.rpc.transport.processId?.(h.rpc.connection) ?? null,
                requestOpen: h.available,
                pendingRoot: h.pendingRoot,
                attachmentCarrier: (attachment) => acpAttachmentCarrier(attachment, h.negotiation),
              }),
            ),
          refresh: () => discover(probe),
        };
        return probe;
      }
      return discover();
    },
  };
}

export const acpFamily: ExecutorFamily = createAcpFamily({
  family: "acp",
  supports: (r) =>
    !!r.driver.executable &&
    r.driver.endpoint === null &&
    r.driver.configurationRoot === null &&
    r.driver.historyRoot === null,
  launch(reg) {
    const given = reg.driver.args ?? [];
    const match = reg.driver.executable ? acpProfileFor(reg.driver.executable, given) : null;
    return {
      args: given.length ? given : (match?.launch.args ?? []),
      profile: match?.profile ?? null,
    };
  },
});
