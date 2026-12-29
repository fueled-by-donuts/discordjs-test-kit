import {
  ChannelType,
  Client,
  DiscordAPIError,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../../src/index.js";

// The bot: /announce posts in a channel and /promote gives a role. Both are for members with
// Manage Server, and both say so when Discord refuses the bot.
const commands = [
  new SlashCommandBuilder()
    .setName("announce")
    .setDescription("Post an announcement")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((o) =>
      o
        .setName("channel")
        .setDescription("Where")
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true),
    )
    .addStringOption((o) =>
      o.setName("text").setDescription("What to say").setRequired(true),
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName("promote")
    .setDescription("Give a member a role")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addUserOption((o) =>
      o.setName("member").setDescription("Who").setRequired(true),
    )
    .addRoleOption((o) =>
      o.setName("role").setDescription("Which role").setRequired(true),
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
    // Discord gives a bot 3 seconds to answer, so defer before asking it for anything.
    await interaction.deferReply();
    try {
      if (interaction.commandName === "announce") {
        const channel = interaction.options.getChannel("channel", true, [
          ChannelType.GuildText,
        ]);
        await channel.send(interaction.options.getString("text", true));
        await interaction.editReply(`Posted in #${channel.name}.`);
      } else {
        const member = interaction.options.getMember("member");
        const role = interaction.options.getRole("role", true);
        await member?.roles.add(role);
        await interaction.editReply(
          `${member?.displayName} is now ${role.name}.`,
        );
      }
    } catch (error) {
      if (
        !(error instanceof DiscordAPIError) ||
        error.code !== RESTJSONErrorCodes.MissingPermissions
      )
        throw error;
      await interaction.editReply("I'm missing a permission for that.");
    }
  });
  return client;
}

async function startBot() {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const staffChannel = discord.textChannel(server, "staff");
  const newsChannel = discord.textChannel(server, "news");
  const veteran = discord.role(server, "Veteran");
  const admin = discord.member(server, "Admin", {
    permissions: Permission.ManageGuild,
  });
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions), {
    commands,
    permissions: Permission.ManageRoles,
  });
  return { discord, server, staffChannel, newsChannel, veteran, admin, alice };
}

it("announces for an admin", async () => {
  // Arrange
  const { discord, staffChannel, newsChannel, admin } = await startBot();

  // Act
  const reply = await admin.runCommand(staffChannel, "announce", {
    channel: newsChannel,
    text: "We're live!",
  });

  // Assert
  expect(reply.content).toBe("Posted in #news.");
  await discord.waitForMessage(newsChannel, "We're live!");
});

it("doesn't let a member without Manage Server announce", async () => {
  // Arrange
  const { staffChannel, newsChannel, alice } = await startBot();

  // Act
  const attempt = alice.runCommand(staffChannel, "announce", {
    channel: newsChannel,
    text: "Free nitro!",
  });

  // Assert
  await expect(attempt).rejects.toThrow(/needs permissions/);
});

it("lets a member announce once an admin allows them", async () => {
  // Arrange
  const { discord, server, staffChannel, newsChannel, alice } =
    await startBot();
  discord.setCommandPermissions(server, "announce", [
    { target: alice, allow: true },
  ]);

  // Act
  const reply = await alice.runCommand(staffChannel, "announce", {
    channel: newsChannel,
    text: "We're live!",
  });

  // Assert
  expect(reply.content).toBe("Posted in #news.");
});

it("says so when it can't write in the channel", async () => {
  // Arrange
  const { discord, staffChannel, newsChannel, admin } = await startBot();
  discord.deny(newsChannel, "bot", Permission.SendMessages);

  // Act
  const reply = await admin.runCommand(staffChannel, "announce", {
    channel: newsChannel,
    text: "We're live!",
  });

  // Assert
  expect(reply.content).toBe("I'm missing a permission for that.");
});

it("says so when the role is above its own", async () => {
  // Arrange
  const { discord, server, staffChannel, veteran, admin, alice } =
    await startBot();
  discord.owner(server).moveRole(veteran, { above: "bot" });

  // Act
  const reply = await admin.runCommand(staffChannel, "promote", {
    member: alice,
    role: veteran,
  });

  // Assert
  expect(reply.content).toBe("I'm missing a permission for that.");
});
