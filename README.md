# kraka

kraka is a workspace for operating external coding agents through a local environment daemon and clients.

Use `kraka` as the configuration directory name. Use `kraka://` for application links.

## Package map

Applications live in `apps/` and libraries in `packages/`, each in a directory named after its package. `bun run check:boundaries` holds every package to its place.

| Package                      | Location                        | Kind        | Runtime                     | Workspace dependencies                                                             | Responsibility                                                                                                               |
| ---------------------------- | ------------------------------- | ----------- | --------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `@kraka/protocol`            | `packages/protocol/`            | Library     | Browser, Electron main, Bun | None                                                                               | Shared wire schemas and protocol-reference generation.                                                                       |
| `@kraka/client-runtime`      | `packages/client-runtime/`      | Library     | Browser, Electron main, Bun | `@kraka/protocol`                                                                  | Client-local state, connections, authorization, synchronization, and offline delivery.                                       |
| `@kraka/environment`         | `packages/environment/`         | Library     | Bun                         | `@kraka/protocol`                                                                  | Environment state and the internal executor-adapter contract.                                                                |
| `@kraka/cli-client`          | `packages/cli-client/`          | Library     | Bun                         | `@kraka/client-runtime`, `@kraka/protocol`                                         | Command-line client operations through the client runtime and protocol.                                                      |
| `@kraka/interface-core`      | `packages/interface-core/`      | Library     | Browser, Electron main      | None                                                                               | The interface's rules and view models, with no framework and no DOM.                                                         |
| `@kraka/daemon`              | `apps/daemon/`                  | Application | Bun                         | `@kraka/environment`, `@kraka/cli-client`, `@kraka/protocol`, all adapter packages | Environment startup, the `kraka` command, and same-origin static client files.                                               |
| `@kraka/desktop`             | `apps/desktop/`                 | Application | Electron main               | `@kraka/client-runtime`, `@kraka/interface-core`, `@kraka/protocol`                | Electron main-process shell: the interface window with its menus, materials and settings, and the work window of one thread. |
| `@kraka/web`                 | `apps/web/`                     | Application | Browser, Electron renderer  | `@kraka/interface-core`                                                            | The React interface for the browser and the desktop window, built from shadcn components on Base UI.                         |
| `@kraka/adapter-codex`       | `packages/adapter-codex/`       | Library     | Bun                         | `@kraka/environment`, `@kraka/protocol`                                            | Codex transport and native-event conversion.                                                                                 |
| `@kraka/adapter-claude-code` | `packages/adapter-claude-code/` | Library     | Bun                         | `@kraka/environment`, `@kraka/protocol`                                            | Claude Code transport and native-event conversion.                                                                           |
| `@kraka/adapter-opencode`    | `packages/adapter-opencode/`    | Library     | Bun                         | `@kraka/environment`, `@kraka/protocol`                                            | OpenCode transport and native-event conversion.                                                                              |
| `@kraka/adapter-pi`          | `packages/adapter-pi/`          | Library     | Bun                         | `@kraka/environment`, `@kraka/protocol`                                            | Pi transport and native-event conversion.                                                                                    |
| `@kraka/adapter-antigravity` | `packages/adapter-antigravity/` | Library     | Bun                         | `@kraka/adapter-acp`, `@kraka/environment`, `@kraka/protocol`                      | Antigravity event conversion over the shared ACP transport boundary.                                                         |
| `@kraka/adapter-acp`         | `packages/adapter-acp/`         | Library     | Bun                         | `@kraka/environment`, `@kraka/protocol`                                            | Shared ACP transport declarations and generic ACP event conversion.                                                          |
| `@kraka/adapter-replay`      | `packages/adapter-replay/`      | Library     | Bun                         | `@kraka/environment`, `@kraka/protocol`                                            | Recorded events for replay mode.                                                                                             |

