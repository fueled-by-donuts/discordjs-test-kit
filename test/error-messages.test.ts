/** What the kit tells a test's author, where the wrong words would send them to the wrong place. */
import { expect, it } from "vitest";
import { Permission } from "../src/index.js";
import { boot } from "./fixtures/crashing-bot.js";

it("shows the channel's last messages, not its first, when none matches", async () => {
  const { discord, general, alice } = await boot(() => {});
  for (const content of ["1", "2", "3", "4"]) alice.post(general, { content });

  await expect(discord.waitForMessage(general, "pong")).rejects.toThrow(
    'Last 3: "2", "3", "4"',
  );
});

it("names the missing permission, not a timeout that is over", async () => {
  // Arrange
  const { discord, server, general, alice, client } = await boot(
    () => {},
    {},
    Permission.ModerateMembers,
  );
  const member = await client.guilds.cache
    .get(server.id)!
    .members.fetch(alice.id);
  await member.timeout(60_000);
  discord.deny(general, "everyone", Permission.SendMessages);

  // Act
  await discord.skipTime(61_000);

  // Assert
  expect(() => alice.post(general, { content: "hi" })).toThrow(
    "alice can't post in #general: it needs SendMessages",
  );
});

it("logs a request nobody answered yet as such", async () => {
  // Arrange
  const { discord, general, alice } = await boot((message) =>
    message.channel.send("pong"),
  );
  let log = "";
  discord["mock"].use("POST", "/channels/:id/messages", () => {
    log = discord["mock"].journal.print();
    return undefined;
  });

  // Act
  alice.post(general, { content: "ping" });
  await discord.waitForMessage(general, "pong");

  // Assert
  expect(log).toContain('"pong" → no answer yet');
});
