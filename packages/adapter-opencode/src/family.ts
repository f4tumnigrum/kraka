import { join } from "node:path";
import {
  bindExecutorAdapter,
  type ExecutorFamily,
  type FamilyProbe,
  type ProbeScope,
  commonProgramLocations,
  type ExecutorSetup,
} from "@kraka/environment";
import { canonicalJson } from "@kraka/protocol";
import { ServiceOwner, databaseIdentity } from "./service";
import { createOpenCodeAdapter } from "./adapter";
import {
  declaration,
  openCodeMinimumVersion,
  openCodeVerifiedVersion,
  type OpenCodeFacts,
} from "./capabilities";
import {
  OpenCodeLogins,
  checkAuthentication,
  listModels,
  oauthIntegration,
  readLimits,
} from "./instance";
type Shared = { owner: ServiceOwner; logins: OpenCodeLogins };
const owners = new WeakMap<NonNullable<ProbeScope["onClose"]>, Map<string, Shared>>();
const unscoped = new Map<string, Shared>();
type Catalog = FamilyProbe["models"];
export function selectedModel(
  catalog: Catalog,
  model: { id: string; options: Readonly<Record<string, string | number | boolean>> } | null,
) {
  if (!model || (model.id === "default" && !Object.keys(model.options).length))
    return { id: "default", options: {} };
  const listed = catalog?.models.find((m) => m.id === model.id && !m.unavailableReason);
  if (!listed) return null;
  for (const [key, value] of Object.entries(model.options)) {
    const option = listed.options[key];
    if (
      key !== "variant" ||
      option?.kind !== "enum" ||
      typeof value !== "string" ||
      !option.values.includes(value)
    )
      return null;
  }
  return { id: model.id, options: { ...model.options } };
}
const opencodeSetup: ExecutorSetup = {
  label: "OpenCode",
  command: "opencode",
  installLocations: (home) => [
    join(home, ".opencode", "bin", "opencode"),
    ...commonProgramLocations(home, "opencode"),
  ],
  configurationRoot: {
    variable: "OPENCODE_CONFIG_DIR",
    fallback: (home) => join(home, ".config", "opencode"),
    stored: "whenNamed",
  },
  historyRoot: null,
  markers: (root, _named, home) => [
    join(home, ".local", "share", "opencode", "opencode.db"),
    join(root, "opencode.json"),
    join(root, "opencode.jsonc"),
  ],
  history: null,
  install: "curl -fsSL https://opencode.ai/v2/install | bash",
  signIn: { command: "opencode auth login", inProgram: "/connect" },
  loginInteractions: ["browser"],
  update: {
    npm: "npm install -g @opencode/cli@latest",
    bun: "bun install -g --trust @opencode/cli@latest",
    homebrew: "brew upgrade anomalyco/tap/opencode-v2",
    standalone: "opencode upgrade",
  },
  supportedVersion: openCodeMinimumVersion,
  recommendedVersion: openCodeVerifiedVersion,
};
export const opencodeFamily: ExecutorFamily = {
  family: "opencode",
  setup: opencodeSetup,
  traits: {
    sessionPolicy: "declared",
    storedText: "streamed",
    failureText: "nativeReason",
    publishesPermissionChange: false,
  },
  supports: (r) =>
    !!(r.driver.endpoint || r.driver.executable) &&
    !(r.driver.endpoint && (r.driver.executable || r.driver.args?.length)),
  async probe(reg, cwd, environment, scope) {
    const key = new Bun.CryptoHasher("sha256")
      .update(canonicalJson([reg.instanceId, reg.driver, reg.credential, cwd, environment]))
      .digest("hex");
    const register = scope?.onClose;
    const services = (register && owners.get(register)) ?? (register ? new Map() : unscoped);
    if (reg.driver.configurationRoot && !reg.driver.endpoint)
      environment.OPENCODE_CONFIG_DIR = reg.driver.configurationRoot;
    let shared = services.get(key);
    if (!shared) {
      const created: Shared = {
        owner: new ServiceOwner({
          cwd,
          environment,
          endpoint: reg.driver.endpoint,
          executable: reg.driver.executable ?? "opencode",
          args: reg.driver.args ?? [],
        }),
        logins: new OpenCodeLogins(),
      };
      shared = created;
      services.set(key, created);
      if (register) {
        owners.set(register, services);
        register(async () => {
          services.delete(key);
          await created.owner.stop();
        });
      }
    }
    const { owner, logins } = shared;
    const instance = { family: "opencode" as const, instanceId: reg.instanceId };
    const owned = !reg.driver.endpoint;
    async function discover(prior?: FamilyProbe): Promise<FamilyProbe> {
      const now = Date.now();
      const facts: OpenCodeFacts = {
        version: null,
        failure: null,
        owned,
        local: owned,
        persistent: false,
        isolated: owned && !!reg.driver.configurationRoot,
        todo: owned && (environment.OPENCODE_FLAGS ?? "").split(",").includes("todo"),
        oauth: false,
        limits: false,
        authenticated: null,
        models: false,
      };
      let database: string | null = null,
        models: Catalog = null,
        account: string | null = null,
        quota: string | null = null;
      try {
        const lease = await owner.borrow();
        try {
          const service = lease.value,
            info = await service.info();
          facts.version = info.version;
          facts.local = service.local;
          database = databaseIdentity(info, service.child ? environment : null);
          facts.persistent = database !== null;
          if (/^2\./.test(info.version)) {
            const [catalog, auth, oauth, limits] = await Promise.allSettled([
              listModels(service, cwd, now),
              checkAuthentication(service, now),
              oauthIntegration(service),
              readLimits(service, now),
            ]);
            if (catalog.status === "fulfilled" && catalog.value.models.length) {
              models = catalog.value;
              facts.models = true;
            }
            if (auth.status === "fulfilled") {
              facts.authenticated =
                auth.value.status.state === "unknown" ? null : auth.value.status.state === "yes";
              account = auth.value.account;
            }
            facts.oauth = oauth.status === "fulfilled" && oauth.value !== null;
            if (limits.status === "fulfilled" && limits.value) {
              facts.limits = true;
              quota = limits.value.account;
            }
          }
        } finally {
          await lease.release();
        }
      } catch (error) {
        facts.failure = error instanceof Error ? error.message : "probe failed";
      }
      const available = facts.version !== null && /^2\./.test(facts.version);
      const d = declaration(facts, now, reg.permission.ceiling, prior?.declaration.version ?? 1);
      if (prior && !Bun.deepEquals(prior.declaration.matrix, d.matrix)) d.version++;
      const continuation = canonicalJson([reg.driver.endpoint, reg.driver.executable, database]);
      const probe: FamilyProbe = {
        declaration: d,
        canStartWithUnknownAccountAndModel: true,
        binaryVersion: facts.version,
        models,
        compatibilityAdvisory: available ? null : "unsupported",
        versionAdvisory: null,
        retryAt: now + 60000,
        quotaAccount: quota,
        bindingContext: canonicalJson({
          instance: reg.instanceId,
          credential: reg.credential,
          endpoint: reg.driver.endpoint,
          configurationRoot: reg.driver.configurationRoot,
          historyRoot: reg.driver.historyRoot,
          cwd,
          database,
        }),
        ...(account && available
          ? {
              sessionTransition: {
                account,
                continuationKey: continuation,
                handoff: false,
                modelChange: d.matrix.changeModel.kind === "unsupported" ? null : "nextTurn",
              },
            }
          : {}),
        selectModel: (model) => (available ? selectedModel(models, model) : null),
        driver: (epoch) =>
          bindExecutorAdapter(
            instance,
            createOpenCodeAdapter({
              owner,
              cwd,
              instance,
              declaration: d,
              previousEpoch: epoch,
              permission: reg.permission,
              logins,
              account,
            }),
            (handle) => ({
              processId: () => handle.lease.value.child?.pid ?? null,
              requestOpen: (id) => handle.requestOpen(id),
              service: () =>
                handle.lease.value.child === null &&
                d.requests.approval.afterSessionLoss === "liveOnly"
                  ? handle.identity
                  : null,
            }),
          ),
        refresh: () => discover(probe),
      };
      return probe;
    }
    return discover();
  },
};
