import { defineConfig } from "vitest/config";

// Runs against a real Umami (UMAMI_LAB_URL), through the BUILT CLI. See scripts/lab/.
export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["test/integration/**/*.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 300_000,
    fileParallelism: false,
  },
});
