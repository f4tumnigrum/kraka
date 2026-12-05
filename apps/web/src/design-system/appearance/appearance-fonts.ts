import { type BundledFace, familyName, fontFamilies } from "@kraka/interface-core";

type LazyFace = Exclude<BundledFace, "Geist Variable" | "Geist Mono Variable" | "Geist Serif">;
function linkStylesheet(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `/fonts/${file}`;
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener(
      "error",
      () => {
        link.remove();
        reject(new Error(`The font stylesheet ${file} did not load.`));
      },
      { once: true },
    );
    document.head.append(link);
  });
}

function fontsource(...files: readonly string[]): () => Promise<unknown> {
  return () => Promise.all(files.map(linkStylesheet));
}

export function loadBaseFonts(): Promise<unknown> {
  return fontsource(
    "@fontsource-variable/geist/index.css",
    "@fontsource-variable/geist-mono/index.css",
  )();
}

const loaders = {
  "Inter Variable": fontsource("@fontsource-variable/inter/index.css"),
  "Montserrat Variable": fontsource("@fontsource-variable/montserrat/index.css"),
  "DM Sans Variable": fontsource("@fontsource-variable/dm-sans/index.css"),
  "Plus Jakarta Sans Variable": fontsource("@fontsource-variable/plus-jakarta-sans/index.css"),
  "Outfit Variable": fontsource("@fontsource-variable/outfit/index.css"),
  "Open Sans Variable": fontsource("@fontsource-variable/open-sans/index.css"),
  "Libre Baskerville Variable": fontsource("@fontsource-variable/libre-baskerville/index.css"),
  "Source Code Pro Variable": fontsource("@fontsource-variable/source-code-pro/index.css"),
  "Roboto Variable": fontsource("@fontsource-variable/roboto/index.css"),
  "Quicksand Variable": fontsource("@fontsource-variable/quicksand/index.css"),
  "Oxanium Variable": fontsource("@fontsource-variable/oxanium/index.css"),
  "Merriweather Variable": fontsource("@fontsource-variable/merriweather/index.css"),
  "Lora Variable": fontsource("@fontsource-variable/lora/index.css"),
  "Source Serif 4 Variable": fontsource("@fontsource-variable/source-serif-4/index.css"),
  "Playfair Display Variable": fontsource("@fontsource-variable/playfair-display/index.css"),
  "JetBrains Mono Variable": fontsource("@fontsource-variable/jetbrains-mono/index.css"),
  "Fira Code Variable": fontsource("@fontsource-variable/fira-code/index.css"),
  "Roboto Mono Variable": fontsource("@fontsource-variable/roboto-mono/index.css"),
  Poppins: fontsource(
    "@fontsource/poppins/400.css",
    "@fontsource/poppins/500.css",
    "@fontsource/poppins/600.css",
    "@fontsource/poppins/700.css",
  ),
  "Architects Daughter": fontsource("@fontsource/architects-daughter/index.css"),
  Antic: fontsource("@fontsource/antic/index.css"),
  "Space Mono": fontsource("@fontsource/space-mono/400.css", "@fontsource/space-mono/700.css"),
  "IBM Plex Mono": fontsource(
    "@fontsource/ibm-plex-mono/400.css",
    "@fontsource/ibm-plex-mono/500.css",
    "@fontsource/ibm-plex-mono/600.css",
    "@fontsource/ibm-plex-mono/700.css",
  ),
  "Ubuntu Mono": fontsource("@fontsource/ubuntu-mono/400.css", "@fontsource/ubuntu-mono/700.css"),
} satisfies Record<LazyFace, () => Promise<unknown>>;

const requested = new Set<LazyFace>();

function isLazyFace(name: string): name is LazyFace {
  return Object.hasOwn(loaders, name);
}

export function loadFonts(stacks: readonly string[]): void {
  for (const family of stacks.flatMap(fontFamilies).map(familyName)) {
    if (isLazyFace(family) && !requested.has(family)) {
      requested.add(family);
      loaders[family]().catch(() => {
        requested.delete(family);
      });
    }
  }
}
