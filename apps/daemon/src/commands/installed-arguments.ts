import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { stateDirectoryOf } from "@kraka/client-runtime/state-directory";
import { namedInterface } from "../connection/static-interface";
type InstalledCommand =
  | { kind: "identity"; stateDir: string }
  | {
      kind: "foreground";
      stateDir: string;
      action: "print" | "open" | "background";
      interfaceDirectory?: string;
      linkedOrigins?: string[];
    }
  | { kind: "writer"; stateDir: string; recording: string | null };
export function parseInstalledCommand(
  command: "identity",
  args: string[],
): Extract<InstalledCommand, { kind: "identity" }>;
export function parseInstalledCommand(
  command: "start",
  args: string[],
  environment?: Readonly<Record<string, string | undefined>>,
): Exclude<InstalledCommand, { kind: "identity" }>;
export function parseInstalledCommand(
  command: "identity" | "start",
  args: string[],
  environment?: Readonly<Record<string, string | undefined>>,
): InstalledCommand;
export function parseInstalledCommand(
  command: "identity" | "start",
  args: string[],
  environment: Readonly<Record<string, string | undefined>> = process.env,
): InstalledCommand {
  if (command === "identity") {
    const { values } = parseArgs({
      args,
      options: { "state-dir": { type: "string" }, json: { type: "boolean" } },
      allowPositionals: false,
    });
    if (!values.json) throw Error("Expected identity [--state-dir DIR] --json");
    return { kind: "identity", stateDir: stateDirectoryOf(values["state-dir"], environment) };
  }
  const { values } = parseArgs({
    args,
    options: {
      "state-dir": { type: "string" },
      recording: { type: "string" },
      "local-owner": { type: "boolean" },
      "print-pairing": { type: "boolean" },
      "open-browser": { type: "boolean" },
      background: { type: "boolean" },
      interface: { type: "string" },
      "linked-origin": { type: "string", multiple: true },
    },
    allowPositionals: false,
  });
  const stateDir = stateDirectoryOf(values["state-dir"], environment);
  if (
    [
      values.recording,
      values["local-owner"],
      values["print-pairing"],
      values["open-browser"],
      values.background,
    ].filter((value) => value !== undefined).length > 1
  )
    throw Error("Choose one startup mode");
  if (values.recording !== undefined || values["local-owner"]) {
    if (values.interface !== undefined) throw Error("--interface needs the foreground host");
    if (values["linked-origin"] !== undefined)
      throw Error("--linked-origin needs the foreground host");
    return { kind: "writer", stateDir, recording: values.recording ?? null };
  }
  const interfaceDirectory = namedInterface(values.interface, environment);
  return {
    kind: "foreground",
    stateDir,
    action: values.background ? "background" : values["open-browser"] ? "open" : "print",
    ...(interfaceDirectory === undefined
      ? {}
      : { interfaceDirectory: resolve(interfaceDirectory) }),
    ...(values["linked-origin"] === undefined ? {} : { linkedOrigins: values["linked-origin"] }),
  };
}
