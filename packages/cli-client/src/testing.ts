// Names that tests and fixtures outside this package use. The package root also exports both,
// but the root loads the SQLite-backed modules too, and a fixture that is bundled for the browser
// cannot take those. This file only re-exports, one name per line.
export type { GitClientIdentity } from "./git-client";
export { connectGitClient } from "./git-client";
