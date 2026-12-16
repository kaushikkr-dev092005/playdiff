import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["node_modules", "examples", ".work", "e2e", "dist"],
    environment: "node",
    testTimeout: 30000,
  },
});
