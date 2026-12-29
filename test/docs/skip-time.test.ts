import {
  Client,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../../src/index.js";

// The bot: /remind sends a DM after the hours you ask for, once a day per member.
const HOUR = 60 * 60_000;

const commands = [
  new SlashCommandBuilder()
    .setName("remind")
    .setDescription("Remind me")
    .addIntegerOption((o) =>
      o.setName("hours").setDescription("In how long").setRequired(true),
    )
    .toJSON(),
];

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...clientOptions,
  });
  const usedAt = new Map<string, number>();
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const { user } = interaction;
    if (Date.now() - (usedAt.get(user.id) ?? 0) < 24 * HOUR) {
      await interaction.reply("One reminder a day.");
      return;
    }
    usedAt.set(user.id, Date.now());
    const hours = interaction.options.getInteger("hours", true);
    setTimeout(() => void user.send("Here's your reminder"), hours * HOUR);
    await interaction.reply(`I'll remind you in ${hours} hours.`);
  });
  return client;
}

it("sends the reminder on time, and takes one a day", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const generalChannel = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions), { commands });
  await alice.runCommand(generalChannel, "remind", { hours: 3 });

  // Act: three hours pass
  await discord.skipTime(3 * HOUR);

  // Assert
  await discord.waitForDM(alice, "Here's your reminder");
  const tooSoon = await alice.runCommand(generalChannel, "remind", {
    hours: 1,
  });
  expect(tooSoon.content).toBe("One reminder a day.");

  // Act: the rest of the day passes
  await discord.skipTime(21 * HOUR);

  // Assert
  const nextDay = await alice.runCommand(generalChannel, "remind", {
    hours: 1,
  });
  expect(nextDay.content).toBe("I'll remind you in 1 hours.");
});
