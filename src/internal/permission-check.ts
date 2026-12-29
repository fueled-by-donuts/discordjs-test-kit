import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// What `discordjs-test-kit check-permissions` (src/cli.ts) and the kit inside each test tell each
// other: the command names the permission to withhold and a folder, and each test leaves a record there.

/** The folder records go in. Set only while the check runs. */
export const RECORDS = "DISCORDJS_TEST_KIT_RECORDS";
/** The bit of the permission the bot goes without. Not set in the run with all of them. */
export const WITHHELD = "DISCORDJS_TEST_KIT_WITHHELD";

/** A crash, or a member left without an answer. */
export interface Problem {
  what: string;
  /** The last request Discord had refused by then. */
  refused?: string | undefined;
}

/** What one fake Discord saw in one test. */
export interface TestRecord {
  /** The file and the test's full name. */
  test: string;
  /** The permissions the test gave the bot, @everyone's included. */
  granted: string;
  problems: Problem[];
}

/** What the running check asks for, if there is one. */
export function runningCheck() {
  const folder = process.env[RECORDS];
  const withheld = process.env[WITHHELD];
  return folder
    ? { folder, withheld: withheld ? BigInt(withheld) : undefined }
    : undefined;
}

export const writeRecord = (folder: string, record: TestRecord) =>
  writeFileSync(join(folder, `${randomUUID()}.json`), JSON.stringify(record));

/** By test, so the report reads the same each time: the files have random names. */
export const readRecords = (folder: string) =>
  readdirSync(folder)
    .map(
      (file) =>
        JSON.parse(readFileSync(join(folder, file), "utf8")) as TestRecord,
    )
    .sort((a, b) => a.test.localeCompare(b.test));
