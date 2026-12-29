import {
  ApplicationCommandType,
  Client,
  ContextMenuCommandBuilder,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../../src/index.js";

// The bot: "Report message" in a message's Apps menu opens a form; the report goes to #mod-log.
const commands = [
  new ContextMenuCommandBuilder()
    .setName("Report message")
    .setType(ApplicationCommandType.Message)
    .toJSON(),
];

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isMessageContextMenuCommand()) {
      await interaction.showModal(
        new ModalBuilder()
          .setCustomId(`report:${interaction.targetId}`)
          .setTitle("Report message")
          .addLabelComponents(
            new LabelBuilder()
              .setLabel("Reason")
              .setTextInputComponent(
                new TextInputBuilder()
                  .setCustomId("reason")
                  .setStyle(TextInputStyle.Paragraph),
              ),
          ),
      );
      return;
    }
    if (interaction.isModalSubmit() && interaction.inCachedGuild()) {
      // Discord gives a bot 3 seconds to answer, so defer before asking it for anything.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const messageId = interaction.customId.slice("report:".length);
      const modLog = interaction.guild.channels.cache.find(
        (channel) => channel.name === "mod-log",
      );
      if (modLog?.isTextBased())
        await modLog.send({
          embeds: [
            new EmbedBuilder()
              .setTitle("Message reported")
              .setDescription(interaction.fields.getTextInputValue("reason"))
              .addFields(
                { name: "By", value: `${interaction.user}` },
                { name: "Message", value: messageId },
              ),
          ],
        });
      await interaction.editReply("Thanks, the moderators will look at it.");
    }
  });
  return client;
}

it("sends a member's report, with their reason, to the moderators", async () => {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const generalChannel = discord.textChannel(server, "general");
  const modLogChannel = discord.textChannel(server, "mod-log");
  const alice = discord.member(server, "Alice");
  const bob = discord.member(server, "Bob");
  await discord.start(createBot(discord.clientOptions), {
    commands,
    permissions: Permission.SendMessages | Permission.EmbedLinks,
  });
  const spam = bob.post(generalChannel, { content: "free nitro, click here" });

  // The form's fields are filled by their label, as the last argument.
  const reply = await alice.runMessageCommand(
    generalChannel,
    "Report message",
    spam,
    { Reason: "Scam link" },
  );

  expect(reply.content).toBe("Thanks, the moderators will look at it.");
  const report = await discord.waitForMessage(modLogChannel, "Scam link");
  expect(report.embeds[0]?.title).toBe("Message reported");
  expect(report.embeds[0]?.fields?.[1]?.value).toBe(spam.id);
});
