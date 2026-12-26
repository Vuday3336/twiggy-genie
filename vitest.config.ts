import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    env: { PGLITE_DIR: "memory://", GENIE_MODELS: "none" },
    // Each file boots its own in-memory database with the full dataset. One at a time keeps memory flat,
    // so the suite does not crash workers on a laptop with little free RAM.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
