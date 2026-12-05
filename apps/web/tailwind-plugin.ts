import { dirname } from "node:path";
import { compile, Polyfills } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import type { BunPlugin } from "bun";

const tailwindRoot = /@import\s+["']tailwindcss["']/;

const tailwind: BunPlugin = {
  name: "tailwindcss",
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      if (!tailwindRoot.test(source)) return { contents: source, loader: "css" };
      const compiler = await compile(source, {
        base: dirname(path),
        from: path,
        shouldRewriteUrls: true,
        polyfills: Polyfills.None,
        onDependency: () => {},
      });
      const root =
        compiler.root === "none"
          ? []
          : [compiler.root ?? { base: import.meta.dir, pattern: "**/*" }].map((entry) => ({
              ...entry,
              negated: false,
            }));
      const candidates = new Scanner({ sources: [...root, ...compiler.sources] }).scan();
      return { contents: compiler.build(candidates), loader: "css" };
    });
  },
};

export default tailwind;
