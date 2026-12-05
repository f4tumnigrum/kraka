# Replay fixtures

## Executor samples

Samples are grouped by family under `executors/<family>/`. Each JSONL file starts with a header naming the protocol, its source revision and the scenario. Every following line is one frame, numbered from 1 in capture order. Direction is relative to the executor. Use a visible `fake` marker in every sample credential, including opaque tokens embedded in text.

The `frame` field preserves the native protocol JSON unchanged. When implementing an adapter, check its samples against that family's upstream protocol at the revision named in the header.

## Replay scripts

`replay-scripts/*.jsonl` drive the replay executor family (`createReplayScriptFamily` in `@kraka/adapter-replay`) through the ordinary executor path. Line 1 is a header with `family: "replay"`, `protocol: "Kraka replay script v1"`, `sourceRevision`, `scenario` (the file name), `description`, `model` (`id`, `displayName` and optional `contextWindowTokens`, listed as the model's context window; the family lists one model per script and a thread picks a script by choosing its model) and `derivedFrom` (the native samples whose wording and tool facts the script reuses; empty when authored). Every following line is one step numbered by `seq` from 1. A `turn` step starts a turn that one input consumes; its `prompt` is the recorded input and is not enforced. Inside a turn, `text` and `reasoning` stream their `deltas` and then the joined text, `command` reports a command with streamed `output`, `exitCode` and optional `cwd` and `durationMs`, `edit` reports file `changes` with patches, `approval` and `question` open a request and wait for its answer, `task` reports a sub-agent call, `usage` reports token usage for the turn (`counters` with `uncachedInput` and `output`, optional `cacheRead`, `cacheWrite` and `reasoning`; `total` is their sum without reasoning; optional `cost` with a three-letter `currency`, default USD; `scope` is `round` by default or `session`), `context` reports `usedTokens` with optional `windowTokens` and `autoCompactAt`, `wait` pauses for `ms`, and `hold` waits until the turn is stopped or released. A step with `when: "allow"` or `when: "deny"` runs only after the turn's latest approval got that decision. Every turn ends completed unless it is stopped. Turns advance per native session and an input after the last turn is refused. `usage-turn.jsonl` shows the usage and context steps.

### Test support

`replayScriptExecutor` in `@kraka/daemon/testing` loads scripts by name (`scripts`, default every file here) and returns the `family` to pass as `families` to `startWriter` or `listenBrowserDaemon`, `configure()` for `executor.configure`, `models` by scenario and `release()` for held turns. The test-only option `stub: { directory, signedIn?, history? }` also writes a stub program and configuration root under `directory`:

- `stub.configure()` registers it as a second instance, `stub.instanceId`. Its readiness follows the files on disk. It is installed while the program exists and signed in while the `signed-in` marker exists. Call `stub.signIn()` or `stub.signOut()` and then `executor.recheck`; a re-check notices the change at once while the instance is not ready. Signed out, the next step is `signIn` with the command `<executable> login`.
- `history` is a list of `{ cwd, lastUsedAt? }`, written as one session per folder with that time. `host.recentFolders` lists them newest first. Temporary directories are hidden from recent folders, so a daemon started for such a test should pass `recentFoldersTemporary: []` to `listenBrowserDaemon` (or `options.recentFoldersTemporary` to `startWriter`) when the folders live under the system temporary directory.

## User scenarios

In `kraka-scenario-v2`, executor events identify the reporting instance and terminal events carry the native root ID and end time. The reader also accepts `kraka-scenario-v1`. Its older executor events retain only the evidence recorded at the time.

Each `scenarios/*.json` file describes one session from the viewpoints of at least two devices. Read it with `parseScenario` in `tools/fixtures/replay/scenario.ts`. Initialize each environment at its `through` position using the supplied objects, queue metadata and terminal sessions. The clock starts at `startTime` in milliseconds. An initial connection has completed pairing and configuration. Authentication uses sequence 1. The initial settings snapshot uses the starting environment version, with no explicit values or overlays. Each object subscription already holds the scoped window from the initial rows at the installed cursor. A terminal subscription starts at its own `sentThrough` byte offset.

Apply inputs in file order. A label identifies the moment at which the listed outputs can be observed. Each client's `expected` groups give the environment and messages in receive order. Multiple groups at one label continue that order. An omitted group means that client receives no logical application messages at that step. The fixtures observe command receipts, subscription updates and terminal notifications. Transport fragmentation, automatic handshakes, heartbeats and background acknowledgements sit below this observation point.

A `draining` stream replenishes its credit as data arrives. A `manual` stream uses its initial byte counters and explicit window updates. Terminal output events supply the exact UTF-8 text and its repetition count. Each output's content ID denotes the bytes in its half-open range within that terminal generation.

A restart closes the affected connections. A connect input establishes a configured connection with a fresh ID. Later commands can reopen subscriptions using their saved cursors. Device commands in the answer race were prepared from the same open question and arrive in the listed order. A `commands` input captures all signed requests prepared by one device for a single action. Submit them in the listed order. The settings example sends its two members to different environments and observes a receipt from each.

Use the fixture clock and stable identifiers for replay. A driver may bind an allocated identifier on first observation and must use the same binding wherever that identifier recurs. Signatures and challenges carry fake markers and exercise wire shape only.
