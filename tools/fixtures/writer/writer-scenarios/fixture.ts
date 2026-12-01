import type { createReplayAdapter, parseReplayRecording } from "@kraka/adapter-replay";
import type { WriterSetup } from "@kraka/daemon/testing";
import type { RecoveryScope } from "@kraka/environment";
export type Scenario = (options: {
  state: string;
  root: string;
  point: string;
  adapter: ReturnType<typeof createReplayAdapter>;
  recording: ReturnType<typeof parseReplayRecording>;
}) => { setup: WriterSetup; recovery?: RecoveryScope };
