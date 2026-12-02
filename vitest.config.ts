import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The library's own tests, and those of scripts/ (tests/scripts). The
    // examples have their own runners.
    include: ["tests/**/*.test.ts"],
    coverage: {
      include: ["src/**/*.ts"],
    },
  },
});
