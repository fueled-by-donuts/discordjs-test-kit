import { expect, it } from "vitest";
import { runInner } from "./fixtures/run-inner.js";

const TITLE =
  "discordjs-test-kit: what happened in this test, in seconds since createDiscord()";

/** What `test` printed after the title, with its times and column widths taken out. */
function logOf(output: string, test: string) {
  const printed = output.split(`stderr | test/fixtures/journal.inner.ts > `);
  const own = printed.filter((block) => block.startsWith(`${test}\n${TITLE}`));
  expect(own).toHaveLength(1);
  return own[0]!
    .split("\n\n")[0]!
    .split("\n")
    .slice(2)
    .map((line) => line.replace(/^ *\d+\.\d{3} +(\S+) +/, "$1: "));
}

it("prints what happened once, for a test that failed", async () => {
  // Act
  const { errors, output } = await runInner("journal");

  // Assert
  expect(logOf(output, "fails an assertion")).toEqual([
    "discord: start({ commands: 14 })",
    "bot: GET /gateway/bot → 200",
    "event: ready",
    "event: guildCreate My Server",
    expect.stringMatching(
      /^bot: PUT \/applications\/bot\/commands echo, slow, .*… → 200$/,
    ),
    'alice: runCommand(#general, "panel")',
    "event: interactionCreate /panel from alice in #general",
    `bot: POST /interactions/:id/:token/callback reply "count 0" for alice's /panel → 204`,
    'event: messageCreate "count 0" from bot in #general',
    'alice: click("count 0", "+1")',
    'event: interactionCreate button "+1" from alice in #general',
    `bot: POST /interactions/:id/:token/callback update "count 1" for alice's button "+1" → 204`,
    'event: messageUpdate "count 1" from bot in #general',
    'discord: deny(#general, "bot", SendMessages)',
    "event: channelUpdate #general",
    'alice: runCommand(#general, "announce", { channel: #general })',
    "event: interactionCreate /announce from alice in #general",
    "bot: POST /interactions/:id/:token/callback defer the reply for alice's /announce → 204",
    'bot: POST /channels/#general/messages "📣 announcement" → 403 50013 Missing Permissions',
    `bot: PATCH /webhooks/bot/:token/messages/@original "failed: 50013" for alice's /announce → 200`,
  ]);

  // A test that fails only once it's over prints its log too
  expect(logOf(output, "fails on a request the kit doesn't model")).toContain(
    "bot: GET /users/1/application-identities/1 → 404 discordjs-test-kit: no handler for GET /users/1/application-identities/1",
  );
  const crashed = logOf(output, "fails on a crash, with a token in it");
  expect(crashed.at(-1)).toMatch(
    /^crash: Error: bad token <token>, or <token> \(test\/fixtures\/journal\.inner\.ts:\d+:\d+\)$/,
  );
  expect(crashed).toContain('bot: POST /webhooks/logs/:token "hooked" → 200');
  // Taken out before the text is cut, or half of it would show
  expect(crashed).toContain(
    'bot: POST /channels/#general/messages "Log in with this one: <token>" → 200',
  );

  // Logged by the bot, then thrown: one crash, whichever shard it's on
  const onShard = "fails on a crash on the second of two shards";
  const lines = logOf(output, onShard);
  expect(lines.filter((line) => line.startsWith("crash: "))).toEqual([
    expect.stringMatching(/^crash: TypeError: no settings on shard 1 \(/),
  ]);
  expect(lines).toContain(
    'event: messageCreate "hello" from alice in #general',
  );
  expect(errors[onShard]).toEqual([
    expect.stringContaining("TypeError: no settings on shard 1"),
  ]);

  // The last 100 lines
  const long = logOf(output, "does more than a log holds");
  expect(long[0]).toMatch(/^ {2}… \d+ earlier lines left out$/);
  expect(long).toHaveLength(101);
  expect(long.at(-1)).toBe(
    'event: messageCreate "post 229" from alice in #general',
  );

  // Skipped time counts, and what a timer did has the time it was due
  const timers = "fails on crashes in timers, an hour and two after its start";
  expect(errors[timers]).toEqual([
    expect.stringContaining("TypeError: no next reminder"),
    expect.stringContaining("RangeError: no reminder left"),
  ]);
  const steps = logOf(output, timers);
  const skipped = steps.indexOf("discord: skipTime(14400000)");
  expect(steps.slice(skipped + 1)).toEqual([
    'bot: POST /channels/#general/messages "Reminder" → 200',
    'event: messageCreate "Reminder" from bot in #general',
    expect.stringMatching(/^crash: TypeError: no next reminder \(/),
    expect.stringMatching(/^crash: RangeError: no reminder left \(/),
    'bot: POST /channels/#general/messages "Still here" → 200',
    'event: messageCreate "Still here" from bot in #general',
    'alice: post(#general, { content: "thanks" })',
    'event: messageCreate "thanks" from alice in #general',
  ]);
  const hours = output
    .split(`${timers}\n${TITLE}\n`)[1]!
    .split("\n\n")[0]!
    .split("\n")
    .map((line) => Math.floor(Number.parseFloat(line) / 3600));
  expect(hours.slice(skipped)).toEqual([0, 1, 1, 1, 2, 3, 3, 4, 4]);

  // Six logs: none for a test that passed or said it would fail
  expect(output.split(TITLE)).toHaveLength(7);
  expect(errors["fails as it says it does"]).toEqual([]);
  expect(errors["passes"]).toEqual([]);
}, 30_000);
