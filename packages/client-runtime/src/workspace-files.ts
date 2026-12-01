import type {
  CommandId,
  CommandReceipt,
  RequestResult,
  SignedRequest,
  WorkspaceFileRead,
  WorkspaceTarget,
} from "@kraka/protocol";

type Method = Extract<
  SignedRequest["method"],
  | "host.listDirectory"
  | "workspace.list"
  | "workspace.readFile"
  | "workspace.search"
  | "workspace.writeFile"
  | "workspace.openEditor"
>;
type Payload<M extends Method> = Extract<SignedRequest, { method: M }>["payload"];
type Rejection = Extract<CommandReceipt, { kind: "rejected" }>["failure"];
type Result<K extends RequestResult["kind"]> = Extract<RequestResult, { kind: K }>;

export interface WorkspaceFilePort {
  request(method: Method, payload: unknown, commandId: CommandId): Promise<CommandReceipt>;
  commandId(): CommandId;
  encode(text: string): Uint8Array;
  sha256(bytes: Uint8Array): Promise<string>;
}
export type WorkspaceReply<T> =
  | { kind: "result"; commandId: CommandId; value: T }
  | { kind: "rejected"; commandId: CommandId; failure: Rejection }
  | { kind: "unexpected"; commandId: CommandId };

export type SaveBase = { kind: "absent" } | Extract<WorkspaceFileRead, { kind: "complete" }>;

export function overwriteBase(read: WorkspaceFileRead): SaveBase | null {
  return read.kind === "complete" ? read : null;
}

export function workspaceFiles(port: WorkspaceFilePort) {
  async function ask<M extends Method, K extends RequestResult["kind"], T>(
    method: M,
    payload: Payload<M>,
    kind: K,
    pick: (result: Result<K>) => T,
    commandId = port.commandId(),
  ): Promise<WorkspaceReply<T>> {
    const receipt = await port.request(method, payload, commandId);
    if (receipt.commandId !== commandId) return { kind: "unexpected", commandId };
    if (receipt.kind === "rejected")
      return { kind: "rejected", commandId, failure: receipt.failure };
    if (receipt.kind !== "accepted" || receipt.result.kind !== kind)
      return { kind: "unexpected", commandId };
    return { kind: "result", commandId, value: pick(receipt.result as Result<K>) };
  }
  return {
    browseHost: (directory: string, after: string | null = null) =>
      ask("host.listDirectory", { directory, after }, "directoryListed", (r) => r.directory),
    list: (target: WorkspaceTarget, directory: string | null = null, after: string | null = null) =>
      ask("workspace.list", { target, directory, after }, "directoryListed", (r) => r.directory),
    read: (target: WorkspaceTarget, path: string) =>
      ask("workspace.readFile", { target, path }, "fileRead", (r) => r.file),
    search: (
      target: WorkspaceTarget,
      mode: Payload<"workspace.search">["mode"],
      query: string,
      after: string | null = null,
    ) =>
      ask("workspace.search", { target, mode, query, after }, "workspaceMatches", (r) => r.search),
    async save(
      target: WorkspaceTarget,
      path: string,
      text: string,
      base: SaveBase,
      commandId = port.commandId(),
    ) {
      const bytes = port.encode(text);
      return ask(
        "workspace.writeFile",
        {
          target,
          path,
          text,
          bytes: bytes.length,
          digest: await port.sha256(bytes),
          expected:
            base.kind === "absent" ? { kind: "absent" } : { kind: "complete", digest: base.digest },
        },
        "fileWritten",
        (r) => r.write,
        commandId,
      );
    },
    openEditor: (
      target: WorkspaceTarget,
      path: string,
      line: number,
      column: number,
      commandId = port.commandId(),
    ) =>
      ask(
        "workspace.openEditor",
        { target, path, line, column },
        "editorLaunch",
        (r) => r.launch,
        commandId,
      ),
  };
}
