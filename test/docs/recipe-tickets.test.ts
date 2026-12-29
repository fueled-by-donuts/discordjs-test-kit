import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  SlashCommandBuilder,
  type TextChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../../src/index.js";

// The bot: /ticket-panel posts an "Open a ticket" button. A press opens a private thread for the
// member, adds them, and greets them there.
const commands = [
  new SlashCommandBuilder()
    .setName("ticket-panel")
    .setDescription("Post the support panel")
    .toJSON(),
];

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand()) {
      await interaction.reply({
        content: "Need help? Open a ticket.",
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId("open-ticket")
              .setLabel("Open a ticket")
              .setStyle(ButtonStyle.Primary),
          ),
        ],
      });
      return;
    }
    if (interaction.isButton() && interaction.customId === "open-ticket") {
      // Discord gives a bot 3 seconds to answer, so defer before asking it for anything.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const channel = interaction.channel as TextChannel;
      const thread = await channel.threads.create({
        name: `ticket-${interaction.user.username}`,
        type: ChannelType.PrivateThread,
      });
      await thread.members.add(interaction.user.id);
      await thread.send(
        `Hi ${interaction.user.username}, tell us what's wrong.`,
      );
      await interaction.editReply(`Opened ${thread}.`);
    }
  });
  return client;
}

it("opens a private thread for the member who asks for help, and greets them there", async () => {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const supportChannel = discord.textChannel(server, "support");
  const alice = discord.member(server, "Alice");
  await discord.start(createBot(discord.clientOptions), {
    commands,
    // Adding the member to the thread needs Send Messages in Threads, not just Create Private
    // Threads: a bot invited without it fails here, as it would on Discord.
    permissions:
      Permission.CreatePrivateThreads |
      Permission.SendMessagesInThreads |
      Permission.SendMessages,
  });
  const panel = await discord
    .owner(server)
    .runCommand(supportChannel, "ticket-panel");

  const confirmation = await alice.click(panel, "Open a ticket");

  const ticket = await discord.waitForThread(supportChannel, "ticket-Alice");
  expect(confirmation.content).toBe(`Opened <#${ticket.id}>.`);
  await discord.waitForMessage(ticket, "tell us what's wrong");
  // Alice was added, so she can write in her private thread.
  expect(() =>
    alice.post(ticket, { content: "My order never arrived." }),
  ).not.toThrow();
});
