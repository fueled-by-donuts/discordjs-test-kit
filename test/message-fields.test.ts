import { once } from "node:events";
import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PollLayoutType,
  Routes,
  StickerFormatType,
  TextDisplayBuilder,
  type APIEmbed,
  type APIMessage,
  type DiscordAPIError,
  type ForumChannel,
  type Message,
  type TextChannel,
} from "discord.js";
import { afterEach, expect, it, vi } from "vitest";
import { createDiscord, Permission } from "../src/index.js";
import { createDiscordMock } from "../src/internal/mock.js";

afterEach(() => {
  vi.useRealTimers();
});

const intents = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.MessageContent,
];

async function world(permissions = 0n) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const random = discord.textChannel(server, "random");
  const help = discord.forum(server, "help");
  const alice = discord.member(server, "alice");
  const client = new Client({ intents, ...discord.clientOptions });
  await discord.start(client, { permissions });
  const text = (id: string) => client.channels.cache.get(id) as TextChannel;
  const heard: Message[] = [];
  client.on(Events.MessageCreate, (message) => heard.push(message));
  return {
    discord,
    server,
    general,
    alice,
    client,
    heard,
    channel: text(general.id),
    other: text(random.id),
    forum: client.channels.cache.get(help.id) as ForumChannel,
  };
}

/** The code each request was refused with. */
const refusals = (...requests: Promise<unknown>[]) =>
  Promise.all(
    requests.map((request) =>
      request.then(
        () => "accepted",
        (error: DiscordAPIError) => error.code,
      ),
    ),
  );

/** The bot's view of a message a member posted. */
async function read(client: Client, post: () => unknown): Promise<Message> {
  const heard = once(client, Events.MessageCreate) as Promise<[Message]>;
  post();
  return (await heard)[0];
}

it("sends the server's stickers and Discord's own, and refuses any other", async () => {
  // Arrange
  const { discord, server, channel } = await world();
  const wave = discord.owner(server).addSticker("wave");
  const elsewhere = discord.owner(discord.guild("elsewhere"));
  const theirs = elsewhere.addSticker("theirs");
  const DISCORDS_WAVE = "749054660769218631";

  // Act
  const sent = await channel.send({ stickers: [wave.id, DISCORDS_WAVE] });
  const refused = await refusals(
    channel.send({ stickers: [theirs.id] }),
    channel.send({ stickers: ["123456789012345678"] }),
  );

  // Assert
  expect(sent.stickers.map((s) => [s.name, s.format])).toEqual([
    ["wave", StickerFormatType.PNG],
    ["Wave", StickerFormatType.Lottie],
  ]);
  expect(refused).toEqual([50081, 50081]);
});

it("sends a sticker with a forum post", async () => {
  // Arrange
  const { discord, server, forum } = await world();
  const wave = discord.owner(server).addSticker("wave");

  // Act
  const post = await forum.threads.create({
    name: "Hello",
    message: { stickers: [wave.id] },
  });

  // Assert
  const starter = await post.fetchStarterMessage();
  expect(starter!.stickers.map((s) => s.name)).toEqual(["wave"]);
});

it("answers an enforced nonce used again with the message already sent", async () => {
  // Arrange
  const { discord, general, channel, heard } = await world();
  const message = { content: "Up", nonce: "daily-42", enforceNonce: true };

  // Act
  const first = await channel.send(message);
  const second = await channel.send({ ...message, content: "Up again" });

  // Assert
  await discord.waitForIdle();
  expect(second.id).toBe(first.id);
  expect(second.content).toBe("Up");
  expect(discord.messages(general)).toHaveLength(1);
  expect(heard.map((m) => m.nonce)).toEqual(["daily-42"]);
});

it("sends a nonce twice when it isn't enforced, or five minutes later", async () => {
  // Arrange
  const { discord, general, channel } = await world();
  const message = { content: "Up", nonce: "daily-42" };

  // Act
  await channel.send(message);
  await channel.send(message);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5 * 60_000 + 1000 });
  await channel.send({ ...message, enforceNonce: true });

  // Assert
  expect(discord.messages(general)).toHaveLength(3);
});

