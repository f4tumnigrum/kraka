// Names that tests and fixtures outside this package use. The package root also exports
// browserSocketFactory, but the root pulls in the page modules, which need DOM types that the
// Bun-typed test programs do not have. This file only re-exports, one name per line.
export { browserSocketFactory } from "../src/control-socket";
