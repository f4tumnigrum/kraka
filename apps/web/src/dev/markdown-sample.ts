import type { Language } from "@kraka/interface-core";
import type { Script } from "./scripts";

const fence = "```";

const zh = `# 排版讲解

这一页把回复里会出现的**每一种排版**都过一遍，方便对照检查。正文是普通段落：一行写满会自动换行，中英文混排时 English words 与汉字之间保持自然的间距，数字 1,024 和单位 ms 也一样。

第二段用来看段间距。行内样式有 **加粗**、*强调*、~~删除~~、==高亮==、\`行内代码\`、下标 H~2~O、上标 x^2^，还有[一个链接](https://example.com/docs/formatting "示例链接")。很长的地址也要能断行：https://example.com/a/very/long/path/that/keeps/going/and/going/until/it/has/to/wrap/somewhere/reasonable。

## 二级标题：列表

无序列表：

- 第一项，只有一行
- 第二项比较长，写到一行放不下的时候应该缩进对齐到文字，而不是对齐到圆点，这样多行的条目读起来才整齐
  - 嵌套的子项
  - 另一个子项，带 \`代码\`
    - 第三层
- 第三项

有序列表：

1. 先读配置
2. 再打开存储，这一步最慢
   1. 完整性检查
   2. 载入快照
3. 最后渲染第一帧

任务列表：

- [x] 定位慢在哪里
- [x] 改成只在异常退出后做完整检查
- [ ] 补一条回归测试

### 三级标题：引用与提示

> 引用用来转述别人的话或文档原文。它可以有多段。
>
> 这是引用里的第二段，里面也可以有 \`代码\` 和**加粗**。

> [!NOTE]
> 备注：补充一个不影响主线的信息。

> [!TIP] 小技巧
> 提示可以带自己的标题。

> [!WARNING]
> 警告：这一步会改写磁盘上的文件，先确认已经备份。

> [!CAUTION]
> 危险：\`rm -rf\` 之前先看清路径。

> [!DETAILS] 展开看推导过程
> 折叠起来的内容，点开才显示。里面可以放任何块，例如列表：
>
> - 冷启动 412 ms
> - 热启动 97 ms

#### 四级标题：代码

行内代码像 \`const ready = await store.open()\` 这样。代码块带语言：

${fence}ts
export async function open(path: string, options: OpenOptions = {}): Promise<Store> {
  const started = performance.now();
  const store = await Store.load(path, { integrity: options.afterCrash ? "full" : "quick" });
  log.debug("store opened", { ms: Math.round(performance.now() - started) });
  return store;
}
${fence}

命令行：

${fence}bash
cargo test --test limiter -- --nocapture
${fence}

没有标注语言的代码块，以及一行很长的情况：

${fence}
2026-12-02T11:40:03.120Z INFO  startup: config=28ms store=97ms snapshot=148ms first_frame=64ms total=337ms (was 677ms, -50%)
${fence}

## 表格

| 阶段 | 之前 | 之后 | 变化 |
| :--- | ---: | ---: | :---: |
| 读取配置 | 28 ms | 28 ms | 0% |
| 打开存储 | 412 ms | 97 ms | **−76%** |
| 第一份快照 | 151 ms | 148 ms | −2% |
| 首帧渲染 | 64 ms | 61 ms | −5% |

单元格里可以有 \`代码\`、[链接](https://example.com) 和比较长的说明文字。

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| \`integrity\` | \`"quick"\` | 每次打开都跑的快速检查；异常退出后自动换成完整检查 |
| \`snapshot.interval\` | \`30s\` | 两次快照之间的最短间隔 |

---

## 其他

术语表：

冷启动
: 进程从未运行过，或缓存已被清空时的启动。

热启动
: 进程刚退出不久再次启动，系统缓存还在。

脚注用来放出处[^1]，同一个脚注可以引用两次[^1]，也可以有第二个[^2]。

键盘按键写成 <kbd>⌘</kbd> + <kbd>K</kbd>，换行可以用反斜杠\\
强制断开。表情 :rocket: 也应当正常显示。

[^1]: 数据来自十次冷启动的中位数。
[^2]: 完整的跟踪记录在 \`docs/startup-trace.md\`。
`;

