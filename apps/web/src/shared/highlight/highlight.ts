import { Highlighter } from "./client";
import { connect } from "./connect";

export { CodeSession, Highlighter, type Packed } from "./client";
export { languageOf } from "./languages";
export { tokenKinds, type TokenKind } from "./highlight-theme";

export const highlighter = new Highlighter(connect);
