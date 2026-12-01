import { readProject, readThread, type LocalActor } from "@kraka/environment";
import { EnvironmentSessionIdSchema, type CommandReceipt } from "@kraka/protocol";
import * as v from "valibot";
import type { Request, SourceContext, WriterServices } from "../signed-requests/context";
import { dispatchShared, traitsOf } from "../signed-requests/registry";
import { writerProbe } from "../work/writer-probe";
import type { IdentityPort } from "./identity";

/**
 * What a device asks over an identity port's control session, as a source of the registry. The
 * port keeps that session itself: plain JSON frames, protocol minor 0, and no feature beyond the
 * transport's own two. It is the third source, beside a device's thread connection and the local
 * owner's command socket.
 *
 * A method on the port's list goes to its handler in the registry. Every other request goes to
 * the access store, which is what the port did before a writer stood behind it. The three login
 * methods never arrive here: the port hands them to `login`, with the session they last for.
 */
export function identityRequests(input: {
  services: WriterServices;
  /** The methods this port hands to the registry. The identity ports differ in them. */
  methods: readonly Request["method"][];
  /** The access store's own commands. */
  access: IdentityPort["request"];
}): IdentityPort["request"] {
  const { services } = input;
  const { store, host } = services;
  const handed = new Set<string>(input.methods);
  // The points a fixture holds on a device's thread connection are not on this session's path.
  const quiet = writerProbe();
  // No signal reaches a request from its session, so a flow that outlives it is never cut short.
  // None of the methods handed on starts one.
  const unending = new AbortController().signal;
  return (device, request) => {
    if (!services.accepting() && traitsOf(request).whileNotAccepting === "refused")
      return { kind: "rejected", commandId: request.commandId, failure: { kind: "invalidState" } };
    if (!handed.has(request.method)) return input.access(device, request);
    /**
     * The access store is asked about a target as it stands. It is not made to learn of a
     * project first, so a question about a project it has no row for throws, and the port
     * closes the socket. A thread the store holds is the exception: the access store takes it
     * in before the question, and a thread it places in another project is an error.
     */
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
      // A handler's own check gives a project its row before it asks. This source does not.
      scopedTo: () => allows,
      owner: device.principal.ownerId,
      loginSession: {
        id: v.parse(EnvironmentSessionIdSchema, crypto.randomUUID()),
        owner: device.principal.ownerId,
        signal: unending,
        active: () => true,
      },
      // The session negotiated the transport's two features and none a handler asks about.
      has: () => false,
      // The port looks at the session itself before it sends what this returns.
      active: () => true,
      wake() {},
      // The port closes the socket on a request that throws.
      failed: () => answered.reject(Error("The request ended in a program error")),
      // Every receipt goes out as it is. Nothing is asked again before it is sent.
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
