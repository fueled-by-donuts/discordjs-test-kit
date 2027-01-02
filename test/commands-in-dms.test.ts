import {
  ApplicationCommandType,
  Client,
  Events,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
} from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscord, type Discord } from "../src/index.js";

let discord: Discord;
let client: Client;

beforeEach(async () => {
  discord = await createDiscord();
});

afterEach(async () => {
  await client?.destroy();
});

const commands = [
  { name: "my-data", description: "What the bot knows about you" },
  {
    name: "ban",
    description: "Bans someone",
    contexts: [InteractionContextType.Guild],
  },
  { name: "old-ban", description: "Bans someone", dm_permission: false },
  {
    name: "secret",
    description: "For DMs",
    contexts: [InteractionContextType.BotDM],
  },
  { name: "Keep", type: ApplicationCommandType.Message as const },
  {
    name: "find",
    description: "Finds something",
    options: [
      {
        type: 3 as const,
        name: "what",
        description: "What",
        autocomplete: true,
      },
    ],
  },
];

async function start() {
  const server = discord.guild("Server");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isAutocomplete())
      return interaction.respond([{ name: "a cat", value: "cat" }]);
    if (interaction.isMessageContextMenuCommand())
      return void interaction.reply(
        `kept "${interaction.targetMessage.content}"`,
      );
    if (!interaction.isChatInputCommand()) return;
    await interaction.reply({
      content: [
        interaction.commandName,
        interaction.user.username,
        `dm=${interaction.channel?.isDMBased() ?? "unknown"}`,
        `server=${interaction.guildId}`,
        `member=${interaction.member}`,
        `context=${interaction.context}`,
      ].join(" "),
      flags: MessageFlags.Ephemeral,
    });
  });
  await discord.start(client);
  await client.application!.commands.set(commands as never);
  await client.guilds.cache
    .first()!
    .commands.create({ name: "here", description: "For this server" });
  return { server, general, alice };
}

it("runs a command in a DM, where the bot gets a user and no server", async () => {
  const { alice } = await start();

  const reply = await alice.runCommand("DM", "my-data");

  expect(reply.content).toMatch(
    /^my-data Alice dm=\w+ server=null member=null context=1$/,
  );
});

it("suggests an option's values and runs a message command in a DM", async () => {
  const { alice } = await start();
  const note = alice.dm({ content: "buy milk" });

  expect(await alice.typeInOption("DM", "find", "what", "c")).toEqual([
    { name: "a cat", value: "cat" },
  ]);
  expect((await alice.runMessageCommand("DM", "Keep", note)).content).toBe(
    'kept "buy milk"',
  );
});

// Discord's docs, interactions/application-commands#interaction-contexts.
it("offers a command only where its contexts say", async () => {
  const { general, alice } = await start();

  await expect(alice.runCommand("DM", "ban")).rejects.toThrow(
    "Alice can't use /ban in a DM",
  );
  await expect(alice.runCommand("DM", "old-ban")).rejects.toThrow(
    "Alice can't use /old-ban in a DM",
  );
  await expect(alice.runCommand("DM", "here")).rejects.toThrow(
    "only global commands work in DMs",
  );
  await expect(alice.runCommand(general, "secret")).rejects.toThrow(
    "Alice can't use /secret in a server",
  );
  expect((await alice.runCommand("DM", "secret")).content).toMatch(/^secret/);
});
