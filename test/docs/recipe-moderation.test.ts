import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../../src/index.js";

// The bot: /timeout, for members who can already time people out in the Discord app.
const commands = [
  new SlashCommandBuilder()
    .setName("timeout")
    .setDescription("Time a member out")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((o) =>
      o.setName("member").setDescription("Who").setRequired(true),
    )
    .addIntegerOption((o) =>
      o.setName("minutes").setDescription("How long").setRequired(true),
    )
    .toJSON(),
];

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand() || !interaction.inCachedGuild())
      return;
    const member = interaction.options.getMember("member");
    const minutes = interaction.options.getInteger("minutes", true);
    // Discord gives a bot 3 seconds to answer, so defer before asking it for anything.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await member?.timeout(minutes * 60_000);
      await interaction.editReply(
        `Timed out ${member?.displayName} for ${minutes} minutes.`,
      );
    } catch {
      await interaction.editReply("I can't time out that member.");
    }
  });
  return client;
}

async function startBot(botPermissions = Permission.ModerateMembers) {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const modChannel = discord.textChannel(server, "mods");
  const mod = discord.member(server, "Mod", {
    permissions: Permission.ModerateMembers,
  });
  const alice = discord.member(server, "Alice");
  const client = createBot(discord.clientOptions);
  await discord.start(client, { commands, permissions: botPermissions });
  return { discord, server, modChannel, mod, alice, client };
}

it("times a member out when a moderator asks", async () => {
  const { server, modChannel, mod, alice, client } = await startBot();

  const reply = await mod.runCommand(modChannel, "timeout", {
    member: alice,
    minutes: 10,
  });

  expect(reply.content).toBe("Timed out Alice for 10 minutes.");
  // Ask Discord, through the bot's own client, whether the timeout took.
  const guild = await client.guilds.fetch(server.id);
  const timedOut = await guild.members.fetch({ user: alice.id, force: true });
  expect(timedOut.isCommunicationDisabled()).toBe(true);
});

it("doesn't let a member without Timeout Members run it", async () => {
  const { modChannel, mod, alice } = await startBot();

  await expect(
    alice.runCommand(modChannel, "timeout", { member: mod, minutes: 10 }),
  ).rejects.toThrow(/needs permissions/);
});

it("says so when the bot itself wasn't given Timeout Members", async () => {
  const { modChannel, mod, alice } = await startBot(Permission.SendMessages);

  const reply = await mod.runCommand(modChannel, "timeout", {
    member: alice,
    minutes: 10,
  });

  expect(reply.content).toBe("I can't time out that member.");
});
