import { afterAll, beforeAll, expect, it } from "vitest";
import { installProject } from "./fixtures/installed-project.js";
import { run } from "./fixtures/run-inner.js";

let project: string;
let cli: string;
let remove: () => void;
beforeAll(() => {
  ({ project, cli, remove } = installProject("failure-project"));
}, 60_000);
afterAll(() => remove());

it("reports what a bot does badly when Discord fails each kind of request", async () => {
  // Act
  const { code, stdout, stderr } = await run([cli, "check-failures"], {
    cwd: project,
  });

  // Assert
  expect(stderr).toContain("10 tests, 8 kinds of request to fail");
  expect(stderr).not.toContain("fail already");
  const silent = (member: string, command: string) =>
    `  ${member}'s /${command} got no answer: the bot didn't answer within 3s, so Discord shows the user "The application did not respond"`;
  const down = "→ 500 500: Internal Server Error";
  expect(stdout.trim().split("\n")).toEqual([
    "When Discord fails DELETE /guilds/:guildId/members/:userId:",
    silent("My Server-owner", "kick"),
    `    after DELETE /guilds/My Server/members/alice ${down}`,
    "    in bot.test.ts > kicks",
    "",
    "When Discord fails GET /channels/:channelId/messages/pins:",
    // Editing an answer it never sent is logged too, which says the same thing
    silent("alice", "pins"),
    `    after GET /channels/#general/messages/pins ${down}`,
    "    in bot.test.ts > reads the pins",
    "",
    "When Discord fails POST /channels/:channelId/messages:",
    // Not in listens.test.ts, whose bot logs it and goes on. Nor /panel, which breaks on what /setup left
    // undone
    "  the bot crashed: HTTPError: Internal Server Error",
    `    after POST /channels/#general/messages "Be kind" ${down}`,
    "    in bot.test.ts > posts the rules",
    "  the bot crashed: HTTPError: Internal Server Error",
    `    after POST /channels/#general/messages "Read the rules" ${down}`,
    "    in bot.test.ts > posts the rules",
    "",
    "When Discord fails PUT /channels/:channelId/messages/:messageId/reactions/:emoji/@me:",
    "  the bot crashed: HTTPError: Internal Server Error (bot.ts:110:39)",
    `    after PUT /channels/#general/messages/"!react"/reactions/👍/@me ${down}`,
    "    in bot.test.ts > reacts",
    // An `error` event without a listener is thrown, which unhandledRejection doesn't hear
    "    in listens.test.ts > posts the rules, then reacts",
    "",
    // /ban says what went wrong, /topic tries again, and a bot can't answer when its answer fails
    "Fine when Discord fails: PATCH /channels/:channelId, PATCH /webhooks/:webhookId/:token/messages/:messageId, POST /interactions/:id/:token/callback, PUT /guilds/:guildId/bans/:userId.",
    "Found 5 problems. A bot that catches the error and tells the member has none.",
  ]);
  expect(code).toBe(1);
}, 180_000);
