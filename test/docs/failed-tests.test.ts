import { Client, Events, GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../../src/index.js";

// The bot: answers !stats with the member's wins. It forgets the members who have none.
const wins = new Map([["bob", { total: 3 }]]);

function createStatsBot(options: { rest: { api: string } }) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...options,
  });
  client.on(Events.Error, (error) => console.error("bot error:", error));
  client.on(Events.MessageCreate, async (message) => {
    if (message.content !== "!stats") return;
    const { total } = wins.get(message.author.username) as { total: number };
    await message.reply(`${total} wins`);
  });
  return client;
}

it("crashes for a member who never won", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const generalChannel = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  await discord.start(createStatsBot(discord.clientOptions));

  // Act
  alice.post(generalChannel, { content: "!stats" });
  const error = await discord.waitForBotError(/property 'total'/);

  // Assert
  expect(error).toBeInstanceOf(TypeError);
});
