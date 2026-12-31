/**
 * Numbers and booleans a bot sends as text, which happens when they come from process.env, JSON or a
 * database. What Discord makes of each was seen on the test guild (2026-12-31).
 */
import {
  ApplicationCommandOptionType,
  ChannelType,
  Client,
  GatewayIntentBits,
  Routes,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function startBot() {
  const discord = await createDiscord();
  const server = discord.guild("Titan");
  const general = discord.textChannel(server, "general");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(client, { permissions: Permission.Administrator });
  const guild = client.guilds.cache.get(server.id)!;
  const channel = guild.channels.cache.get(general.id)!;
  if (!channel.isTextBased()) throw new Error("not a text channel");
  return { discord, server, general, client, guild, channel };
}

const notInt = (path: string[], value: string, type = "int") => {
  const errors = [
    { code: "NUMBER_TYPE_COERCE", message: `Value "${value}" is not ${type}.` },
  ];
  return [...path, "_errors"].reduceRight<unknown>(
    (inner, key) => ({ [key]: inner }),
    errors,
  );
};

it.each(["#ff0000", "0xff", "red"])(
  "refuses an embed whose color is %j",
  async (color) => {
    // Arrange
    const { channel } = await startBot();

    // Act
    const sent = channel.send({
      embeds: [{ title: "Hello", color: color as never }],
    });

    // Assert
    await expect(sent).rejects.toMatchObject({
      code: 50035,
      rawError: { errors: notInt(["embeds", "0", "color"], color) },
    });
  },
);

it("reads an embed's color and an inline field sent as text", async () => {
  // Arrange
  const { channel } = await startBot();

  // Act
  const message = await channel.send({
    embeds: [
      {
        title: "Hello",
        color: "255" as never,
        fields: [{ name: "a", value: "b", inline: "true" as never }],
      },
    ],
  });

  // Assert
  expect(message.embeds[0]!.toJSON()).toMatchObject({
    color: 255,
    fields: [{ name: "a", value: "b", inline: true }],
  });
});

it('lets a member click a button the bot sent as disabled: "false"', async () => {
  // Arrange
  const { discord, server, general, client } = await startBot();
  const alice = discord.member(server, "Alice");
  client.on("interactionCreate", async (interaction) => {
    if (interaction.isButton()) await interaction.reply("Clicked");
  });
  await client.rest.post(Routes.channelMessages(general.id), {
    body: {
      content: "Click",
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: "1",
              label: "Go",
              custom_id: "go",
              disabled: "false",
            },
          ],
        },
      ],
    },
  });

  // Act
  const reply = await alice.click(discord.messages(general)[0]!, "Go");

  // Assert
  expect(reply.content).toBe("Clicked");
});

it("reads a channel's settings sent as text", async () => {
  // Arrange
  const { client, guild } = await startBot();

  // Act
  const created = (await client.rest.post(Routes.guildChannels(guild.id), {
    body: { name: "Room", type: "2", bitrate: "64000", user_limit: "5" },
  })) as object;

  // Assert
  expect(created).toMatchObject({
    type: ChannelType.GuildVoice,
    bitrate: 64_000,
    user_limit: 5,
  });
});

it.each([
  ["5", 5],
  [5.5, 5],
])("sets a slowmode of %j as %j", async (asked, set) => {
  // Arrange
  const { guild, general } = await startBot();

  // Act
  const channel = await guild.channels.edit(general.id, {
    rateLimitPerUser: asked as number,
  });

  // Assert
  expect(channel).toMatchObject({ rateLimitPerUser: set });
});

it.each(["5.0", "abc", ""])("refuses a slowmode of %j", async (asked) => {
  // Arrange
  const { guild, general } = await startBot();

  // Act
  const edited = guild.channels.edit(general.id, {
    rateLimitPerUser: asked as never,
  });

  // Assert
  await expect(edited).rejects.toMatchObject({
    rawError: { errors: notInt(["rate_limit_per_user"], asked) },
  });
});

