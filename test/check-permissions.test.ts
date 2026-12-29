import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { root, run } from "./fixtures/run-inner.js";

const project = mkdtempSync(join(tmpdir(), "kit-project-"));
const modules = join(project, "node_modules");
const cli = join(modules, "discordjs-test-kit/dist/cli.js");

/** A bot's own project, with the kit installed from what `npm pack` makes. */
beforeAll(() => {
  execFileSync("npm", ["pack", "--pack-destination", project], {
    cwd: root,
    stdio: "ignore",
  });
  const tarball = readdirSync(project).find((file) => file.endsWith(".tgz"))!;
  execFileSync("tar", ["-xzf", tarball], { cwd: project });
  mkdirSync(modules);
  cpSync(join(project, "package"), join(modules, "discordjs-test-kit"), {
    recursive: true,
  });
  for (const name of ["vitest", "discord.js", "discord-api-types", "ws"])
    symlinkSync(join(root, "node_modules", name), join(modules, name));
  writeFileSync(join(project, "package.json"), '{ "type": "module" }');
  const source = join(root, "test/fixtures/permission-project");
  cpSync(join(source, "bot.ts"), join(project, "bot.ts"));
  for (const file of ["bot", "dies"])
    writeFileSync(
      join(project, `${file}.test.ts`),
      readFileSync(join(source, `${file}.tests.ts`), "utf8").replace(
        "../../../src/index.js",
        "discordjs-test-kit",
      ),
    );
}, 60_000);
afterAll(() => rmSync(project, { recursive: true }));

it.concurrent("reports what a bot does badly without each permission", async () => {
  // Act
  const { code, stdout, stderr } = await run([cli, "check-permissions"], {
    cwd: project,
  });

  // Assert
  expect(stderr).toContain("5 tests, 10 permissions to take away");
  const refusedPost = (permission: string, error: string, message: string) => [
    `Without ${permission}:`,
    `  the bot crashed: DiscordAPIError[${error}]: ${message} (bot.ts:38:7)`,
    `    after POST /channels/#general/messages "Be kind" → 403 ${error} ${message}`,
    "    in bot.test.ts > posts the rules",
    "",
  ];
  // A timer's crash, an hour after the last action
  const refusedDelete = (error: string, message: string) => [
    `  the bot crashed: DiscordAPIError[${error}]: ${message}`,
    `    after DELETE /channels/#general → 403 ${error} ${message}`,
    "    in bot.test.ts > closes the channel an hour later, then kicks",
    "",
  ];
  // What a dead process leaves unsaid isn't "fine"
  const unchecked = (permission: string) => [
    `Not checked without ${permission}, as they never ended:`,
    "  dies.test.ts > posts at startup",
    "",
  ];
  expect(stdout.trim().split("\n")).toEqual([
    "Without Kick Members:",
    `  My Server-owner's /kick got no answer: the bot didn't answer within 3s, so Discord shows the user "The application did not respond"`,
    "    after DELETE /guilds/My Server/members/alice → 403 50013 Missing Permissions",
    "    in bot.test.ts > closes the channel an hour later, then kicks",
    "    in bot.test.ts > moderation > kicks",
    "",
    "Without Manage Channels:",
    ...refusedDelete("50013", "Missing Permissions"),
    "Without View Channel:",
    ...refusedDelete("50001", "Missing Access").slice(0, -1),
    ...refusedPost("View Channel", "50001", "Missing Access").slice(1),
    ...refusedPost("Send Messages", "50013", "Missing Permissions"),
    ...refusedPost("Embed Links", "50013", "Missing Permissions"),
    ...unchecked("View Channel"),
    ...unchecked("Send Messages"),
    // /ban says what it needs, so it's fine
    "Fine without: Ban Members, Read Message History, Connect, Speak, Send Messages In Threads.",
    "Found 6 problems. A bot that tells the member what it lacks has none.",
  ]);
  expect(code).toBe(1);
}, 180_000);

it.concurrent("exits with 0 when it finds nothing, and passes vitest its arguments", async () => {
  // Act
  const { code, stdout, stderr } = await run(
    // --watch would never end
    [cli, "check-permissions", "-t", "bans", "--watch"],
    { cwd: project },
  );

  // Assert
  expect(stderr).toContain("1 test, 8 permissions to take away");
  expect(stdout).toContain("Found no problems.");
  expect(code).toBe(0);
}, 180_000);

it("exits with 2 when it can't check", async () => {
  // Act
  const none = await run([cli, "check-permissions", "nowhere"], {
    cwd: project,
  });
  const unknown = await run([cli, "check-perms"], { cwd: project });
  const help = await run([cli, "--help"], { cwd: project });

  // Assert
  expect(none.code).toBe(2);
  expect(none.stderr).toContain("no test called createDiscord()");
  expect(unknown.code).toBe(2);
  expect(help.code).toBe(0);
  expect(help.stdout).toBe(unknown.stderr);
}, 60_000);

it("prints the installed version's instructions", async () => {
  // Act
  const { code, stdout } = await run([cli, "instructions"], { cwd: project });

  // Assert
  expect(code).toBe(0);
  expect(stdout).toMatch(/^# Testing a discord\.js bot/);
  expect(stdout).toContain("## Reading errors");
}, 60_000);
