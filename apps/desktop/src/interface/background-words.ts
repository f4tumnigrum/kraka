import { brand, texts, type Language, type Os, type ThreadState } from "@kraka/interface-core";

export interface BackgroundWords {
  readonly running: (count: number) => string;
  readonly waiting: (count: number) => string;
  readonly open: string;
  readonly quit: string;
  readonly state: (state: ThreadState) => string;
  readonly ask: (count: number) => string;
  readonly askDetail: string;
  readonly keep: string;
  readonly stop: string;
  readonly cancel: string;
}

type Phrases = Omit<BackgroundWords, "quit" | "state">;

const phrases: Readonly<Record<Language, Phrases>> = {
  en: {
    running: (count) =>
      count === 1 ? "1 conversation running" : `${String(count)} conversations running`,
    waiting: (count) => `${String(count)} waiting for you`,
    open: `Open ${brand.name}`,
    ask: (count) =>
      count === 1
        ? "1 conversation is still running"
        : `${String(count)} conversations are still running`,
    askDetail: `They can keep running in the background after ${brand.name} quits, or stop now. ${brand.name} remembers your choice.`,
    keep: "Keep Running in Background",
    stop: "Stop Them and Quit",
    cancel: "Cancel",
  },
  zh: {
    running: (count) => `${String(count)} 个对话在运行`,
    waiting: (count) => `${String(count)} 个在等你`,
    open: `打开 ${brand.name}`,
    ask: (count) => `还有 ${String(count)} 个对话在运行`,
    askDetail: `${brand.name} 退出后它们可以在后台继续运行，也可以现在停下。${brand.name} 会记住你的选择。`,
    keep: "在后台继续运行",
    stop: "停下并退出",
    cancel: "取消",
  },
};

export function backgroundWords(language: Language, os: Os): BackgroundWords {
  const text = texts[language];
  return {
    ...phrases[language],
    quit: text.menu(os).quit(brand.name),
    state: (state) => text.threads.states[state],
  };
}
