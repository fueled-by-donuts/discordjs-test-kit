/**
 * World and member verbs a bot's flows need: the token, bot members, channel overwrites, invite
 * permissions in servers that add the bot later, the application's owner, members editing and
 * deleting their own messages, and moderators locking threads.
 */
import { once } from "node:events";
import {
  ActionRowBuilder,
  ButtonStyle,
  Client,
  ComponentType,
  ContainerBuilder,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  ModalBuilder,
  REST,
  Routes,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Message,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";
import { commands, createBot } from "./fixtures/bot.js";

it("hands out its token, so a deploy script can register commands before the bot logs in", async () => {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  // What deploy scripts do: the application id is the token's first part, in base64.
  const appId = Buffer.from(discord.token.split(".")[0]!, "base64").toString();
  await new REST({ api: discord.clientOptions.rest.api })
    .setToken(discord.token)
    .put(Routes.applicationCommands(appId), { body: commands });

  await discord.start(createBot(discord.clientOptions).client);

  expect(
    (await alice.runCommand(general, "echo", { text: "hi" })).content,
  ).toBe("hi");
});

it("makes a member that is another bot", async () => {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const otherBot = discord.member(server, "Carl-bot", { bot: true });
  const { client } = createBot(discord.clientOptions);
  await discord.start(client);
  const seen = once(client, Events.MessageCreate);

  otherBot.post(general, { content: "!ping" });

  expect((await seen)[0].author.bot).toBe(true);
  expect(discord.messages(general)).toHaveLength(1);
});

it("shows the bot the embeds another bot posts", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const otherBot = discord.member(server, "Carl-bot", { bot: true });
  const { client } = createBot(discord.clientOptions);
  await discord.start(client);
  const seen = once(client, Events.MessageCreate);

  // Act
  const posted = otherBot.post(general, {
    embeds: [new EmbedBuilder().setTitle("Muted"), { description: "Bob" }],
  });

  // Assert
  const [message] = (await seen) as [Message];
  expect(message.embeds.map((e) => [e.title, e.description])).toEqual([
    ["Muted", null],
    [null, "Bob"],
  ]);
  expect(posted.embeds.map((embed) => embed.title)).toEqual([
    "Muted",
    undefined,
  ]);
});

it("refuses what a member can't post, by name", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const otherBot = discord.member(server, "Carl-bot", { bot: true });

  // Act
  // As a JavaScript test could: the types stop both.
  const embed = () =>
    alice.post(general, { embeds: [{ title: "x" }] } as never);
  const poll = () => otherBot.post(general, { poll: {} } as never);

  // Assert
  expect(embed).toThrow(
    "Alice can't post embeds: only a bot can, such as one made with bot: true",
  );
  expect(poll).toThrow(
    "Carl-bot can't post poll: a post takes content, files, stickers, replyTo, embeds, components",
  );
  expect(discord.messages(general)).toEqual([]);
});

it("denies the bot a permission in one channel, and allows it back", async () => {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const news = discord.textChannel(server, "news");
  const alice = discord.member(server, "alice");
  await discord.start(createBot(discord.clientOptions).client, {
    commands,
    permissions: Permission.ViewChannel | Permission.SendMessages,
  });

  discord.deny(news, "bot", Permission.SendMessages);
  const refused = await alice.runCommand(general, "announce", {
    channel: news.id,
  });
  discord.allow(news, "bot", Permission.SendMessages);
  const posted = await alice.runCommand(general, "announce", {
    channel: news.id,
  });

  expect(refused.content).toBe("failed: 50013");
  expect(posted.content).toBe("posted");
});

it("gives the bot its invite permissions in a server that adds it after start", async () => {
  const discord = await createDiscord();
  discord.guild("first");
  const { client } = createBot(discord.clientOptions);
  await discord.start(client, {
    permissions: Permission.ViewChannel | Permission.EmbedLinks,
  });
  const joined = once(client, Events.GuildCreate);

  const later = discord.guild("later");

  const [guild] = await joined;
  expect(guild.id).toBe(later.id);
  const me = await guild.members.fetchMe();
  expect(me.permissions.has(Permission.EmbedLinks)).toBe(true);
});

