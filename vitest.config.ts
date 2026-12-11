import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    // A few tests run git (git init, and doctor's git check-ignore), which can take a few hundred ms per call.
    testTimeout: 20_000,
    include: ["test/**/*.test.ts"],
    exclude: ["test/integration/**", "node_modules/**"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts"],
      thresholds: { lines: 90 },
    },
  },
});
