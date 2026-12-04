import {
  parseDesktopIpcRequest,
  type DesktopIpcPush,
  type DesktopIpcRequest,
  type DesktopWorkReply,
} from "@kraka/protocol";
import type { IpcClient } from "./machines-service";

export interface GateFrame {
  readonly url: string;
}

export interface GateContents<F extends GateFrame> {
  readonly mainFrame: F;
  readonly isDestroyed: () => boolean;
  readonly send: (channel: string, message: DesktopIpcPush) => void;
}

export interface GateEvent<F extends GateFrame, C extends GateContents<F>> {
  readonly sender: C;
  readonly senderFrame: F | null;
}

export interface GateService {
  readonly handle: (
    client: IpcClient,
    request: DesktopIpcRequest,
    bytes: Uint8Array | null,
  ) => Promise<DesktopWorkReply>;
  readonly forget: (client: IpcClient) => void;
}

const refused: DesktopWorkReply = { kind: "failed", failure: "refused" };

export function workGate<F extends GateFrame, C extends GateContents<F>>(control: {
  readonly channel: string;
  readonly isPage: (url: string) => boolean;
  readonly isWindow: (contents: C) => boolean;
  readonly service: GateService;
  readonly watch: (contents: C, forget: () => void) => void;
}) {
  const clients = new WeakMap<C, IpcClient>();
  const clientOf = (contents: C): IpcClient => {
    const known = clients.get(contents);
    if (known) return known;
    const client: IpcClient = {
      push(message) {
        if (!contents.isDestroyed()) contents.send(control.channel, message);
      },
    };
    clients.set(contents, client);
    control.watch(contents, () => control.service.forget(client));
    return client;
  };
  return (event: GateEvent<F, C>, message: unknown, bytes?: unknown): Promise<DesktopWorkReply> => {
    const frame = event.senderFrame;
    if (
      frame === null ||
      frame !== event.sender.mainFrame ||
      !control.isPage(frame.url) ||
      !control.isWindow(event.sender)
    )
      return Promise.reject(new Error("only the app's own windows may ask"));
    const request = parseDesktopIpcRequest(message);
    if (request === null) return Promise.resolve(refused);
    if ("work" in request && request.work.kind === "upload.chunk") {
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== request.work.byteLength)
        return Promise.resolve(refused);
      return control.service.handle(clientOf(event.sender), request, bytes);
    }
    if (bytes !== undefined) return Promise.resolve(refused);
    return control.service.handle(clientOf(event.sender), request, null);
  };
}
