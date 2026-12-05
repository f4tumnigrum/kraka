import type { EnvironmentId } from "@kraka/protocol";
import { connectGitClient, SessionRefused } from "./git-client";
import { clientDeviceFile } from "./identity";
import { bootstrapLocalOwner } from "./owner-bootstrap";
import { forgetDeviceIdentity, openDeviceCredentials, type LocalDevice } from "./pairing";

type Client = Awaited<ReturnType<typeof connectGitClient>>;

async function registered(
  device: LocalDevice,
  environment: EnvironmentId,
  stateDirectory: string | undefined,
) {
  const known = device.load(environment);
  if (known?.kind === "registered" || stateDirectory === undefined) return known;
  const bootstrapped = await bootstrapLocalOwner({ stateDirectory, device });
  if (bootstrapped.kind === "registered" && bootstrapped.registration.identity.id === environment)
    device.saveHostRegistration(bootstrapped.registration);
  return device.load(environment);
}

export async function withOwnerClient(
  input: {
    readonly environment: EnvironmentId;
    readonly endpoint: string;
    readonly stateDirectory: string | undefined;
    readonly unregistered: string;
    readonly file?: string;
  },
  work: (request: Client["request"]) => Promise<void>,
) {
  const file = input.file ?? clientDeviceFile();
  let device: LocalDevice | null = await openDeviceCredentials(file);
  let client: Client | undefined;
  const connect = async (current: LocalDevice) => {
    const registration = await registered(current, input.environment, input.stateDirectory);
    if (registration?.kind !== "registered") throw Error(input.unregistered);
    return connectGitClient(
      input.endpoint,
      {
        identity: registration.identity,
        principal: registration.principal,
        signer: { kind: "device", deviceId: current.deviceId, keyId: current.keyId },
        sign: current.sign,
      },
      () => {},
      false,
      () => {},
    );
  };
  try {
    try {
      client = await connect(device);
    } catch (error) {
      if (
        input.stateDirectory === undefined ||
        !(error instanceof SessionRefused) ||
        (error.reason !== "unknownKey" && error.reason !== "revokedKey")
      )
        throw error;
      device.close();
      device = null;
      if (!forgetDeviceIdentity(file, input.environment))
        throw Error(
          "This command line's device key was replaced by another app and the device holds other pairings; pair this command line again",
        );
      device = await openDeviceCredentials(file);
      client = await connect(device);
    }
    await work(client.request);
  } finally {
    client?.close();
    device?.close();
  }
}
