#!/usr/bin/env node
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { constants, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PermissionFlagsBits as Permission } from "discord-api-types/v10";
import {
  readRecords,
  RECORDS,
  WITHHELD,
  type Problem,
  type TestRecord,
} from "./internal/permission-check.js";

const USAGE = `Usage: discordjs-test-kit check-permissions [vitest arguments]
       discordjs-test-kit instructions

check-permissions runs your tests once with every permission they give the bot, then once without
each of them, and reports the tests where the bot then crashes or leaves a member without an answer.

  npx discordjs-test-kit check-permissions
  npx discordjs-test-kit check-permissions tests/moderation --project=bot

Exits with 1 when it finds something, 2 when it can't check.

instructions prints the guide to writing a bot's tests: how to set up the bot, how to do each
action, what to test and how to read the errors.

For agents: read the instructions first, they match the installed version. Neither command asks
for input.`;

/** What only a person uses: losing one changes nothing a bot does. */
const FOR_PEOPLE =
  Permission.UseApplicationCommands |
  Permission.UseExternalApps |
  Permission.UseEmbeddedActivities |
  Permission.Stream |
  Permission.UseVAD |
  Permission.ViewGuildInsights |
  Permission.ViewCreatorMonetizationAnalytics;

/** Each permission by its name in Discord's settings, where discord.js calls it something else. */
const SETTINGS_NAMES: Partial<Record<keyof typeof Permission, string>> = {
  CreateInstantInvite: "Create Invite",
  ManageGuild: "Manage Server",
  ManageGuildExpressions: "Manage Expressions",
  CreateGuildExpressions: "Create Expressions",
  ModerateMembers: "Timeout Members",
  MentionEveryone: "Mention Everyone",
  SendTTSMessages: "Send TTS Messages",
};

interface Named {
  name: string;
  bit: bigint;
}

/** The permissions to take away, one a run: those granted, or all of them for an administrator. */
function toWithhold(records: TestRecord[]): Named[] {
  const granted = records.reduce((all, r) => all | BigInt(r.granted), 0n);
  const all = (granted & Permission.Administrator) !== 0n;
  const byBit = new Map<bigint, string>();
  // discord.js lists an old name of a bit before the current one.
  for (const [flag, bit] of Object.entries(Permission))
    if (bit !== Permission.Administrator && !(bit & FOR_PEOPLE))
      byBit.set(
        bit,
        SETTINGS_NAMES[flag as keyof typeof Permission] ??
          flag.replaceAll(/(?<=[a-z])(?=[A-Z])/g, " "),
      );
  return [...byBit]
    .filter(([bit]) => all || (granted & bit) !== 0n)
    .map(([bit, name]) => ({ bit, name }));
}

/** The project's own vitest, not one that might sit next to the kit. */
function findVitest(): string {
  const manifest = createRequire(join(process.cwd(), "package.json")).resolve(
    "vitest/package.json",
  );
  const { bin } = JSON.parse(readFileSync(manifest, "utf8")) as {
    bin: { vitest: string };
  };
  return join(dirname(manifest), bin.vitest);
}

/**
 * What the project's config may set that would spoil a run: stopping at the first failed test, running one
 * again, writing snapshots or a report from tests that fail on purpose.
 */
const OVERRIDES = {
  "--bail": "0",
  "--retry": "0",
  "--update": "none",
  "--reporter": "default",
  "--coverage.enabled": "false",
};

let child: ChildProcess | undefined;
let stoppedBy: NodeJS.Signals | undefined;
// Stopped by a CI's time limit or Ctrl-C: vitest must stop too, and its folder go.
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stoppedBy = signal;
    child?.kill(signal);
  });