it("keeps the description a bot writes to its application, as bots that credit themselves do", async () => {
  // Arrange
  const discord = await createDiscord();
  discord.guild("SIN");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(client);

  // Act
  await client.application!.edit({ description: "Powered by the kit" });

  // Assert
  const application = await client.application!.fetch();
  expect(application.description).toBe("Powered by the kit");
});

it("names the application's owner", async () => {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const bob = discord.member(server, "bob");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    await interaction.client.application.fetch();
    const owner = interaction.client.application.owner;
    await interaction.reply(
      interaction.user.id === owner?.id
        ? `owner ${interaction.user.username}`
        : "someone",
    );
  });
  await discord.start(client, {
    appOwner: alice,
    commands: [
      new SlashCommandBuilder().setName("whoami").setDescription("w").toJSON(),
    ],
  });

  expect((await alice.runCommand(general, "whoami")).content).toBe(
    "owner alice",
  );
  expect((await bob.runCommand(general, "whoami")).content).toBe("someone");
});

async function watcher() {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const bob = discord.member(server, "bob");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  await discord.start(client);
  return { discord, server, general, alice, bob, client };
}

it("announces a member's edit with the new text and an edit time", async () => {
  const { general, alice, client } = await watcher();
  const post = alice.post(general, { content: "helo" });
  const updated = once(client, Events.MessageUpdate);

  alice.editMessage(post, "hello");

  const [, after] = await updated;
  expect(after.content).toBe("hello");
  expect(after.editedTimestamp).not.toBeNull();
});

it("announces a member deleting their own message", async () => {
  const { discord, general, alice, client } = await watcher();
  const post = alice.post(general, { content: "oops" });
  const deleted = once(client, Events.MessageDelete);

  alice.deleteMessage(post);

  expect((await deleted)[0].id).toBe(post.id);
  expect(discord.messages(general)).toEqual([]);
});

it("refuses to let a member edit or delete someone else's message", async () => {
  const { general, alice, bob } = await watcher();
  const post = alice.post(general, { content: "mine" });

  expect(() => bob.editMessage(post, "x")).toThrow("it's not theirs");
  expect(() => bob.deleteMessage(post)).toThrow("it needs ManageMessages");
});

it("locks a thread without archiving it when a moderator with Manage Threads locks it", async () => {
  const { discord, server, alice, client } = await watcher();
  const listings = discord.forum(server, "listings");
  const { thread } = alice.postInForum(listings, {
    title: "wts",
    content: "x",
  });
  const mod = discord.member(server, "Mod", {
    permissions: Permission.ManageThreads,
  });
  const updated = once(client, Events.ThreadUpdate);

  mod.lockThread(thread);

  const [, after] = await updated;
  expect(after).toMatchObject({ locked: true, archived: false });
});

it("refuses to lock a thread for a member without Manage Threads", async () => {
  const { discord, server, alice } = await watcher();
  const listings = discord.forum(server, "listings");
  const { thread } = alice.postInForum(listings, {
    title: "wts",
    content: "x",
  });

  expect(() => alice.lockThread(thread)).toThrow(
    "alice can't lock wts without Manage Threads",
  );
});

it("gets the thread the bot started from a message, whatever it named it", async () => {
  const discord = await createDiscord();
  const server = discord.guild("help");
  const questions = discord.textChannel(server, "questions");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  client.on(Events.MessageCreate, async (message) => {
    if (!message.author.bot) await message.startThread({ name: "Ticket #1" });
  });
  await discord.start(client, {
    permissions:
      Permission.ViewChannel |
      Permission.SendMessages |
      Permission.CreatePublicThreads,
  });

  const post = alice.post(questions, { content: "my order is late" });
  const thread = await discord.waitForThreadFrom(post);
  const unthreaded = discord.member(server, "bob", { bot: true });
  const ignored = unthreaded.post(questions, { content: "bot post" });

  expect(thread).toMatchObject({ id: post.id, name: "Ticket #1" });
  await expect(discord.waitForThreadFrom(ignored)).rejects.toThrow(
    "the bot started no thread from",
  );
});

