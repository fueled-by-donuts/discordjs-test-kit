import {
  ApplicationCommandType,
  Client,
  ContextMenuCommandBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../../src/index.js";

// The bot: /tag show and /tag list for saved answers, and "Show nickname" in a member's Apps menu.
const tags: Record<string, string> = {
  rules: "Be kind, and no spam.",
  roles: "Pick your roles in #roles.",
  wiki: "https://example.com/wiki",
};

const commands = [
  new SlashCommandBuilder()
    .setName("tag")
    .setDescription("Saved answers")
    .addSubcommand((sub) =>
      sub
        .setName("show")
        .setDescription("Post a saved answer")
        .addStringOption((o) =>
          o
            .setName("name")
            .setDescription("Which one")
            .setRequired(true)
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName("list").setDescription("List the saved answers"),
    )
    .toJSON(),
  new ContextMenuCommandBuilder()
    .setName("Show nickname")
    .setType(ApplicationCommandType.User)
    .toJSON(),
];

function createBot(clientOptions = {}) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isAutocomplete()) {
      const typed = interaction.options.getFocused();
      const names = Object.keys(tags).filter((name) => name.startsWith(typed));
      await interaction.respond(names.map((name) => ({ name, value: name })));
      return;
    }
    if (
      interaction.isUserContextMenuCommand() &&
      interaction.inCachedGuild() &&
      interaction.targetMember
    ) {
      await interaction.reply(interaction.targetMember.displayName);
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    if (interaction.options.getSubcommand() === "list") {
      await interaction.reply({
        content: Object.keys(tags).join(", "),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.deferReply();
    const answer = tags[interaction.options.getString("name", true)];
    await interaction.editReply(answer ?? "There's no such tag.");
  });
  return client;
}

async function startBot() {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const helpChannel = discord.textChannel(server, "help");
  const alice = discord.member(server, "Alice");
  const bob = discord.member(server, "Bob", { nickname: "Bobby" });
  await discord.start(createBot(discord.clientOptions), { commands });
  return { discord, helpChannel, alice, bob };
}

it("posts a saved answer", async () => {
  // Arrange
  const { helpChannel, alice } = await startBot();

  // Act
  const reply = await alice.runCommand(helpChannel, "tag show", {
    name: "rules",
  });

  // Assert
  expect(reply.content).toBe("Be kind, and no spam.");
});

it("lists the saved answers to whoever asked, and nobody else", async () => {
  // Arrange
  const { discord, helpChannel, alice } = await startBot();

  // Act
  const reply = await alice.runCommand(helpChannel, "tag list");

  // Assert
  expect(reply.content).toBe("rules, roles, wiki");
  expect(discord.messages(helpChannel)).toEqual([]);
});

it("suggests the tags that start with what's typed", async () => {
  // Arrange
  const { helpChannel, alice } = await startBot();

  // Act
  const choices = await alice.typeInOption(
    helpChannel,
    "tag show",
    "name",
    "r",
  );

  // Assert
  expect(choices.map((choice) => choice.name)).toEqual(["rules", "roles"]);
});

it("shows a member's nickname from their Apps menu", async () => {
  // Arrange
  const { helpChannel, alice, bob } = await startBot();

  // Act
  const reply = await alice.runUserCommand(helpChannel, "Show nickname", bob);

  // Assert
  expect(reply.content).toBe("Bobby");
});