it("answers Unknown Message to an enforced nonce whose message is elsewhere or deleted", async () => {
  // Arrange
  const { channel, other } = await world();
  const message = { content: "Up", nonce: "daily-42", enforceNonce: true };
  const first = await channel.send(message);

  // Act
  const elsewhere = await refusals(other.send(message));
  await first.delete();
  const deleted = await refusals(channel.send(message));

  // Assert
  expect(elsewhere).toEqual([10008]);
  expect(deleted).toEqual([10008]);
});

it("forgets a message's nonce once it's sent", async () => {
  // Arrange
  const { channel } = await world(Permission.ReadMessageHistory);

  // Act
  const sent = await channel.send({ content: "Up", nonce: "daily-42" });
  const answered = sent.nonce;
  const fetched = (await channel.client.rest.get(
    Routes.channelMessage(channel.id, sent.id),
  )) as { nonce?: string };

  // Assert
  expect(answered).toBe("daily-42");
  expect(fetched.nonce).toBeUndefined();
});

it("reads a message out loud only with Send TTS Messages", async () => {
  // Arrange
  const allowed = await world(Permission.SendTTSMessages);
  const denied = await world();
  const message = { content: "Round one", tts: true };

  // Act
  const loud = await allowed.channel.send(message);
  const quiet = await denied.channel.send(message);

  // Assert
  expect(loud.tts).toBe(true);
  expect(quiet.tts).toBe(false);
});

it("trims a message's text, and refuses one left empty", async () => {
  // Arrange
  const { channel } = await world();

  // Act
  const sent = await channel.send("  Round one \n");
  const text = sent.content;
  const edited = await sent.edit("\nRound two ");
  const blank = await refusals(channel.send(" \n "), sent.edit(" "));

  // Assert
  expect(text).toBe("Round one");
  expect(edited.content).toBe("Round two");
  expect(blank).toEqual([50006, 50006]);
});

it("refuses text beside Components V2, and taking the flag off", async () => {
  // Arrange
  const { channel } = await world();
  const components = [new TextDisplayBuilder().setContent("Round one")];
  const flags = MessageFlags.IsComponentsV2 as const;
  const sent = await channel.send({ components, flags });

  // Act
  const refused = await refusals(
    channel.send({ content: "hi", components, flags }),
    channel.client.rest.patch(Routes.channelMessage(channel.id, sent.id), {
      body: { flags: 0 },
    }),
  );

  // Assert
  expect(refused).toEqual([50035, 50035]);
});

it("lets the bot hide embeds on a member's message, with Manage Messages, and nothing else", async () => {
  // Arrange
  const { discord, server, general, client } = await world(
    Permission.ManageMessages,
  );
  const status = discord.member(server, "Status", { bot: true });
  const theirs = await read(client, () =>
    status.post(general, { embeds: [{ title: "Down" }] }),
  );

  // Act
  const hidden = await theirs.suppressEmbeds();
  const rewritten = await refusals(theirs.edit("spam removed"));
  discord.deny(general, "bot", Permission.ManageMessages);
  const shownAgain = await refusals(theirs.suppressEmbeds(false));

  // Assert
  expect(hidden.flags.has(MessageFlags.SuppressEmbeds)).toBe(true);
  expect(hidden.embeds).toEqual([]);
  expect(rewritten).toEqual([50005]);
  expect(shownAgain).toEqual([50013]);
});

it("announces an edit that changes something, and marks only a new text, embed or file as edited", async () => {
  // Arrange
  const { discord, general, channel, client } = await world();
  const updates: string[] = [];
  client.on(Events.MessageUpdate, (_, message) =>
    updates.push(message.content),
  );
  const sent = await channel.send("https://example.com");
  const route = Routes.channelMessage(channel.id, sent.id);

  // Act
  await client.rest.patch(route, { body: {} });
  await client.rest.patch(route, {
    body: { flags: MessageFlags.SuppressEmbeds },
  });
  const [stored] = discord.messages(general);
  const afterFlags = stored!.edited_timestamp;
  await sent.edit("https://example.org");
  await discord.waitForIdle();

  // Assert
  expect(afterFlags).toBeNull();
  expect(stored!.edited_timestamp).not.toBeNull();
  expect(updates).toEqual(["https://example.com", "https://example.org"]);
});