/** One run of the tests, with the records they left and what vitest printed. */
async function runTests(vitest: string, args: string[], withheld?: bigint) {
  const folder = mkdtempSync(join(tmpdir(), "discordjs-test-kit-"));
  const overrides = Object.entries(OVERRIDES)
    .filter(([name]) => !args.some((arg) => arg.split("=")[0] === name))
    .map(([name, value]) => `${name}=${value}`);
  try {
    child = spawn(process.execPath, [vitest, "run", ...overrides, ...args], {
      env: {
        ...process.env,
        [RECORDS]: folder,
        [WITHHELD]: withheld === undefined ? "" : String(withheld),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout!.on("data", (chunk: Buffer) => (output += String(chunk)));
    child.stderr!.on("data", (chunk: Buffer) => (output += String(chunk)));
    const code = await new Promise<number | null>((resolve, reject) => {
      child!.on("error", reject);
      child!.on("close", resolve);
    });
    return { code, output, records: readRecords(folder) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
    if (stoppedBy) process.exit(128 + constants.signals[stoppedBy]);
  }
}

/** A problem as it reads in every run: ids differ from one to the next. */
const sameProblem = (test: string, { what }: Problem) =>
  `${test}\n${what.replaceAll(/\d{5,}/g, "…")}`;

/** The problems the tests have without `permission` only, each with the tests that hit it. */
function newProblems(before: Set<string>, records: TestRecord[]) {
  const found = new Map<string, { problem: Problem; tests: Set<string> }>();
  for (const { test, problems } of records)
    for (const problem of problems) {
      if (before.has(sameProblem(test, problem))) continue;
      const known = found.get(problem.what) ?? { problem, tests: new Set() };
      known.tests.add(test);
      found.set(problem.what, known);
    }
  return [...found.values()];
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
const progress = (line: string) => process.stderr.write(`${line}\n`);

async function checkPermissions(args: string[]): Promise<number> {
  let vitest: string;
  try {
    vitest = findVitest();
  } catch {
    progress(
      "discordjs-test-kit: no vitest in this folder. Run this where your package.json has it",
    );
    return 2;
  }
  progress("Running the tests with every permission…");
  const started = Date.now();
  const first = await runTests(vitest, args);
  if (!first.records.length || first.code === null) {
    progress(first.output);
    progress(
      first.records.length
        ? "discordjs-test-kit: vitest was stopped before the tests ended"
        : "discordjs-test-kit: no test called createDiscord()",
    );
    return 2;
  }
  if (first.code)
    progress(
      "Some tests fail already. What goes wrong in them before a permission is gone isn't reported.",
    );
  const before = new Set(
    first.records.flatMap(({ test, problems }) =>
      problems.map((problem) => sameProblem(test, problem)),
    ),
  );
  const tests = new Set(first.records.map(({ test }) => test));
  const permissions = toWithhold(first.records);
  const minutes = ((Date.now() - started) * permissions.length) / 60_000;
  progress(
    `${count(tests.size, "test")}, ${count(permissions.length, "permission")} to take away: ${minutes < 1 ? "under a minute" : `about ${count(Math.round(minutes), "minute")}`}, longer where tests fail`,
  );

  const report: string[] = [];
  const fine: string[] = [];
  const unchecked: string[] = [];
  let total = 0;
  for (const [i, { name, bit }] of permissions.entries()) {
    const { records, output } = await runTests(vitest, args, bit);
    const problems = newProblems(before, records);
    // A test leaves no record when its process died, or vitest never got to it.
    const ended = new Set(records.map(({ test }) => test));
    const lost = [...tests].filter((test) => !ended.has(test));
    if (lost.length) progress(output);
    progress(
      `[${i + 1}/${permissions.length}] without ${name}: ${
        [
          problems.length && count(problems.length, "problem"),
          lost.length && `${count(lost.length, "test")} never ended`,
        ]
          .filter(Boolean)
          .join(", ") || "fine"
      }`,
    );
    total += problems.length;
    if (lost.length)
      unchecked.push(
        `Not checked without ${name}, as they never ended:`,
        ...lost.map((test) => `  ${test}`),
        "",
      );
    if (!problems.length) {
      if (!lost.length) fine.push(name);
      continue;
    }
    report.push(`Without ${name}:`);
    for (const { problem, tests: hit } of problems)
      report.push(
        `  ${problem.what}`,
        ...(problem.refused ? [`    after ${problem.refused}`] : []),
        ...[...hit].map((test) => `    in ${test}`),
      );
    report.push("");
  }
  report.push(...unchecked);
  if (fine.length) report.push(`Fine without: ${fine.join(", ")}.`);
  report.push(
    total
      ? `Found ${count(total, "problem")}. A bot that tells the member what it lacks has none.`
      : "Found no problems.",
  );
  console.log(`\n${report.join("\n")}`);
  if (total) return 1;
  return unchecked.length ? 2 : 0;
}

/** The skill the package ships, without the frontmatter that only a skill loader reads. */
const instructions = () =>
  readFileSync(
    new URL("../skills/discordjs-test-kit/SKILL.md", import.meta.url),
    "utf8",
  ).replace(/^---\n[\s\S]*?\n---\n+/, "");

const [command, ...given] = process.argv.slice(2);
// Watching, each run would never end.
const args = given.filter((arg) => !/^(-w|--watch(=.*)?)$/.test(arg));
if (command === "check-permissions" && !args.includes("--help")) {
  process.exitCode = await checkPermissions(args);
} else if (command === "instructions" && !args.includes("--help")) {
  process.stdout.write(instructions());
} else {
  const asked = command === "--help" || args.includes("--help");
  (asked ? process.stdout : process.stderr).write(`${USAGE}\n`);
  process.exitCode = asked ? 0 : 2;
}
