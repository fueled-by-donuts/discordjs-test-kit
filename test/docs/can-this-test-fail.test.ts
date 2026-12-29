/** The slow-Discord sample in the skill's "Can this test fail?" section. */
import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission, respond } from "../../src/index.js";

const commands = [
  new SlashCommandBuilder()
    .setName("color")
    .setDescription("Get a color")
    .toJSON(),
];

function createBot(options: object, { defers }: { defers: boolean }) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...options,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand() || !interaction.inCachedGuild())
      return;
    if (defers) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const blue = interaction.guild.roles.cache.find((r) => r.name === "Blue")!;
    await interaction.member.roles.add(blue);
    if (defers) await interaction.editReply("You're blue.");
    // Too late by then: Discord answers 10062, which is what the test is about.
    else await interaction.reply("You're blue.").catch(() => {});
  });
  return client;
}

async function askForAColorOnASlowDiscord({ defers }: { defers: boolean }) {
  const discord = await createDiscord();
  const server = discord.guild("Colors");
  const general = discord.textChannel(server, "general");
  discord.role(server, "Blue");
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions, { defers }), {
    commands,
    permissions: Permission.ManageRoles,
  });
  const recover = discord.answerWith(
    "PUT",
    "/guilds/:guild/members/:member/roles/:role",
    respond.rateLimited({ retryAfter: 4 }),
  );
  setTimeout(recover, 1_000);
  return alice.runCommand(general, "color");
}

it("passes a bot that defers before the slow work", async () => {
  const reply = await askForAColorOnASlowDiscord({ defers: true });

  expect(reply.content).toBe("You're blue.");
}, 10_000);

it("fails a bot that answers after the slow work", async () => {
  const reply = askForAColorOnASlowDiscord({ defers: false });

  await expect(reply).rejects.toThrow("the bot didn't answer within 3s");
}, 10_000);