it("refuses to change a message's stickers in an edit", async () => {
  // Arrange
  const { discord, server, channel, client } = await world();
  const wave = discord.owner(server).addSticker("wave");
  const sent = await channel.send("hi");

  // Act
  const edited = client.rest.patch(Routes.channelMessage(channel.id, sent.id), {
    body: { sticker_ids: [wave.id] },
  });

  // Assert
  await expect(edited).rejects.toMatchObject({ code: 50080, status: 403 });
});

it("sends a webhook's message under the name and picture it asks for", async () => {
  // Arrange
  const { channel } = await world(Permission.ManageWebhooks);
  const webhook = await channel.createWebhook({ name: "news" });

  // Act
  const plain = await webhook.send("Patch 2.6 is live");
  const dressed = await webhook.send({
    content: "Patch 2.6 is live",
    username: "Patch notes",
    avatarURL: "https://example.com/patch.png",
  });
  const refused = webhook.send({ content: "hi", username: "Discord Support" });

  // Assert
  expect(plain.author.username).toBe("news");
  expect(plain.author.avatar).toBeNull();
  expect(dressed.author.username).toBe("Patch notes");
  expect(dressed.author.avatar).toMatch(/^[0-9a-f]{32}$/);
  await expect(refused).rejects.toMatchObject({ code: 50035 });
});

it("reports a message field the kit doesn't model, naming it", async () => {
  // Arrange
  const mock = await createDiscordMock();
  const guild = mock.createGuild("SIN");
  const general = mock.createTextChannel(guild, "general");
  const help = mock.createForum(guild, "help", []);
  mock.grantBot(Permission.SendPolls | Permission.AttachFiles);
  const client = new Client({ intents, ...mock.clientOptions });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  const channel = client.channels.cache.get(general.id) as TextChannel;
  const forum = client.channels.cache.get(help.id) as ForumChannel;
  const poll = {
    question: { text: "Pizza?" },
    answers: [{ text: "Yes" }],
    duration: 1,
    allowMultiselect: false,
    layoutType: PollLayoutType.Default,
  };

  // Act
  const answers = await Promise.allSettled([
    client.rest.post(Routes.channelMessages(general.id), {
      body: { content: "hi", shared_client_theme: { colors: ["5865F2"] } },
    }),
    channel.send({
      files: [{ attachment: Buffer.from("ogg"), name: "voice.ogg" }],
      flags: MessageFlags.IsVoiceMessage as never,
    }),
    forum.threads.create({
      name: "Vote",
      message: { content: "Pizza?", poll } as never,
    }),
  ]);

  // Assert
  expect(answers.map((a) => a.status)).toEqual(Array(3).fill("rejected"));
  expect(mock.rest.unhandled.toSorted()).toEqual([
    "a message's shared_client_theme",
    "a poll in a forum post",
    "a voice message",
  ]);
  mock.rest.unhandled.length = 0;
  await client.destroy();
  await mock.close();
});

it("refuses an embed that shows nothing, or whose link isn't one", async () => {
  // Arrange
  const { channel } = await world();
  const send = (...embeds: APIEmbed[]) => channel.send({ embeds });

  // Act
  const refused = await refusals(
    send({}),
    send({ color: 5, timestamp: "2026-12-26T00:00:00.000Z" }),
    send({ title: "   " }),
    send({ title: "Up" }, {}),
    send({ title: "Up", url: "status" }),
    send({ title: "Up", image: { url: "up.png" } }),
    send({ image: { url: "attachment://missing.png" } }),
    send({ author: { name: "Status" } }),
  );

  // Assert
  expect(refused).toEqual([...Array(6).fill(50035), "accepted", "accepted"]);
});

