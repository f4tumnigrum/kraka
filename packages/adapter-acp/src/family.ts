import { bindExecutorAdapter, type ExecutorFamily, type FamilyProbe } from "@kraka/environment";
import { canonicalJson, type CapabilitySupport } from "@kraka/protocol";
import { acpHistorySupport } from "./history";
import { AcpDuplex } from "./rpc";
import { createAcpTransport } from "./transport";
import { createAcpAdapter, initializeAcp } from "./adapter";
import { acpCapabilities } from "./capabilities";
export const acpFamily: ExecutorFamily = {
  family: "acp",
  supports: (r) =>
    !!r.driver.executable &&
    r.driver.endpoint === null &&
    r.driver.configurationRoot === null &&
    r.driver.historyRoot === null,
  async probe(reg, cwd, environment) {
    const command = reg.driver.executable;
    if (!command) throw Error("Missing ACP executable");
    const launch = { command, args: reg.driver.args ?? [], workingDirectory: cwd, environment };
    const instance = { family: "acp" as const, instanceId: reg.instanceId };
    async function discover(previous?: FamilyProbe): Promise<FamilyProbe> {
      const transport = createAcpTransport();
      const opened = await transport.open(launch);
      let history: CapabilitySupport | null = null;
      let available = false,
        resumable = false,
        version: string | null = null;
      if (opened.kind === "ok") {
        const rpc = new AcpDuplex(transport, opened.value);
        try {
          const peer = await initializeAcp(rpc);
          available = true;
          resumable =
            peer.agentCapabilities.loadSession ||
            !!peer.agentCapabilities.sessionCapabilities?.resume;
          version = peer.agentInfo?.version ?? null;
          history = acpHistorySupport(peer.agentCapabilities);
        } catch {
          /* An incompatible peer cannot accept a session. */
        } finally {
          await rpc.close();
        }
      }
      const declaration = acpCapabilities(
        Date.now(),
        available,
        previous?.declaration.version ?? 1,
      );
      if (resumable) declaration.matrix.resumeSessionAfterProcessExit = { kind: "native" };
      if (history) declaration.matrix.readHistory = history;
      if (previous && !Bun.deepEquals(previous.declaration.matrix, declaration.matrix))
        declaration.version++;
      const probe: FamilyProbe = {
        canStartWithUnknownAccountAndModel: true,
        declaration,
        binaryVersion: version,
        models: null,
        compatibilityAdvisory: available ? null : "unsupported",
        versionAdvisory: null,
        retryAt: Date.now() + 60000,
        // The identity a saved session resumes under: who runs it and where its history lives.
        // The configuration version is left out, so saving the instance again (a new name,
        // model or permission ceiling) leaves its threads resumable.
        bindingContext: canonicalJson({
          instance: reg.instanceId,
          credential: reg.credential,
          endpoint: reg.driver.endpoint,
          configurationRoot: reg.driver.configurationRoot,
          historyRoot: reg.driver.historyRoot,
          cwd,
        }),
        selectModel: (model) =>
          available && (!model || (model.id === "default" && !Object.keys(model.options).length))
            ? { id: "default", options: {} }
            : null,
        driver: (previousEpoch) =>
          bindExecutorAdapter(
            instance,
            createAcpAdapter(transport, { launch, instance, previousEpoch, declaration }),
            (h) => ({
              processId: () => h.rpc.transport.processId?.(h.rpc.connection) ?? null,
              requestOpen: h.available,
              pendingRoot: h.pendingRoot,
            }),
          ),
        refresh: () => discover(probe),
      };
      return probe;
    }
    return discover();
  },
};
