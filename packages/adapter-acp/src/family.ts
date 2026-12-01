import { bindExecutorAdapter, type ExecutorFamily, type FamilyProbe } from "@kraka/environment";
import { canonicalJson } from "@kraka/protocol";
import { acpAttachmentCarrier } from "./attachments";
import { acpAccount } from "./history";
import { acpDeclaration, negotiate, type AcpNegotiation } from "./negotiation";
import { AcpDuplex } from "./rpc";
import { createAcpTransport } from "./transport";
import { createAcpAdapter, initializeAcp } from "./adapter";
export const acpFamily: ExecutorFamily = {
  family: "acp",
  traits: {
    sessionPolicy: "declared",
    storedText: "streamed",
    failureText: "message",
    publishesPermissionChange: false,
  },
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
      let negotiation: AcpNegotiation | null = null;
      if (opened.kind === "ok") {
        const rpc = new AcpDuplex(transport, opened.value);
        try {
          negotiation = negotiate(await initializeAcp(rpc));
        } catch {
          /* An incompatible peer cannot accept a session. */
        } finally {
          await rpc.close();
        }
      }
      const checkedAt = Date.now();
      const declaration = acpDeclaration(
        negotiation,
        checkedAt,
        previous?.declaration.version ?? 1,
      );
      if (previous && !Bun.deepEquals(previous.declaration.matrix, declaration.matrix))
        declaration.version++;
      const probe: FamilyProbe = {
        canStartWithUnknownAccountAndModel: true,
        declaration,
        binaryVersion: negotiation?.agent?.version ?? null,
        // The peer selects its own model. The catalog names that one choice and nothing else.
        models: negotiation
          ? {
              checkedAt,
              models: [
                {
                  id: "default",
                  displayName: "Selected by the ACP peer",
                  slug: "default",
                  isDefault: true,
                  options: {},
                },
              ],
            }
          : null,
        compatibilityAdvisory: negotiation ? null : "unsupported",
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
        ...(negotiation
          ? {
              sessionTransition: {
                account: acpAccount(launch, negotiation.agent?.name ?? null),
                continuationKey: canonicalJson([launch.command, launch.args]),
                // Visible history is written with the new session's first prompt.
                handoff: true,
                modelChange: null,
              },
            }
          : {}),
        selectModel: (model) =>
          negotiation && (!model || (model.id === "default" && !Object.keys(model.options).length))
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