it("trims an embed's text", async () => {
  // Arrange
  const { channel } = await world();

  // Act
  const sent = await channel.send({
    embeds: [
      {
        title: " Up ",
        description: " since noon\n",
        fields: [{ name: " API ", value: " ok " }],
        footer: { text: " Status " },
      },
    ],
  });

  // Assert
  expect(sent.embeds[0]!.toJSON()).toMatchObject({
    title: "Up",
    description: "since noon",
    fields: [{ name: "API", value: "ok" }],
    footer: { text: "Status" },
  });
});

it("refuses a null in a list, as discord.js sends an undefined one", async () => {
  // Arrange
  const { channel, client } = await world();
  const sent = await channel.send("hi");
  const post = (body: object) =>
    client.rest.post(Routes.channelMessages(channel.id), {
      body: { content: "hi", ...body },
    });

  // Act
  const refused = await refusals(
    post({ embeds: [null] }),
    post({ components: [null] }),
    post({ components: [{ type: 1, components: [null] }] }),
    post({ attachments: [null] }),
    post({ sticker_ids: [null] }),
    client.rest.patch(Routes.channelMessage(channel.id, sent.id), {
      body: { embeds: [null] },
    }),
  );

  // Assert
  expect(refused).toEqual(Array(6).fill(50035));
});

it("keeps embeds and components an edit sets to null, but not files or text", async () => {
  // Arrange
  const { channel, client } = await world(Permission.AttachFiles);
  const sent = await channel.send({
    content: "Scores",
    embeds: [{ title: "Round one" }],
    components: [
      {
        type: 1,
        components: [{ type: 2, style: 1, label: "Next", custom_id: "next" }],
      },
    ],
    files: [{ attachment: Buffer.from("1-0"), name: "scores.txt" }],
  });
  const edit = (body: object) =>
    client.rest.patch(Routes.channelMessage(channel.id, sent.id), {
      body,
    }) as Promise<APIMessage>;

  // Act
  const embeds = await edit({ embeds: null });
  const rest = await edit({
    content: null,
    components: null,
    attachments: null,
  });

  // Assert
  expect(embeds.edited_timestamp).toBeNull();
  expect(embeds.embeds).toHaveLength(1);
  expect(rest).toMatchObject({ content: "", attachments: [] });
  expect(rest.embeds).toHaveLength(1);
  expect(rest.components).toHaveLength(1);
});

it("refuses a body past the limits of its stickers, nonce or files", async () => {
  // Arrange
  const { discord, server, channel, client } = await world(
    Permission.AttachFiles,
  );
  const owner = discord.owner(server);
  const stickers = ["one", "two", "three", "four"].map(
    (name) => owner.addSticker(name).id,
  );
  const sent = await channel.send("hi");
  const big = Buffer.alloc(20 * 1024 * 1024 + 1);

  // Act
  const three = await channel.send({ stickers: stickers.slice(1) });
  const refused = await refusals(
    channel.send({ stickers }),
    channel.send({ content: "hi", nonce: "n".repeat(26) }),
    client.rest.post(Routes.channelMessages(channel.id), {
      body: { content: "hi", attachments: [{ id: 0, filename: "a.txt" }] },
    }),
    sent.edit({ files: [{ attachment: big, name: "big.bin" }] }),
  );

  // Assert
  expect(three.stickers.size).toBe(3);
  expect(refused).toEqual([50035, 50035, 50035, 40005]);
});

it("holds an edit to a new message's rules", async () => {
  // Arrange
  const { channel, client } = await world();
  const sent = await channel.send("hi");
  const route = Routes.channelMessage(channel.id, sent.id);
  const flags = MessageFlags.IsComponentsV2;
  const media = (type: number, url: string) => ({ type, file: { url } });
  const edit = (body: object) => client.rest.patch(route, { body });

  // Act
  const refused = await refusals(
    edit({ content: "@here", allowed_mentions: { parse: ["here"] } }),
    edit({
      flags,
      content: null,
      components: [media(13, "attachment://missing.txt")],
    }),
    edit({
      flags,
      content: null,
      components: [media(13, "https://example.com/a.txt")],
    }),
    edit({ flags, components: [{ type: 10, content: "Round one" }] }),
  );

  // Assert
  expect(refused).toEqual(Array(4).fill(50035));
});
