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

`worktree.clean` and the deletion of the last user inspect the same protections under the checkout's directory lease: other users, unfinished rounds, live terminals, a Git operation in progress, hidden index flags, worktree-private refs, staged, unstaged, untracked and ignored paths, and the upstream's current commit read with `git ls-remote`. The removal process takes the lease, the host rereads the local protections and HEAD, and only then grants it permission to run `git worktree remove`. While the removal process runs, the host reports it as the claim's writer and runs no Git command inside the checkout, because a process whose working directory is the checkout keeps Windows from deleting it. If Git deregisters the checkout and leaves part of its directory, the host deletes the rest only when every remaining file is an unchanged file of the checked commit, comparing at most 256 files. A directory that still cannot be deleted leaves the claim in `removing` with a pending cleanup that records the attempt count and the last error code and path, and the next start tries again. Any other leftover is kept for inspection. A receipt names at most 64 protected paths. A checkout whose submodules were initialized is retained, because ordinary removal refuses it. The project branch and the claim remain after removal.

`thread.delete` commits the deletion time, ends rounds that never reached an executor, asks running rounds to stop, and releases the thread's directory binding. Cleanup of the released checkout settles on the claim and is read with `worktree.inspect`.
