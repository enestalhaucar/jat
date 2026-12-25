import os from "node:os";
import path from "node:path";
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
    // No test may read or write the mailbox passwords in the real ~/.config/jat.
    // Nor ask GitHub for a newer version.
    env: { JAT_CONFIG_DIR: path.join(os.tmpdir(), `jat-vitest-config-${process.pid}`), JAT_NO_UPDATE_CHECK: "1" },
    pool: "forks",
    // CLI tests spawn `tsx`; under parallel agents the default 5 s is too short.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
