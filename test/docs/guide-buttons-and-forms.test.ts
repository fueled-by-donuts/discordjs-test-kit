import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../../src/index.js";

// The bot: /raid posts a sign-up panel. Join adds you to the list, the menus pick a role and
// invite friends, Suggest a time opens a form, and Cancel is for whoever ran the command.
const commands = [
  new SlashCommandBuilder()
    .setName("raid")
    .setDescription("Plan a raid")
    .toJSON(),
];

const panel = {
  content: "Raid. Going: nobody yet",
  components: [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("join")
        .setLabel("Join")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("suggest")
        .setLabel("Suggest a time")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("cancel")
        .setLabel("Cancel")
        .setStyle(ButtonStyle.Danger),
    ),
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("role")
        .setPlaceholder("Pick your role")
        .addOptions(
          { label: "Tank", value: "tank" },
          { label: "Healer", value: "healer" },
        ),
    ),
    new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId("invite")
        .setPlaceholder("Invite friends")
        .setMaxValues(5),
    ),
  ],
};

const suggestForm = new ModalBuilder()
  .setCustomId("suggest-form")
  .setTitle("Suggest a time")
  .addLabelComponents(
    new LabelBuilder()
      .setLabel("When")
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId("when")
          .setStyle(TextInputStyle.Short),
      ),
  );

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    const name = interaction.user.displayName;
    if (interaction.isChatInputCommand()) await interaction.reply(panel);
    else if (interaction.isStringSelectMenu())
      await interaction.reply({
        content: `Your role: ${interaction.values[0]}.`,
        flags: MessageFlags.Ephemeral,
      });
    else if (interaction.isUserSelectMenu())
      await interaction.reply(
        `${name} invites ${interaction.users.map((u) => u.displayName).join(" and ")}.`,
      );
    else if (interaction.isModalSubmit())
      await interaction.reply(
        `${name} suggests ${interaction.fields.getTextInputValue("when")}.`,
      );
    else if (interaction.isButton()) {
      if (interaction.customId === "join")
        await interaction.update({ content: `Raid. Going: ${name}` });
      else if (interaction.customId === "suggest")
        await interaction.showModal(suggestForm);
      else if (
        interaction.user.id !== interaction.message.interactionMetadata?.user.id
      )
        await interaction.reply({
          content: "Only the host can cancel.",
          flags: MessageFlags.Ephemeral,
        });
      else
        await interaction.update({ content: "Raid cancelled", components: [] });
    }
  });
  return client;
}

async function startBot() {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const raidsChannel = discord.textChannel(server, "raids");
  const host = discord.member(server, "Host");
  const alice = discord.member(server, "Alice");
  const bob = discord.member(server, "Bob");
  await discord.start(createBot(discord.clientOptions), { commands });
  const raid = await host.runCommand(raidsChannel, "raid");
  return { raid, host, alice, bob };
}

it("adds a member who presses Join to the list", async () => {
  // Arrange
  const { raid, alice } = await startBot();

  // Act
  await alice.click(raid, "Join");

  // Assert
  expect(raid.content).toBe("Raid. Going: Alice");
});

it("refuses to cancel for anyone but the host", async () => {
  // Arrange
  const { raid, alice } = await startBot();

  // Act
  const reply = await alice.click(raid, "Cancel");

  // Assert
  expect(reply.content).toBe("Only the host can cancel.");
  expect(raid.content).toBe("Raid. Going: nobody yet");
});

it("confirms the role a member picks", async () => {
  // Arrange
  const { raid, alice } = await startBot();

  // Act
  const reply = await alice.select(raid, "Healer");

  // Assert
  expect(reply.content).toBe("Your role: healer.");
});

it("invites the members someone picks", async () => {
  // Arrange
  const { raid, host, alice, bob } = await startBot();

  // Act
  const reply = await host.select(raid, [alice, bob]);

  // Assert
  expect(reply.content).toBe("Host invites Alice and Bob.");
});

it("posts the time a member types in the form", async () => {
  // Arrange
  const { raid, alice } = await startBot();

  // Act
  const reply = await alice.click(raid, "Suggest a time", {
    When: "Friday, 8 pm",
  });

  // Assert
  expect(reply.content).toBe("Alice suggests Friday, 8 pm.");
});