const en = `# Formatting walkthrough

This page runs through **every kind of formatting** a reply can contain, so each one can be checked. Body text is an ordinary paragraph that wraps when it runs out of room, with numbers such as 1,024 and units such as ms set inline.

A second paragraph shows paragraph spacing. Inline styles are **strong**, *emphasis*, ~~struck~~, ==highlighted==, \`inline code\`, subscript H~2~O, superscript x^2^, and [a link](https://example.com/docs/formatting "Example link"). A very long address has to break somewhere: https://example.com/a/very/long/path/that/keeps/going/and/going/until/it/has/to/wrap/somewhere/reasonable.

## Second level: lists

Unordered:

- First item, one line
- A second item that is long enough to wrap, which should indent to align with its own text rather than with the bullet so that multi-line items stay tidy
  - A nested item
  - Another, with \`code\`
    - Third level
- Third item

Ordered:

1. Read the configuration
2. Open the store, the slowest step
   1. Integrity check
   2. Load the snapshot
3. Render the first frame

Tasks:

- [x] Find where the time goes
- [x] Run the full check only after a crash
- [ ] Add a regression test

### Third level: quotes and callouts

> A quote relays someone else's words or a document. It can have several paragraphs.
>
> This is the second, with \`code\` and **strong** text.

> [!NOTE]
> A note adds something beside the main line.

> [!TIP] A tip
> Callouts can carry their own title.

> [!WARNING]
> This step rewrites files on disk; confirm the backup first.

> [!CAUTION]
> Read the path before \`rm -rf\`.

> [!DETAILS] Show the derivation
> Folded content that shows when opened. It can hold any block, such as a list:
>
> - Cold start 412 ms
> - Warm start 97 ms

#### Fourth level: code

Inline code looks like \`const ready = await store.open()\`. A block with a language:

${fence}ts
export async function open(path: string, options: OpenOptions = {}): Promise<Store> {
  const started = performance.now();
  const store = await Store.load(path, { integrity: options.afterCrash ? "full" : "quick" });
  log.debug("store opened", { ms: Math.round(performance.now() - started) });
  return store;
}
${fence}

A command:

${fence}bash
cargo test --test limiter -- --nocapture
${fence}

A block with no language, and one very long line:

${fence}
2026-12-02T11:40:03.120Z INFO  startup: config=28ms store=97ms snapshot=148ms first_frame=64ms total=337ms (was 677ms, -50%)
${fence}

## Tables

| Phase | Before | After | Change |
| :--- | ---: | ---: | :---: |
| Read configuration | 28 ms | 28 ms | 0% |
| Open the store | 412 ms | 97 ms | **−76%** |
| First snapshot | 151 ms | 148 ms | −2% |
| First frame | 64 ms | 61 ms | −5% |

Cells can hold \`code\`, [links](https://example.com) and longer explanations.

| Setting | Default | Meaning |
| --- | --- | --- |
| \`integrity\` | \`"quick"\` | The quick check on every open; a full check replaces it after a crash |
| \`snapshot.interval\` | \`30s\` | The shortest time between two snapshots |

---

## Everything else

A glossary:

Cold start
: A start when the process has never run, or its caches were dropped.

Warm start
: A start soon after the process exited, with system caches intact.

Footnotes hold sources[^1], can be cited twice[^1], and there can be a second[^2].

Keys are written <kbd>⌘</kbd> + <kbd>K</kbd>, a backslash forces\\
a line break, and an emoji :rocket: should render normally.

[^1]: The median of ten cold starts.
[^2]: The full trace is in \`docs/startup-trace.md\`.
`;

export function markdownScript(language: Language): Script {
  return language === "zh"
    ? { prompt: "把回复里会出现的排版都演示一遍。", beats: [{ do: "say", text: zh }] }
    : {
        prompt: "Show every kind of formatting a reply can contain.",
        beats: [{ do: "say", text: en }],
      };
}
