import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../..", import.meta.url));

/** The installed vitest's command, so CI's oldest-version job runs these on the oldest one. */
export const vitest = join(
  dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
  "vitest.mjs",
);

/** Runs a command to its end, whatever it exits with. */
export const run = (
  args: string[],
  { cwd = root, env = {} }: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      args,
      {
        cwd,
        // Vitest colours its output on GitHub Actions, and marks its workers with VITEST.
        env: { ...process.env, NO_COLOR: "1", VITEST: undefined, ...env },
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout, stderr) =>
        resolve({ code: Number(error?.code ?? 0), stdout, stderr }),
    );
  });

interface JsonReport {
  testResults: {
    assertionResults: {
      title: string;
      status: string;
      failureMessages: string[];
    }[];
  }[];
}

/**
 * Runs `test/fixtures/<name>.inner.ts`, whose tests may fail, in its own vitest. Resolves with each test's errors by
 * its name (none when it passed), and with what the run printed.
 */
export async function runInner(name: string) {
  const dir = mkdtempSync(join(tmpdir(), "kit-inner-"));
  const report = join(dir, "report.json");
  const { stdout, stderr } = await run([
    vitest,
    "run",
    "--config",
    "test/fixtures/inner.config.ts",
    "--reporter=default",
    "--reporter=json",
    `--outputFile.json=${report}`,
    name,
  ]);
  const results = (
    JSON.parse(readFileSync(report, "utf8")) as JsonReport
  ).testResults.flatMap((file) => file.assertionResults);
  rmSync(dir, { recursive: true });
  return {
    errors: Object.fromEntries(
      results.map((test) => [test.title, test.failureMessages]),
    ),
    output: stdout + stderr,
  };
}
