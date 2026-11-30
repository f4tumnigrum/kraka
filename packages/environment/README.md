A library running in Bun that owns environment state and the internal executor-adapter contract.

## Worktree preparation values

A new-task `worktree.prepare` pins a branch or commit before the host allocates the thread ID. The host keeps the unconsumed selection for 24 hours so a device can reconnect the next day. The first send consumes it in the same transaction as the receipt. Selection lookup checks the deadline. Startup and an hourly sweep discard expired database rows. An unconsumed selection owns no Git reference or directory.

Managed checkout creation supports Git 2.50.1 and later 2.x versions. Preparation uses `git show-ref --exists` to distinguish a missing ref from a failed lookup and `git worktree list --porcelain -z` to verify registration. The daemon starts another copy of kraka to hold the SQLite directory lease. The helper starts Git or the setup command after the daemon records the helper’s PID and OS start time and grants permission through its pipe.

On POSIX, Git and foreground setup commands inherit the helper’s detached process group. Setup commands must keep their writers in that group. On Windows, the helper joins a private kill-on-close Job Object before starting any writer. If the host prevents job assignment, group ownership cannot be confirmed, or forced termination leaves no verified exit record, recovery retains the claim for inspection.

The local operator can place a JSON policy in `STATE/project-policies/<sha256-of-project-id>.json`. Its optional `rows` use the protocol's setting row format. Its optional `setup` is an executable and argument array, run in the new checkout. The host freezes these values for each claim.

## Worktree lifecycle values

A claim records the three settings it was created with: location, branch naming and submodule depth. Location is read at the environment. Naming and submodules are read at the project. A custom location must already be a writable directory on the host, and its physical identity is kept with the claim. A claim written before settings were recorded has none. Its verified path, branch and completed setup stay usable. If its build still needs the submodule depth, the claim waits for inspection and no Git writer runs.

`thread.start` with the ID of an existing ready checkout binds the new thread to the same directory record. The claim stays with the thread that created it. Every undeleted thread bound to a checkout counts as a user, archived threads included.

The setup command receives `KRAKA_WORKTREE_ID`, `KRAKA_WORKTREE_GENERATION` and `KRAKA_SETUP_ATTEMPT_ID`. The helper keeps the last 16,384 bytes of its combined output. `worktree.cancelSetup` reaches only the helper recorded for the named attempt. The helper stops its group at once on a request or after 900,000 ms, allows 2,000 ms, then ends the remaining members and allows another 2,000 ms to confirm they are gone. A confirmed stop records a failed attempt. An unconfirmed one leaves no exit record and the attempt stays unknown.

`worktree.clean` and the deletion of the last user inspect the same protections under the checkout's directory lease: other users, unfinished rounds, live terminals, a Git operation in progress, hidden index flags, worktree-private refs, staged, unstaged, untracked and ignored paths, and the upstream's current commit read with `git ls-remote`. The removal process takes the lease, the host rereads the local protections and HEAD, and only then grants it permission to run `git worktree remove`. While the removal process runs, the host reports it as the claim's writer and runs no Git command inside the checkout, because a process whose working directory is the checkout keeps Windows from deleting it. If Git deregisters the checkout and leaves part of its directory, the host deletes the rest only when every remaining file is an unchanged file of the checked commit, comparing at most 256 files. A directory that still cannot be deleted leaves the claim in `removing` with a pending cleanup that records the attempt count and the last error code and path, and the next start tries again. Any other leftover is kept for inspection. When Git refuses the removal and changes nothing, the checkout is ready again and its retained cleanup carries Git's exit code, the path and the tail of its message. Git for Windows refuses with `'$GIT_DIR' too big` when the checkout path plus `/.git` is longer than 220 characters. The two hashed directory names take 130 of them, so a managed root longer than about 85 characters keeps its checkouts until the location setting names a shorter root. A receipt names at most 64 protected paths. A checkout whose submodules were initialized is retained, because ordinary removal refuses it. The project branch and the claim remain after removal.

`thread.delete` commits the deletion time, ends rounds that never reached an executor, asks running rounds to stop, and releases the thread's directory binding. Cleanup of the released checkout settles on the claim and is read with `worktree.inspect`.

## Workspace file values

File requests name a project or thread, its directory ID and generation, and a relative path. The environment resolves the physical directory from the current binding and checks it again immediately before each open or write. A stale binding ends the request with `workspaceRefused` and `bindingUnavailable`.

Every existing path component is resolved to its real location. A link or junction is followed only while its target stays inside the authorized root. Other outcomes are `outsideRoot`, `danglingLink`, `missing`, `notFile`, `notDirectory`, `notText`, `unreadable` and `privatePath`. The state directory is private unless the authorized root is a managed checkout inside it. Host browsing lists names and kinds and never opens a file.

A listing returns one level, directories first, then names in code unit order, 1,000 entries per page. A read returns at most 1,048,576 bytes. A longer file returns a prefix that ends on a complete UTF-8 character, with the read and total byte counts and no digest.

Search covers tracked files and new files Git does not ignore. A directory outside Git is walked up to 50,000 entries. Name search matches the relative path without regard to case. Content search is literal, reports one-based lines and columns counted in code points, stops collecting after 250 ms or 500 hits, and keeps at most 100 hits per file. A stopped search returns `partial` with its reasons and a cursor when more can be read.

A save creates a file only with `expected.kind="absent"` and overwrites only the file whose complete digest matches. The environment records the intent before the first byte changes, runs saves to one path in order, and returns `verified` only after reading the saved bytes back. A save interrupted after that record is never repeated: a retry verifies the bytes on disk and otherwise returns `unknown`.

The local operator names the host editor in `STATE/host-editor.json` as `{"command": ["executable", "argument", ...]}`. The daemon starts it directly, in the selected directory, with the verified path, line and column appended as three separate arguments. A host without that file refuses with `editorUnavailable`. A start the host cannot confirm returns the `unknown` outcome.
