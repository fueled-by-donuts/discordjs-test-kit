import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../../src/index.js";

// The bot: /roles posts a panel; each button toggles a role on the member who presses it.
const commands = [
  new SlashCommandBuilder()
    .setName("roles")
    .setDescription("Post the role panel")
    .toJSON(),
];

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.inCachedGuild()) return;
    if (interaction.isChatInputCommand()) {
      const buttons = ["Announcements", "Events"].map((name) =>
        new ButtonBuilder()
          .setCustomId(`role:${name}`)
          .setLabel(name)
          .setStyle(ButtonStyle.Secondary),
      );
      await interaction.reply({
        content: "Pick the pings you want.",
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(buttons),
        ],
      });
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith("role:")) {
      const name = interaction.customId.slice("role:".length);
      const role = interaction.guild.roles.cache.find((r) => r.name === name);
      if (!role) return;
      // Discord gives a bot 3 seconds to answer, so defer before asking it for anything.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const has = interaction.member.roles.cache.has(role.id);
      if (has) await interaction.member.roles.remove(role);
      else await interaction.member.roles.add(role);
      await interaction.editReply(has ? `Removed ${name}.` : `Added ${name}.`);
    }
  });
  return client;
}

it("gives a member the role they press, and takes it back on a second press", async () => {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const rolesChannel = discord.textChannel(server, "roles");
  const announcements = discord.role(server, "Announcements");
  discord.role(server, "Events");
  const alice = discord.member(server, "Alice");
  const client = createBot(discord.clientOptions);
  // Manage Roles, and roles made before start sit below the bot's own.
  await discord.start(client, {
    commands,
    permissions: Permission.ManageRoles,
  });
  const panel = await discord.owner(server).runCommand(rolesChannel, "roles");

  const added = await alice.click(panel, "Announcements");

  expect(added.content).toBe("Added Announcements.");
  const guild = await client.guilds.fetch(server.id);
  const aliceNow = await guild.members.fetch({ user: alice.id, force: true });
  expect(aliceNow.roles.cache.has(announcements.id)).toBe(true);

  const removed = await alice.click(panel, "Announcements");

  expect(removed.content).toBe("Removed Announcements.");
});
