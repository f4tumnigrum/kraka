# Agent instructions

Use paths and commands that exist in this repository. Keep generated protocol files in sync with their Valibot schemas by running `bun run protocol:reference`.

Write no comments in code or configuration. The only comments are ones a tool reads: `@ts-expect-error` and `biome-ignore` directives, and the live case declaration that opens each live suite.

Put applications in `apps/` (`daemon`, `desktop`, `web`) and libraries in `packages/`, each in a directory named after its package.

Keep client-local state in `@kraka/client-runtime`. Keep environment state in `@kraka/environment`. Put shared wire schemas in `@kraka/protocol`.

The client runtime has no DOM types or interface-framework dependencies. Interface packages may depend only on `@kraka/protocol`, `@kraka/client-runtime` and `@kraka/interface-core`. `@kraka/web` may also depend on `@kraka/browser-host`; no other package may import it. Keep `@kraka/protocol` and `@kraka/interface-core` independent of other workspace packages, and keep `@kraka/interface-core` free of DOM types and interface frameworks: it holds the rules both the interface and the desktop shell use.

Only browser-only interface packages, `@kraka/browser-host` and `@kraka/web`, compile with DOM types. `apps/web/src/components/ui/` holds shadcn components on Base UI. `alert-dialog`, `button`, `collapsible`, `combobox`, `context-menu`, `dialog`, `dropdown-menu`, `hover-card`, `input`, `input-group`, `kbd`, `popover`, `select`, `slider`, `switch`, `textarea` and `tooltip` are the interface's own versions: never overwrite them with `shadcn add`. Add a new component with `bunx shadcn@latest add <name>` in `apps/web/`, then run `bunx biome format --write apps/web` and pin any new dependency to the locked version.

Run `bun run dev` in `apps/web/` to serve the interface with the sample environment (`apps/web/.env` sets `KRAKA_WEB_WORK=sample`; set `KRAKA_WEB_WORK=live` to serve it live instead), or in `apps/desktop/` to open it in the desktop shell. Builds carry no sample environment. To run the foreground host from source with the built interface, run `bun apps/web/build.ts`, then `bun apps/daemon/src/index.ts start --state-dir DIR --print-pairing --interface .build/web`. The desktop shell started without `--state-dir` opens the interface window; with `--state-dir` it opens the work window of one thread, which the desktop live suites drive.

The command-line client lives in `packages/cli-client/`. Keep its workspace dependencies limited to `@kraka/protocol` and `@kraka/client-runtime`. Do not import `@kraka/environment` from command-line client code.

The environment owns executor delivery IDs, attempts, todo state, native-session bindings, and capability snapshots. Each adapter implements the five calls in `packages/environment/src/executor/adapter-contract.ts`. Keep each adapter's `src/translate.ts` pure and limited to type-only imports. Adapter packages must not depend on peer adapters. `@kraka/adapter-antigravity` may use the shared ACP transport in `@kraka/adapter-acp`.

Adapter packages may depend on `@kraka/environment` and `@kraka/protocol`. They may not import peer adapters. `@kraka/adapter-antigravity` may also use the shared ACP transport from `@kraka/adapter-acp`.

Run all required checks before an automated merge.

```sh
bun run format:check
bun run lint
bun run typecheck
bun run test
bun run build
bun run protocol:reference:check
```

`bun run test` leaves out the live suites (`*.live.test.ts`); never run a bare `bun test`, which starts them. Run a live suite with `bun tools/live/run-live.ts suite FILE`, for example `tools/live/web-interface.live.test.ts` or `tools/live/desktop-interface.live.test.ts`.

CI is the merge gate. Automation merges only when every required check passes. Human review is not required for a merge.