The browser runtime also runs in the Electron renderer. Interface packages depend only on `@kraka/protocol`, `@kraka/client-runtime` and `@kraka/interface-core`. The interface is `@kraka/web`: `bun run dev` in `apps/web/` serves it to a browser, and `bun run dev` in `apps/desktop/` opens it in the desktop shell, both with the sample environment. `bun run build` in `apps/desktop/` builds the shell with the interface in `.build/desktop/renderer/`.

## Install

Use Bun 1.4.5. Install the locked dependencies from the workspace root.

```sh
bun install --frozen-lockfile
```

## Check

Run the full local check set before merging.

```sh
bun run format:check
bun run lint
bun run typecheck
bun run test
bun run build
bun run protocol:reference:check
```

`bun run test` runs every test except the live suites (`*.live.test.ts`), as CI does. A bare `bun test` also starts the live suites, which launch real programs; do not use it. `bun run lint` includes `bun run check:text-keys`, which fails when a key of the text table in `packages/interface-core/src/text/table.ts` is named by no source, literally or through a template such as `` `err.git.${reason}` ``.

### End-to-end suites

Live suites under `tools/live/` drive real processes. Run one with `bun tools/live/run-live.ts suite FILE`; the runner checks that every case the suite declares in its opening comment ran. `bun tools/live/run-live.ts` alone runs every suite directly in `tools/live/`; the suites in `tools/live/dedicated/` need prepared machines and run from CI jobs. The interface suites need the Playwright Chromium build (`bun run playwright install chromium`):

```sh
bun tools/live/run-live.ts suite tools/live/web-interface.live.test.ts
bun tools/live/run-live.ts suite tools/live/desktop-interface.live.test.ts
```

The first builds the interface and drives it in Chromium against a host it starts; the second opens the desktop shell's interface window. Set `KRAKA_WEB_TRACE=DIR` for the web suite to write each page's console, errors and navigations and the host's log to files in DIR; it is off unless set.

### Performance budgets

Run `bun run perf` on the reference machine (Apple M2, 16 GiB, macOS 26.2). It exits nonzero for an invalid measurement or an absolute budget breach. To select a workload, use a metric ID, for example `bun run perf P9`.

On pull requests, the macOS job measures the PR base and candidate on the same runner. Both reports retain the absolute budget result for each measured workload. The comparison fails a threshold if the base met its budget and the candidate crosses it, or if the candidate gets worse by more than the tolerance below and reaches half the budget. For minimum throughput, that boundary is twice the minimum rate. Further from the limit, a change beyond tolerance is reported as an observation. This treats a workload using half its allowed time and one delivering twice its required throughput alike. A baseline that was already over budget may stay there. The gate checks each statistic separately, including p99 and the worst sample for an `each` limit. Lower throughput counts as a regression.

| Measurement                          | Allowed worsening from baseline |
| ------------------------------------ | ------------------------------- |
| Median time                          | Greater of 40% and 1 ms         |
| p99 time                             | Greater of 60% and 3 ms         |
| Worst individual time (`each`)       | Greater of 40% and 25 ms        |
| Process footprint                    | Greater of 10% and 2 MiB        |
| Throughput                           | Greater of 15% and 1 MB/s       |
| Bytes, bytes per turn, or archive MB | 5%                              |
| Package count                        | 0 packages                      |

