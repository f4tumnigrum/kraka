import {
  DEVICE_ADMIN_MINOR,
  DEVICE_FORGET_MINOR,
  LINKED_ORIGINS_MINOR,
  MACHINE_LABEL_MINOR,
} from "@kraka/protocol";
import { plain, type Handler, type Offer } from "../signed-requests/context";
import {
  administer,
  forProtocolMinor,
  isAdministration,
  notOwner,
  type AdministrationMethod,
} from "./device-admin";

export const deviceAdministration: Handler<AdministrationMethod> = (m, c) => {
  if (m.kind !== "signedRequest" || !isAdministration(m)) return null;
  if (
    c.session.protocolVersion.minor < DEVICE_ADMIN_MINOR ||
    (m.method === "device.forget" && c.session.protocolVersion.minor < DEVICE_FORGET_MINOR)
  )
    return { kind: "rejected", commandId: m.commandId, failure: { kind: "unsupported" } };
  const signer = c.session.signer;
  const actor =
    signer.kind === "device" ? c.host.store.keyFor(signer.deviceId, signer.keyId) : null;
  if (!actor)
    return { kind: "rejected", commandId: m.commandId, failure: { kind: "invalidState" } };
  if (
    m.method !== "device.renewKey" &&
    m.method !== "device.forget" &&
    !c.host.store.isOwner(actor.principal.deviceId)
  )
    return notOwner(c.host.store, m.commandId);
  const receipt = administer(c.host, actor, m);
  const minor = c.session.protocolVersion.minor;
  if (!(receipt instanceof Promise)) {
    c.answerLarge(forProtocolMinor(receipt, minor));
    c.wake();
    return;
  }
  receipt.then(
    (settled) => {
      if (!c.active()) return;
      c.answerLarge(forProtocolMinor(settled, minor));
      c.wake();
    },
    () => c.failed(m.commandId),
  );
};

export const administrationTraits = { ...plain, executorChannel: "refused" } as const;
export const deviceAdminOffer = { minor: DEVICE_ADMIN_MINOR } as const satisfies Offer;
export const deviceForgetOffer = { minor: DEVICE_FORGET_MINOR } as const satisfies Offer;
export const machineLabelOffer = { minor: MACHINE_LABEL_MINOR } as const satisfies Offer;
export const linkedOriginsOffer = { minor: LINKED_ORIGINS_MINOR } as const satisfies Offer;
