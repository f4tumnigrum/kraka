import { type Page, localMachine, splitMachineKey } from "@kraka/interface-core";

export function conversationOfKey(key: string): Page {
  const parts = splitMachineKey(key);
  return parts === null
    ? { kind: "home" }
    : { kind: "conversation", machine: parts.machine, id: parts.id };
}

export function draftOfKey(key: string | null): Page {
  const parts = key === null ? null : splitMachineKey(key);
  return parts === null
    ? { kind: "draft", machine: localMachine, project: null }
    : { kind: "draft", machine: parts.machine, project: parts.id };
}
