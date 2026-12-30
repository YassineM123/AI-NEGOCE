import { defineConfig } from "vitest/config"
import { resolveQaDatasetDir } from "./tests/qa/support/canonical-dataset.ts"

export default defineConfig({
  test: {
    include: ["server/**/*.test.ts", "tests/qa/**/*.test.ts"],
    exclude: ["tests/e2e/**", "node_modules/**", "dist/**"],
    fileParallelism: false,
    // Dataset-backed suites compare against an oracle pinned to the canonical dataset.
    env: { QA_DATASET_DIR: resolveQaDatasetDir() },
  },
})