it("submits what the bot pre-filled in a form field the member leaves alone", async () => {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand())
      await interaction.showModal(
        new ModalBuilder()
          .setCustomId("title")
          .setTitle("Set thread title")
          .addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
              new TextInputBuilder()
                .setCustomId("title")
                .setLabel("Title")
                .setStyle(TextInputStyle.Short)
                .setValue("current title"),
            ),
            new ActionRowBuilder<TextInputBuilder>().addComponents(
              new TextInputBuilder()
                .setCustomId("note")
                .setLabel("Note")
                .setStyle(TextInputStyle.Short)
                .setValue("keep me"),
            ),
          ),
      );
    if (interaction.isModalSubmit())
      await interaction.reply(
        `${interaction.fields.getTextInputValue("title")} / ${interaction.fields.getTextInputValue("note")}`,
      );
  });
  await discord.start(client, {
    commands: [
      new SlashCommandBuilder().setName("title").setDescription("t").toJSON(),
    ],
  });

  const reply = await alice.runCommand(
    general,
    "title",
    {},
    { Title: "new title" },
  );

  expect(reply.content).toBe("new title / keep me");
});

it("starts a thread from a message with the slowmode the bot asked for", async () => {
  const discord = await createDiscord();
  const server = discord.guild("help");
  const questions = discord.textChannel(server, "questions");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  client.on(Events.MessageCreate, async (message) => {
    if (!message.author.bot)
      await message.startThread({ name: "q", rateLimitPerUser: 5 });
  });
  await discord.start(client, {
    permissions:
      Permission.ViewChannel |
      Permission.SendMessages |
      Permission.CreatePublicThreads |
      Permission.ManageThreads,
  });

  const thread = await discord.waitForThreadFrom(
    alice.post(questions, { content: "?" }),
  );

  const seen = await client.channels.fetch(thread.id, { force: true });
  expect(seen?.isThread() && seen.rateLimitPerUser).toBe(5);
});

it("lets another bot post containers and buttons, and edit them in place", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const otherBot = discord.member(server, "Carl-bot", { bot: true });
  const { client } = createBot(discord.clientOptions);
  await discord.start(client);
  const seen = once(client, Events.MessageCreate);
  const edited = once(client, Events.MessageUpdate);
  const says = (text: string) => ({
    components: [
      new ContainerBuilder().addTextDisplayComponents((display) =>
        display.setContent(text),
      ),
    ],
  });
  const row = {
    type: ComponentType.ActionRow as const,
    components: [
      {
        type: ComponentType.Button as const,
        style: ButtonStyle.Primary as const,
        label: "Join",
        custom_id: "join",
      },
    ],
  };

  // Act
  const tree = otherBot.post(general, says(`Watered by <@${alice.id}>`));
  const [message] = (await seen) as [Message];
  const pinged = [...message.mentions.users.keys()];
  otherBot.editMessage(tree, says("Dry again"));

  // Assert
  expect(message.flags.has(MessageFlags.IsComponentsV2)).toBe(true);
  expect(pinged).toEqual([alice.id]);
  const [, after] = (await edited) as [unknown, Message];
  expect(JSON.stringify(after.components)).toContain("Dry again");
  const poll = otherBot.post(general, {
    content: "Join us",
    components: [row],
  });
  otherBot.editMessage(poll, "Join them");
  expect(poll.components).toHaveLength(1);
  await expect(async () => alice.click(poll, "Join")).rejects.toThrow(
    "it's Carl-bot's, so Discord tells Carl-bot and not your bot",
  );
  expect(() =>
    otherBot.post(general, { content: "hi", ...says("there") }),
  ).toThrow("can't post content or embeds with containers");
  expect(() =>
    otherBot.post(general, {
      components: [
        { ...row, components: [...row.components, ...row.components] },
      ],
    }),
  ).toThrow("COMPONENT_CUSTOM_ID_DUPLICATED");
});

it("lets a member post the server's stickers and Discord's own", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const { client } = createBot(discord.clientOptions);
  await discord.start(client);
  const seen = once(client, Events.MessageCreate);
  const sticker = discord.owner(server).addSticker("wave");

  // Act
  alice.post(general, { stickers: [sticker, { id: "749054660769218631" }] });

  // Assert
  const [message] = (await seen) as [Message];
  expect(message.stickers.map((s) => s.name)).toEqual(["wave", "Wave"]);
  expect(() => alice.post(general, { stickers: [general] })).toThrow(
    "SIN has no such sticker. Pass what addSticker returned",
  );
  expect(() =>
    alice.post(general, { stickers: Array(4).fill(sticker) }),
  ).toThrow("a message has up to 3");
});
