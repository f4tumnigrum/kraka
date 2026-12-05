import { createInterface } from "node:readline";
import {
  pairingLink,
  type CommandReceipt,
  type DeviceSummary,
  type EnvironmentId,
  type PendingApplication,
} from "@kraka/protocol";
import { connectGitClient } from "./git-client";
import { withOwnerClient } from "./owner-session";

type Request = Awaited<ReturnType<typeof connectGitClient>>["request"];
export type DeviceAction = "list" | "rename" | "revoke" | "invite" | "pending" | "approve";

function refusal(method: string, receipt: CommandReceipt) {
  if (receipt.kind === "rejected")
    return receipt.failure.kind === "missingPermission"
      ? `${method} refused: only an owner device of this environment manages devices`
      : receipt.failure.kind === "unsupported"
        ? `${method} refused: the running environment predates device management; restart it`
        : `${method} refused: ${receipt.failure.kind}`;
  return `${method} failed in the environment`;
}

function ownerRequests(
  environment: EnvironmentId,
  endpoint: string,
  stateDirectory: string,
  work: (request: Request) => Promise<void>,
) {
  return withOwnerClient(
    {
      environment,
      endpoint,
      stateDirectory,
      unregistered:
        "This command line is not an owner device of the environment; run it as the user who owns the state directory",
    },
    work,
  );
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
export function deviceLine(device: DeviceSummary) {
  return [
    device.deviceId,
    JSON.stringify(device.label),
    device.role,
    `${device.platform}/${device.browser}`,
    device.keyState.kind === "revoked"
      ? "revoked"
      : `${device.online ? "online" : "offline"}, key until ${day(device.keyState.expiresAt)}`,
    device.lastSeenAt === null ? "never seen" : `seen ${day(device.lastSeenAt)}`,
    ...(device.current ? ["(this command line)"] : []),
    ...(device.addressRetired ? ["(paired through a retired address; pair again)"] : []),
    ...(device.pageOrigin ? [`(from the page at ${device.pageOrigin})`] : []),
  ].join("  ");
}

export function applicantLine(application: PendingApplication) {
  return `applicant ${application.requestId}  ${JSON.stringify(application.label)}  ${application.platform}/${application.browser}  code ${application.confirmationCode}  rights ${application.permissions.join(",")}${application.pageOrigin ? `  from the page at ${application.pageOrigin}` : ""}`;
}

async function pendingApplications(request: Request) {
  const pending = await request("device.pairing.listPending", {});
  if (pending.kind !== "accepted" || pending.result.kind !== "pendingListed")
    throw Error(refusal("device.pairing.listPending", pending));
  return pending.result.applications;
}

async function approveCode(request: Request, code: string, print: (line: string) => void) {
  if (!/^\d{6}$/.test(code))
    throw Error("Expected device approve CODE with the six digits the applicant's screen shows");
  const waiting = (await pendingApplications(request)).filter((a) => a.state === "waiting");
  const chosen = waiting.filter((a) => a.confirmationCode === code);
  if (chosen.length === 0)
    throw Error(
      waiting.length
        ? `No waiting application shows code ${code}; compare the code on the applicant's screen with kraka device pending`
        : "No application is waiting; open the pairing link on the new device first",
    );
  const [application] = chosen;
  if (chosen.length > 1 || !application)
    throw Error(
      `${chosen.length} waiting applications show code ${code}; reject the ones you do not know in the interface or cancel their invites, then approve again`,
    );
  const receipt = await request("device.pairing.approve", {
    requestId: application.requestId,
    confirmationCode: code,
    permissions: application.permissions,
  });
  if (receipt.kind !== "accepted") throw Error(refusal("device.pairing.approve", receipt));
  print(
    `approved ${JSON.stringify(application.label)}${application.pageOrigin ? ` from the page at ${application.pageOrigin}` : ""}; the device finishes pairing on its own`,
  );
}

async function invite(
  request: Request,
  json: boolean,
  print: (line: string) => void,
  input: NodeJS.ReadableStream,
) {
  const invited = await request("device.invite", {});
  if (invited.kind !== "accepted" || invited.result.kind !== "deviceInvited")
    throw Error(refusal("device.invite", invited));
  const invitation = invited.result.invitation;
  if (json) {
    print(
      JSON.stringify({
        ...invitation,
        links: invitation.origins.map((o) => ({ ...o, url: pairingLink(o.origin, invitation) })),
      }),
    );
    return;
  }
  for (const origin of invitation.origins)
    print(`pairing link (${origin.via}): ${pairingLink(origin.origin, invitation)}`);
  print(`the invite admits one device until ${new Date(invitation.expiresAt).toISOString()}`);
  print(
    "compare the code each applicant shows with the code below, then type approve REQUEST_ID CODE, or reject REQUEST_ID",
  );
  const shown = new Set<string>();
  const lines = createInterface({ input, terminal: false });
  let finished = false;
  let acting = Promise.resolve();
  lines.on("line", (line) => {
    acting = acting.then(async () => {
      const [action, id, code, ...rest] = line.trim().split(/\s+/);
      const pending = await request("device.pairing.listPending", {});
      const applications =
        pending.kind === "accepted" && pending.result.kind === "pendingListed"
          ? pending.result.applications
          : [];
      const chosen = applications.find(
        (a) => a.requestId === id && a.inviteId === invitation.inviteId,
      );
      if (!chosen || rest.length || (action === "approve" ? !code : action !== "reject" || code)) {
        print("expected approve REQUEST_ID CODE or reject REQUEST_ID for a listed applicant");
        return;
      }
      const receipt =
        action === "approve"
          ? await request("device.pairing.approve", {
              requestId: chosen.requestId,
              confirmationCode: code,
              permissions: chosen.permissions,
            })
          : await request("device.pairing.reject", { requestId: chosen.requestId });
      print(
        receipt.kind === "accepted"
          ? `${action === "approve" ? "approved" : "rejected"} ${chosen.requestId}`
          : refusal(`device.pairing.${action}`, receipt),
      );
    });
  });
  try {
    while (!finished && Date.now() < invitation.expiresAt) {
      await acting;
      const pending = await request("device.pairing.listPending", {});
      if (pending.kind !== "accepted" || pending.result.kind !== "pendingListed")
        throw Error(refusal("device.pairing.listPending", pending));
      if (!pending.result.invites.some((i) => i.inviteId === invitation.inviteId)) {
        finished = true;
        print("the invite is used, cancelled or expired");
        break;
      }
      for (const application of pending.result.applications)
        if (application.inviteId === invitation.inviteId && !shown.has(application.requestId)) {
          shown.add(application.requestId);
          print(applicantLine(application));
        }
      await Bun.sleep(1000);
    }
  } finally {
    lines.close();
  }
}

export async function deviceCommand(
  action: DeviceAction,
  environment: EnvironmentId,
  endpoint: string,
  stateDirectory: string,
  options: {
    device?: string | undefined;
    label?: string | undefined;
    json?: boolean | undefined;
    code?: string | undefined;
  },
  print: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  input: NodeJS.ReadableStream = process.stdin,
) {
  await ownerRequests(environment, endpoint, stateDirectory, async (request) => {
    if (action === "invite") return invite(request, options.json === true, print, input);
    if (action === "pending") {
      const applications = await pendingApplications(request);
      if (options.json) print(JSON.stringify(applications));
      else if (!applications.length) print("no application is waiting");
      else
        for (const application of applications)
          print(`${applicantLine(application)}  ${application.state}`);
      return;
    }
    if (action === "approve") return approveCode(request, options.code ?? "", print);
    if (action === "list") {
      const listed = await request("device.list", {});
      if (listed.kind !== "accepted" || listed.result.kind !== "devicesListed")
        throw Error(refusal("device.list", listed));
      if (options.json) print(JSON.stringify(listed.result.devices));
      else for (const device of listed.result.devices) print(deviceLine(device));
      return;
    }
    if (!options.device) throw Error(`Expected device ${action} DEVICE_ID`);
    const receipt =
      action === "rename"
        ? await request("device.rename", { deviceId: options.device, label: options.label ?? "" })
        : await request("device.revoke", { deviceId: options.device });
    if (receipt.kind !== "accepted") throw Error(refusal(`device.${action}`, receipt));
    print(
      options.json
        ? JSON.stringify(receipt.result)
        : `${action === "rename" ? "renamed" : "revoked"} ${options.device}`,
    );
  });
}
