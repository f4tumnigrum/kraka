import { createContext, useContext } from "react";
import { type Text, texts } from "@kraka/interface-core";

export const TextContext = createContext<Text>(texts.en);

export function useText(): Text {
  return useContext(TextContext);
}
