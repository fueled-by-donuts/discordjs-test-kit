import {
  Client,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../../src/index.js";

// The bot: it runs as many shards as Discord recommends, and /shard says which one a server is on,
// for its support team.
const commands = [
  new SlashCommandBuilder()
    .setName("shard")
    .setDescription("Say which shard this server is on")
    .toJSON(),
];

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    shards: "auto",
    ...clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand() || !interaction.inCachedGuild())
      return;
    const { shardId } = interaction.guild;
    const servers = client.guilds.cache.filter((g) => g.shardId === shardId);
    await interaction.reply(
      `Shard ${shardId + 1} of ${client.ws.shards.size}, with ${servers.size} of ${client.guilds.cache.size} servers.`,
    );
  });
  return client;
}

it("tells each server its own shard", async () => {
  const discord = await createDiscord({ shards: 2 });
  const first = discord.guild("First", { shard: 0 });
  const second = discord.guild("Second", { shard: 1 });
  const third = discord.guild("Third", { shard: 1 });
  const firstChannel = discord.textChannel(first, "general");
  const thirdChannel = discord.textChannel(third, "general");
  const alice = discord.member(first, "Alice");
  const bob = discord.member(third, "Bob");
  await discord.start(createBot(discord.clientOptions), { commands });

  const toAlice = await alice.runCommand(firstChannel, "shard");
  const toBob = await bob.runCommand(thirdChannel, "shard");

  expect(toAlice.content).toBe("Shard 1 of 2, with 1 of 3 servers.");
  expect(toBob.content).toBe("Shard 2 of 2, with 2 of 3 servers.");

  discord.kickBot(second);
  await discord.waitForIdle();

  const later = await bob.runCommand(thirdChannel, "shard");
  expect(later.content).toBe("Shard 2 of 2, with 1 of 2 servers.");
});
