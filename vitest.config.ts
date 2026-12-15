import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // Each test file sets its own JAT_* env; isolate files so env and DB singletons never leak.
    isolate: true,
    pool: "forks",
    // CLI tests spawn `tsx`; under parallel agents the default 5 s is too short.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
