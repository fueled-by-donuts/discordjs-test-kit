/**
 * Discord keeps a deferred interaction's token for 15 minutes, so the run waits as long as the bot
 * keeps working, and fails only once it has gone quiet without editing in its reply.
 */
import { expect, it } from "vitest";
import { createDiscord, Permission, respond } from "../src/index.js";
import { commands, createBot } from "./fixtures/deferring-bot.js";

it("waits through a deferred reply for as long as the bot keeps working", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("Titan");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions), {
    commands,
    permissions:
      Permission.SendMessages |
      Permission.AddReactions |
      Permission.ReadMessageHistory,
  });

  // Act
  const reply = await alice.runCommand(general, "poll");

  // Assert
  expect(reply.content).toBe("Poll posted.");
}, 10_000);

it("waits through a deferred reply while discord.js waits out a rate limit", async () => {
  // Arrange: the first post is told to come back in 2.5s, longer than the bot may stay quiet
  const discord = await createDiscord();
  const server = discord.guild("Titan");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions), {
    commands,
    permissions: Permission.SendMessages,
  });
  const recover = discord.answerWith(
    "POST",
    "/channels/:id/messages",
    respond.rateLimited({ retryAfter: 2.5 }),
  );
  setTimeout(recover, 1_000);

  // Act
  const reply = await alice.runCommand(general, "announce");

  // Assert
  expect(reply.content).toBe("Announced.");
  expect(discord.messages(general).map((m) => m.content)).toContain("News!");
}, 10_000);

it("fails a deferred reply once the bot goes quiet without answering", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("Titan");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions), { commands });

  // Act
  const reply = alice.runCommand(general, "forget");

  // Assert
  await expect(reply).rejects.toThrow(
    /the bot deferred, then went quiet for 2s.*Either it never answers, or it waits longer than that on something the kit can't see/,
  );
});
