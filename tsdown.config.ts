import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  // The oldest runtimes the library supports (Node 22, Chrome 122, Firefox
  // 131, Safari 18.4) all run ES2022 syntax. The library calls the Iterator
  // helpers and Promise.withResolvers directly, without fallbacks.
  target: "es2022",
  platform: "neutral",
  outDir: "dist",
  dts: true,
  sourcemap: true,
  minify: true,
  // Checks package.json's exports, types and files against what was built
  publint: true,
  // Checks that TypeScript resolves the types the way consumers import them.
  // The package is ESM only, so CommonJS `require` is not expected to work.
  attw: { profile: "esm-only" },
});
