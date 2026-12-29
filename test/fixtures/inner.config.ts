import { defineConfig } from "vitest/config";

// Tests that fail on purpose, run by run-inner.ts. The suite itself doesn't pick them up.
export default defineConfig({
  test: { include: ["test/fixtures/*.inner.ts"] },
});
