declare module "markdown-it-abbr" {
  import type { MarkdownIt } from "markdown-it";
  export default function abbr(md: MarkdownIt): void;
}

declare module "markdown-it-container" {
  import type { MarkdownIt, Token } from "markdown-it";
  export interface ContainerOptions {
    readonly marker?: string;
    readonly validate?: (params: string, markup: string) => boolean;
    readonly render?: (tokens: Token[], index: number) => string;
  }
  export default function container(md: MarkdownIt, name: string, options?: ContainerOptions): void;
}

declare module "markdown-it-deflist" {
  import type { MarkdownIt } from "markdown-it";
  export default function deflist(md: MarkdownIt): void;
}

declare module "markdown-it-emoji" {
  import type { MarkdownIt } from "markdown-it";
  export interface EmojiOptions {
    readonly defs?: Readonly<Record<string, string>>;
    readonly shortcuts?: Readonly<Record<string, string | readonly string[]>>;
    readonly enabled?: readonly string[];
  }
  export function full(md: MarkdownIt, options?: EmojiOptions): void;
}

declare module "markdown-it-footnote" {
  import type { MarkdownIt } from "markdown-it";
  export default function footnote(md: MarkdownIt): void;
}

declare module "markdown-it-mark" {
  import type { MarkdownIt } from "markdown-it";
  export default function mark(md: MarkdownIt): void;
}

declare module "markdown-it-sub" {
  import type { MarkdownIt } from "markdown-it";
  export default function sub(md: MarkdownIt): void;
}

declare module "markdown-it-sup" {
  import type { MarkdownIt } from "markdown-it";
  export default function sup(md: MarkdownIt): void;
}
