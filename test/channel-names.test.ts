/**
 * The names Discord gives channels: a text channel's is rewritten, as each case here was on the test
 * guild (2026-12-31).
 */
import { ChannelType, Client, GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function startBot() {
  const discord = await createDiscord();
  const server = discord.guild("Titan");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(client, { permissions: Permission.ManageChannels });
  return { discord, server, guild: client.guilds.cache.get(server.id)! };
}

it.each([
  ["Alice", "alice"],
  ["My Room", "my-room"],
  ["  a   b  ", "a-b"],
  ["ticket #12 (Alice's)", "ticket-12-alices"],
  ["🎉 Party", "🎉-party"],
  ["👨‍👩‍👧 fam", "👨‍👩‍👧-fam"],
  ["_a_ --- b", "_a_-b"],
  ["a\u200bb\u00adc\td", "abcd"],
  ["日本\u3000語", "日本-語"],
  ["“a” — ·【b】", "“a”-—-·【b】"],
  ["ΑΣ", "ας"],
  ["!!!", "-"],
  [`${"a".repeat(98)}!!!`, "a".repeat(98)],
])("names a text channel %j %j", async (asked, given) => {
  // Arrange
  const { guild } = await startBot();

  // Act
  const channel = await guild.channels.create({ name: asked });

  // Assert
  expect(channel.name).toBe(given);
});

it("rewrites the name when the bot renames a text channel", async () => {
  // Arrange
  const { guild } = await startBot();
  const channel = await guild.channels.create({ name: "ticket-1" });

  // Act
  await channel.setName("Closed: ticket 1");

  // Assert
  expect(channel.name).toBe("closed-ticket-1");
});

it("keeps a voice channel's and a category's name as the bot gives it", async () => {
  // Arrange
  const { guild } = await startBot();

  // Act
  const voice = await guild.channels.create({
    name: "Alice's Room!",
    type: ChannelType.GuildVoice,
  });
  const category = await guild.channels.create({
    name: "Voice Rooms",
    type: ChannelType.GuildCategory,
  });

  // Assert
  expect([voice.name, category.name]).toEqual(["Alice's Room!", "Voice Rooms"]);
});

it("rewrites the names a test and a member give, too", async () => {
  // Arrange
  const { discord, server, guild } = await startBot();

  // Act
  const lobby = discord.textChannel(server, "The Lobby");
  const help = discord.forum(server, "Get Help!");
  const mods = discord.owner(server).createChannel("Mods Only");

  // Assert
  expect([lobby.name, help.name, mods.name]).toEqual([
    "the-lobby",
    "get-help",
    "mods-only",
  ]);
  await expect
    .poll(() => guild.channels.cache.get(mods.id)?.name)
    .toBe("mods-only");
});
