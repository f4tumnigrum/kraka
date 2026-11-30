A library running in Bun that owns environment state and the internal executor-adapter contract.

## Worktree preparation values

A new-task `worktree.prepare` pins a branch or commit before the host allocates the thread ID. The host keeps the unconsumed selection for 24 hours so a device can reconnect the next day. The first send consumes it in the same transaction as the receipt. Selection lookup checks the deadline. Startup and an hourly sweep discard expired database rows. An unconsumed selection owns no Git reference or directory.

Managed checkout creation supports Git 2.50.1 and later 2.x versions. Preparation uses `git show-ref --exists` to distinguish a missing ref from a failed lookup and `git worktree list --porcelain -z` to verify registration. The daemon starts another copy of kraka to hold the SQLite directory lease. The helper starts Git or the setup command after the daemon records the helper’s PID and OS start time and grants permission through its pipe.

On POSIX, Git and foreground setup commands inherit the helper’s detached process group. Setup commands must keep their writers in that group. On Windows, the helper joins a private kill-on-close Job Object before starting any writer. If the host prevents job assignment, group ownership cannot be confirmed, or forced termination leaves no verified exit record, recovery retains the claim for inspection.

The local operator can place a JSON policy in `STATE/project-policies/<sha256-of-project-id>.json`. Its optional `rows` use the protocol's setting row format. Its optional `setup` is an executable and argument array, run in the new checkout. The host freezes these values for each claim.

## Project creation values

A project is registered by the real path of its root, so a symlink or junction to a registered root returns the same project. `project.initialize` runs `git init` only when no repository contains the root, and keeps the root's directory ID and generation. `project.create` writes starter files below `<parent>/<name>` only after every path has been classified: a path is relative, uses `/`, has no `.`, `..` or `.git` segment, and differs from every other path without regard to case. An existing target file refuses the whole request before anything is written. Each file is read back and compared byte for byte.

`project.clone` accepts a local path or a `file:` URL, resolves it to its real path, and hands Git the `file://` form of that path. The destination is absent or an empty directory. The operation is stored before any directory is made. A helper copy of kraka publishes its PID and OS start time, and Git starts only after the daemon has stored that identity. The helper owns Git and everything Git starts: a detached process group on POSIX, a kill-on-close Job Object on Windows. Cancelling, losing the daemon, or a one-hour limit stops the whole group. The checkout becomes a project only after the helper's exit record, an empty group, the destination's directory identity, its Git top level and its `origin` URL all agree. A cancelled or failed clone leaves no project, whatever bytes remain.

A destination that still holds a clone's leftovers is reused only when it is the directory that operation created, the operation has settled with its process group confirmed empty, and nothing but `.git` is inside. Any other content is treated as someone else's and the clone is refused with `destinationOccupied`.

Each environment has one Scratch project with no root. A thread started in it without a worktree receives `STATE/scratch/<thread-id>` under a `temporary` binding that names the thread as owner. Cleanup removes only an empty directory. The next message for a thread whose directory is gone creates it again, empty, in the next generation; earlier files are not restored.
