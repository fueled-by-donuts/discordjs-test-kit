import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../../src/index.js";

// The bot: /dig shows two rows of three tiles that look the same. The treasure is under one of them.
const commands = [
  new SlashCommandBuilder()
    .setName("dig")
    .setDescription("Dig for treasure")
    .toJSON(),
];
const treasure = "2-3";

const row = (y: number) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    [1, 2, 3].map((x) =>
      new ButtonBuilder()
        .setCustomId(`${y}-${x}`)
        .setEmoji("🟫")
        .setStyle(ButtonStyle.Secondary),
    ),
  );

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand())
      await interaction.reply({
        content: "Dig somewhere",
        components: [row(1), row(2)],
      });
    else if (interaction.isButton())
      await interaction.reply(
        interaction.customId === treasure ? "You found it!" : "Just dirt.",
      );
  });
  return client;
}

it("finds the treasure under the last tile", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const beach = discord.textChannel(server, "beach");
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions), { commands });
  const board = await alice.runCommand(beach, "dig");

  // Act
  const reply = await alice.click(board, { row: 2, column: 3 });

  // Assert
  expect(reply.content).toBe("You found it!");
});