it("reads a role's color and whether it's shown apart sent as text", async () => {
  // Arrange
  const { client, guild } = await startBot();

  // Act
  const role = await client.rest.post(Routes.guildRoles(guild.id), {
    body: { name: "Red", color: "255", hoist: "true", mentionable: "false" },
  });

  // Assert
  expect(role).toMatchObject({ color: 255, hoist: true, mentionable: false });
});

it("refuses message flags that aren't a number", async () => {
  // Arrange
  const { client, general } = await startBot();

  // Act
  const sent = client.rest.post(Routes.channelMessages(general.id), {
    body: { content: "Hello", flags: "x" },
  });

  // Assert
  await expect(sent).rejects.toMatchObject({
    rawError: { errors: notInt(["flags"], "x", "long") },
  });
});

it("reads a command's limits and channel types sent as text", async () => {
  // Arrange
  const { discord, server, general, client } = await startBot();
  const alice = discord.member(server, "Alice");
  client.on("interactionCreate", async (interaction) => {
    if (interaction.isChatInputCommand())
      await interaction.reply(`In ${interaction.options.getChannel("where")}`);
  });
  await client.rest.put(Routes.applicationCommands(client.application!.id), {
    body: [
      {
        name: "setup",
        description: "Set up",
        options: [
          {
            type: ApplicationCommandOptionType.Channel,
            name: "where",
            description: "Where",
            required: "true",
            channel_types: ["0"],
          },
        ],
      },
    ],
  });

  // Act
  const reply = await alice.runCommand(general, "setup", { where: general });

  // Assert
  expect(reply.content).toBe(`In <#${general.id}>`);
});

it("refuses a command's channel types that Discord doesn't have", async () => {
  // Arrange
  const { client } = await startBot();
  const register = (channel_types: unknown) =>
    client.rest.put(Routes.applicationCommands(client.application!.id), {
      body: [
        {
          name: "setup",
          description: "Set up",
          options: [
            { type: 7, name: "where", description: "Where", channel_types },
          ],
        },
      ],
    });

  // Act
  const unknown = register([0, 99]);
  const alone = register(0);

  // Assert
  await expect(unknown).rejects.toThrow(
    'Value "99" is not a valid enum value.',
  );
  await expect(alone).rejects.toThrow(
    "Only iterables may be used in a SetType",
  );
});

it("sets how long a text channel's new threads stay open", async () => {
  // Arrange
  const { guild, general } = await startBot();

  // Act
  const channel = await guild.channels.edit(general.id, {
    defaultAutoArchiveDuration: 60,
    defaultThreadRateLimitPerUser: 10,
  });

  // Assert
  expect(channel).toMatchObject({
    defaultAutoArchiveDuration: 60,
    defaultThreadRateLimitPerUser: 10,
  });
});

it.each([
  [{ a: 1, b: null }, "{'a': 1, 'b': None}"],
  [["it's", true], `["it's", True]`],
])("refuses %j where a text goes", async (value, shown) => {
  // Arrange
  const { channel, guild } = await startBot();
  const text = value as never;
  const refusal = `Could not interpret "${shown}" as string.`;

  // Act
  const answers = await Promise.allSettled([
    channel.send({ embeds: [{ title: "Rules", description: text }] }),
    channel.send({ embeds: [{ fields: [{ name: "Rank", value: text }] }] }),
    channel.send({
      components: [
        {
          type: 1,
          components: [{ type: 2, style: 1, label: text, custom_id: "a" }],
        },
      ],
    }),
    guild.roles.create({ name: text }),
  ]);

  // Assert
  for (const answer of answers)
    expect(answer).toMatchObject({
      status: "rejected",
      reason: { message: expect.stringContaining(refusal) },
    });
});

it('reads true as the text "True"', async () => {
  // Arrange
  const { channel } = await startBot();

  // Act
  const message = await channel.send({
    embeds: [
      { title: "Setup", fields: [{ name: "On", value: true as never }] },
    ],
  });

  // Assert
  expect(message.embeds[0]!.fields[0]!.value).toBe("True");
});
