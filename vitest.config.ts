import { defineConfig } from "vitest/config";

// The examples have their own runners. `pnpm test` runs only `lib`: the other
// two are slow, so they run on their own and in CI (`pnpm test:all`).
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "lib",
          // Each operator's and resolver's own tests sit beside it, in
          // src/<operators|resolvers>/<name>/tests/
          include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
          exclude: ["tests/scripts/**", "tests/stress/**"],
        },
      },
      {
        // The tests of scripts/. The force-push guard's build git
        // repositories and run the hook as a process, so they take minutes.
        test: { name: "scripts", include: ["tests/scripts/**/*.test.ts"] },
      },
      {
        // Large datasets and timing-based benchmarks. CI's runners take a few
        // times as long as a laptop, so the limit is a generous one.
        test: {
          name: "perf",
          include: ["tests/stress/**/*.test.ts"],
          testTimeout: 30_000,
        },
      },
    ],
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/tests/**"],
    },
  },
});
