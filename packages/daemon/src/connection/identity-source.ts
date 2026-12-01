import { readProject, readThread, type LocalActor } from "@kraka/environment";
import type { CommandReceipt } from "@kraka/protocol";
import type { Request, SourceContext, WriterServices } from "../signed-requests/context";
import { dispatchShared, traitsOf } from "../signed-requests/registry";
import { writerProbe } from "../work/writer-probe";
import type { IdentityPort } from "./identity";

export function identityRequests(input: {
  services: WriterServices;
  methods: readonly Request["method"][];
  access: IdentityPort["request"];
}): IdentityPort["request"] {
  const { services } = input;
  const { store, host } = services;
  const handed = new Set<string>(input.methods);
  const quiet = writerProbe();
  return (device, request) => {
    if (!services.accepting() && traitsOf(request).whileNotAccepting === "refused")
      return { kind: "rejected", commandId: request.commandId, failure: { kind: "invalidState" } };
    if (!handed.has(request.method)) return input.access(device, request);
    const allows: LocalActor["allows"] = (permission, target) => {
      if (target.kind === "thread") {
        const thread = readThread(store.db, target.threadId);
        if (thread) {
          const project = readProject(store.db, thread.projectId);
          if (project?.environmentId !== host.identity.id)
            throw Error("Thread project belongs to another environment");
          if (!host.store.ensureThread(thread.id, project.id))
            throw Error("Conflicting project for registered thread");
        }
      }
      return Boolean(host.store.ceiling(device.principal.id, target, permission));
    };
    const principal: LocalActor = {
      id: device.principal.id,
      environmentId: host.identity.id,
      allows,
    };
    const answered = Promise.withResolvers<CommandReceipt>();
    const answer = (receipt: CommandReceipt) => answered.resolve(receipt);
    const context: SourceContext = {
      ...services,
      probe: quiet,
      principal,
      allows: (threadId, permission) => allows(permission, { kind: "thread", threadId }),
      scopedTo: () => allows,
      owner: device.principal.ownerId,
      has: () => false,
      active: () => true,
      wake() {},
      failed: () => answered.reject(Error("The request ended in a program error")),
      answer,
      answerLarge: answer,
      disclose: answer,
      settle: answer,
      watch: { update() {} },
      projectRegistered: (id) => host.store.provisionProject(id),
    };
    const returned = dispatchShared(request, context);
    if (returned === null) throw Error("No handler for a method of the identity port");
    return returned ?? answered.promise;
  };
}
