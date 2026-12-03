import type { Creation, CreationFailure, CreationStage } from "./project-types";

export type CreationTone = "running" | "failed" | "cancelled" | "done";

export interface CreationView {
  readonly tone: CreationTone;
  readonly stage: CreationStage | null;
  readonly phase: string | null;
  readonly percent: number | null;
  readonly reason: CreationFailure | null;
  readonly cancel: boolean;
  readonly retry: boolean;
  readonly dismiss: boolean;
  readonly blocksSending: boolean;
}

const late: ReadonlySet<CreationStage> = new Set(["verifying", "registering"]);

export function creationView(creation: Creation): CreationView {
  const { state } = creation;
  switch (state.kind) {
    case "running":
      return {
        tone: "running",
        stage: state.stage,
        phase: state.phase,
        percent:
          state.percent === null ? null : Math.max(0, Math.min(100, Math.round(state.percent))),
        reason: null,
        cancel: !late.has(state.stage),
        retry: false,
        dismiss: false,
        blocksSending: true,
      };
    case "failed":
      return {
        tone: "failed",
        stage: state.stage,
        phase: null,
        percent: null,
        reason: state.reason,
        cancel: false,
        retry: state.reason !== "addingDisabled",
        dismiss: true,
        blocksSending: true,
      };
    case "cancelled":
      return {
        tone: "cancelled",
        stage: null,
        phase: null,
        percent: null,
        reason: null,
        cancel: false,
        retry: true,
        dismiss: true,
        blocksSending: true,
      };
    case "done":
      return {
        tone: "done",
        stage: null,
        phase: null,
        percent: 100,
        reason: null,
        cancel: false,
        retry: false,
        dismiss: false,
        blocksSending: false,
      };
  }
}
