import { Client, EmbedBuilder, Events, GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../../src/index.js";

// The bot: !help answers with an embed, !say repeats what you type, !export sends a file, and a
// deleted message is noted in #log.
function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...clientOptions,
  });
  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot) return;
    if (message.content === "!help")
      await message.reply({
        embeds: [
          new EmbedBuilder()
            .setTitle("Commands")
            .setDescription("!say, !export"),
        ],
      });
    if (message.content.startsWith("!say "))
      await message.reply({
        content: message.content.slice("!say ".length),
        allowedMentions: { parse: [] },
      });
    if (message.content === "!export")
      await message.reply({
        files: [{ name: "scores.csv", attachment: Buffer.from("Alice,3") }],
      });
  });
  client.on(Events.MessageDelete, async (message) => {
    const log = message.client.channels.cache.find(
      (channel) =>
        channel.isTextBased() && "name" in channel && channel.name === "log",
    );
    if (log?.isSendable())
      await log.send(
        `${message.author?.displayName} deleted: ${message.content}`,
      );
  });
  return client;
}

async function startBot() {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const generalChannel = discord.textChannel(server, "general");
  const logChannel = discord.textChannel(server, "log");
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions), {
    permissions:
      Permission.EmbedLinks |
      Permission.AttachFiles |
      Permission.MentionEveryone,
  });
  return { discord, server, generalChannel, logChannel, alice };
}

it("answers !help with the list of commands", async () => {
  // Arrange
  const { discord, generalChannel, alice } = await startBot();

  // Act
  alice.post(generalChannel, { content: "!help" });

  // Assert
  const help = await discord.waitForMessage(generalChannel, "!export");
  expect(help.embeds[0]?.title).toBe("Commands");
});

it("doesn't answer another bot", async () => {
  // Arrange
  const { discord, server, generalChannel } = await startBot();
  const otherBot = discord.member(server, "Other bot", { bot: true });

  // Act
  otherBot.post(generalChannel, { content: "!help" });
  await discord.waitForIdle();

  // Assert
  expect(discord.messages(generalChannel)).toHaveLength(1);
});

it("doesn't ping everyone when a member makes it say @everyone", async () => {
  // Arrange
  const { discord, generalChannel, alice } = await startBot();

  // Act
  alice.post(generalChannel, { content: "!say hello @everyone" });

  // Assert
  const said = await discord.waitForMessage(generalChannel, "hello");
  expect(said.mention_everyone).toBe(false);
});

it("sends the scores as a file", async () => {
  // Arrange
  const { discord, generalChannel, alice } = await startBot();

  // Act
  alice.post(generalChannel, { content: "!export" });
  await discord.waitForIdle();

  // Assert
  const file = discord.messages(generalChannel).at(-1)?.attachments[0];
  expect(file?.filename).toBe("scores.csv");
  const response = await fetch(file!.url);
  expect(await response.text()).toBe("Alice,3");
});

it("notes a deleted message in #log", async () => {
  // Arrange
  const { discord, generalChannel, logChannel, alice } = await startBot();
  const oops = alice.post(generalChannel, { content: "oops" });

  // Act
  alice.deleteMessage(oops);

  // Assert
  await discord.waitForMessage(logChannel, "Alice deleted: oops");
});