The percentages use the magnitude of the baseline value. Absolute floors keep sub-millisecond noise and near-zero differences between startup times from triggering the relative gate. Tail measurements get more room because a scheduling delay affects p99 more than the median. In the S09 job, the median for reused owner launches moved from 67.7 to 89.7 ms (33%), inside the 40% allowance. The threshold-crossing rule still applies at the budget boundary. [S09 measurements](https://github.com/f4tumnigrum/kraka/actions/runs/46023474950/job/140588759962)

If the PR base fails to install, lacks a workload, or differs in scope, CI records the first complete candidate measurement as its baseline. The report preserves the measured value and absolute budget result. The local reference-machine run decides whether the absolute budget passes. A failed candidate probe or the disappearance of a previously measured workload fails CI. A workload unavailable on both sides is skipped. Main pushes record candidate observations and still fail on probe errors.

The PR job alternates the two revisions after each fresh/reused launch pair, idle PID, verified restart or recovery, rename round, and complete transfer. Each role owns its own state. The switch happens after timing ends. The dependency closure and whole test suite each produce one observation per revision, so each runs once on the base followed by once on the candidate. `budget-sampling.jsonl` records the order.

Open the macOS job's `daemon-budget-reports` artifact for the raw reports and `budget-comparison.jsonl`. Each matched threshold lists its unit, base and candidate values, signed difference, tolerance, and decision. To replay the PR decision locally, run `bun tools/perf/perf-compare.ts budget-baseline.jsonl budget-candidate.jsonl`.

## Protocol reference

Add protocol schemas to `packages/protocol/src/schemas.ts`. Generate the JSON Schema and Markdown reference with one command.

```sh
bun run protocol:reference
```

Generated files live in `docs/generated/protocol/`. Regenerate them after changing a schema. CI checks that the generated files match the schemas.

### Install and start the foreground daemon

Build the host archive with Bun 1.4.5 using `bun tools/release/package-release.ts --host --out .build/release`. The archive contains the program and, beside it, the browser interface in `web/`. Its adjacent JSON manifest records the target, compressed and executable sizes, both SHA-256 digests and the path, size and SHA-256 digest of every file in `web/`. Installing the same version again restores a missing or changed `web/` without touching the program. An in-product upgrade whose signed manifest lists `interfaceFiles` downloads each one, verifies it and publishes the new release's `web/` only when every file matches, so the previous release and its interface stay selected until then and a rollback selects both again. To install a verified archive, run `bun tools/release/package-release.ts --install ARCHIVE --prefix DIR` from this checkout. Add the directory containing the printed executable to PATH. The installed program needs Git and runs independently of Bun and the checkout.

From the working directory you want to register, run `kraka start`. The host keeps its state in `DIR`: `--state-dir DIR` when given, otherwise `KRAKA_STATE_DIR`, otherwise `~/Library/Application Support/Kraka/environment` on macOS, `%LOCALAPPDATA%\Kraka\environment` on Windows and `$XDG_STATE_HOME/kraka/environment` (default `~/.local/state/kraka/environment`) elsewhere. The launching terminal receives the live instance record followed by a one-use URL. Keep this output private. Use `--open-browser` to open the URL once in the system browser. On first use the CLI device of the same OS user becomes an owner device on its own: the host listens on `DIR/owner.sock`, and the terminal prints `owner.registered`. Any program of the same OS user that holds a device key, such as the desktop app or a later `kraka executor` command, registers as another owner device the same way, also when an owner already exists. The socket accepts only one signed answer to a fresh challenge per connection, a few connections at a time, and is offered only while the state directory (mode 0700) and the socket (mode 0600) belong to this user and nobody else may read them; another OS user cannot reach it. When it is off, for example because the state directory is readable by others, the terminal prints an `owner.confirm` record instead: verify the CLI key and enter the displayed `register CODE` command, or, for a launcher using pipes, confirm that key from a local terminal with `kraka access confirm --state-dir DIR --device DEVICE --key KEY --public-key PUBLIC_KEY`. On the new device, confirm the host identity and submit its pairing request. Compare its six-digit code with the pending request in the terminal, then enter `approve REQUEST_ID CODE`.

`kraka ensure [--state-dir DIR] [--json]` starts the host in the background when none is running for that state directory and prints its endpoint; its log is `DIR/background.log`. The desktop app starts its environment this way, with the program shipped beside it (or the one a `kraka service install` registered when none ships with it; `KRAKA_LAUNCHER` names another) on the registered service's state directory or the default one, and then registers itself as an owner device over `owner.sock`.

The owner manages paired devices from the CLI: `kraka device list [--state-dir DIR] [--json]`, `kraka device invite [--state-dir DIR] [--json]` (prints a one-use invitation and approves the applicant whose code you confirm with `approve REQUEST_ID CODE`), `kraka device rename DEVICE_ID LABEL` and `kraka device revoke DEVICE_ID`. The interface offers the same under its devices settings. There it can also publish the host on the tailnet: when Tailscale is installed and signed in, turning the reach on runs `tailscale serve` for the host's port, and invitations then prefer the tailnet address over a published network address and the page's own origin.

To run from this checkout instead of an installed archive, build the interface with `bun apps/web/build.ts`, then run `bun apps/daemon/src/index.ts start --state-dir DIR --print-pairing --interface .build/web`. `--interface DIR` serves the built interface from DIR, and the host refuses to start when DIR holds no build. `KRAKA_INTERFACE_DIR` names the same directory for `kraka start` and `kraka daemon`; the flag wins. Without either, an installed program serves the `web/` directory beside it and a run from source serves a stub page.

In another terminal, run `kraka identity [--state-dir DIR] --json` to read the environment ID. The CLI uses its device key in the user's `.kraka-client` directory. Set `KRAKA_CLIENT_DIR` to use a separate private profile. Ctrl-C in the launching terminal stops the foreground daemon.

### Add an executor

The host finds Claude Code, Codex, OpenCode and Pi on its own: at start and about once a minute it looks on the host PATH (including the remembered login-shell PATH) and in each program's usual install locations, and registers each program it finds once with the program's own configuration directory (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `OPENCODE_CONFIG_DIR` or `PI_CODING_AGENT_DIR` when set in the host's environment, otherwise the program's default), so the existing sign-in is used. It never stores a credential. A cheap check of the program file and the program's sign-in files decides when the full readiness probe runs again: on first sight, after a change, when a person asks, every six hours while ready and on a bounded backoff while not. Set `KRAKA_EXECUTOR_DISCOVERY=off` to turn discovery off. The environment owner can also add one by hand from the CLI device that completed the first-use registration: `kraka executor add claude-code|codex|opencode|pi --state-dir DIR` asks the host to register the program with the same defaults, probes it once and prints its models, its signed-in state or the step still missing. Sign in with the program itself (`claude`, then `/login`; `codex login`). Options: `--executable PATH`, `--config-root PATH`, `--name NAME`, `--project PATH|ID` to probe inside a registered project, `--ceiling ask|edits|open` for the highest permission mode its threads may use (default `edits`) and `--json`. `kraka executor list --state-dir DIR [--json]` shows each instance with its family, name, whether it is enabled, whether it was discovered, its installed and signed-in state and the next step. `kraka executor recheck [INSTANCE] --state-dir DIR` checks again now, and `kraka executor forget INSTANCE --state-dir DIR` removes an instance so discovery does not add it again (`executor add` brings it back). A paired device cannot add, change or forget executors. The executor commands take the state directory from `--state-dir DIR` or `KRAKA_STATE_DIR` and do not fall back to the default directory. From source, run the same commands as `bun apps/daemon/src/index.ts executor ...`.

### Open a project or a thread from outside the client

`kraka open DIR` hands one existing directory to the desktop host that is already running for the same OS user. `DIR` may be `.` or any path inside a registered checkout. The command follows filesystem links, sends the physical directory once and waits up to 10 seconds. The host matches it against the registered project roots of its local environment, never against a Git origin, and shows the project in its work window. The command prints one JSON record with its request ID. It exits 0 only for a confirmed open. A missing host, an unregistered or ambiguous directory and an unconfirmed reply exit 1. It never starts the desktop host and never retries. Set `KRAKA_DESKTOP_RUNTIME_DIR` for the command and the host to use a separate desktop profile.

A thread address is `kraka://thread/<environment-id>/<thread-id>`, with each ID percent-encoded as one segment. Its HTTPS companion for a browser without a scheme handler is `https://<trusted-environment-origin>/#thread/<environment-id>/<thread-id>`. Neither carries a credential. The receiving device chooses a route from its own saved environments, verifies the pinned identity and reads the thread with its own rights. The hosted page also accepts the application link as text under **Open link**. Opening a link sends nothing: a follow-up is a separate send from the message box.
