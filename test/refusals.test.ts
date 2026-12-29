import { once } from "node:events";
import {
  ChannelType,
  Client,
  DiscordAPIError,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Routes,
  type ForumChannel,
  type NewsChannel,
  type TextChannel,
  type VoiceChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

// What Discord answers where its docs name another refusal, or none. The test guild gave these answers
// on 2026-12-29 (contract/refusal-scenarios.ts, contract/admin-scenarios.ts), unless a test says otherwise.

const {
  AddReactions,
  ChangeNickname,
  Connect,
  CreatePublicThreads,
  ManageChannels,
  ManageMessages,
  ManageNicknames,
  ManageThreads,
  ModerateMembers,
  PinMessages,
  ReadMessageHistory,
  SendMessages,
  SendMessagesInThreads,
} = Permission;

async function world(permissions: bigint, options = {}) {
  const discord = await createDiscord();
  const server = discord.guild("SIN", options);
  const alice = discord.member(server, "alice");
  const channels = {
    general: discord.textChannel(server, "general"),
    news: discord.announcementChannel(server, "patch-notes"),
    lobby: discord.voiceChannel(server, "Lobby"),
    help: discord.forum(server, "help"),
    category: discord.category(server, "Games"),
  };
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
    ...discord.clientOptions,
  });
  await discord.start(client, { commands: [], permissions });
  const cached = <T>(channel: { id: string }) =>
    client.channels.cache.get(channel.id) as T;
  return {
    discord,
    server,
    alice,
    ...channels,
    client,
    guild: client.guilds.cache.get(server.id)!,
    cached,
    text: cached<TextChannel>(channels.general),
  };
}

/** The refusal's status, code and first field error, or undefined when Discord takes the request. */
async function refusal(request: Promise<unknown>) {
  const error = await request.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!error) return undefined;
  expect(error).toBeInstanceOf(DiscordAPIError);
  const { status, code, rawError } = error as DiscordAPIError;
  const { errors = {} } = rawError as {
    errors?: Record<string, { _errors: { code: string; message: string }[] }>;
  };
  const [field] = Object.entries(errors);
  // oxlint-disable-next-line no-underscore-dangle -- Discord's error body names it `_errors`
  const problem = field?.[1]._errors[0];
  return [
    status,
    code,
    ...(problem ? [`${field![0]} ${problem.code}: ${problem.message}`] : []),
  ];
}

const MISSING_ACCESS = [403, 50001];
const MISSING_PERMISSIONS = [403, 50013];

it("answers Missing Access to a fetch or a pin without Read Message History, and lists no pins", async () => {
  // Arrange
  const { discord, general, text } = await world(PinMessages);
  const message = await text.send("rules");
  await message.pin();
  const pinsNow = () => text.client.rest.get(Routes.channelPins(general.id));
  const before = await pinsNow();
  discord.deny(general, "bot", ReadMessageHistory);

  // Act
  const fetched = await refusal(
    text.messages.fetch({ message: message.id, force: true }),
  );
  const pinned = await refusal(message.pin());
  const unpinned = await refusal(message.unpin());
  const after = await pinsNow();

  // Assert
  expect(fetched).toEqual(MISSING_ACCESS);
  expect(pinned).toEqual(MISSING_ACCESS);
  expect(unpinned).toEqual(MISSING_ACCESS);
  expect(before).toHaveLength(1);
  expect(after).toEqual([]);
});

it("lets the bot react without Read Message History, but not without Add Reactions", async () => {
  // Arrange
  const { discord, general, text } = await world(AddReactions);
  const message = await text.send("poll");
  discord.deny(general, "bot", ReadMessageHistory);

  // Act
  const reacted = await refusal(message.react("👍"));
  discord.deny(general, "bot", AddReactions);
  const without = await refusal(message.react("🔥"));

  // Assert
  expect(reacted).toBeUndefined();
  expect(without).toEqual(MISSING_PERMISSIONS);
});

it.each([
  ["Read Message History", ReadMessageHistory],
  ["Send Messages", SendMessages],
])("answers Missing Access to publishing without %s", async (_, permission) => {
  // Arrange
  const { discord, news, cached } = await world(ManageMessages);
  const post = await cached<NewsChannel>(news).send("Patch 2.6 is live");
  discord.deny(news, "bot", permission);

  // Act
  const published = await refusal(post.crosspost());

  // Assert
  expect(published).toEqual(MISSING_ACCESS);
});

// The stage's answers are the ones Discord gave github.com/SilentHacks/simcord on 2026-11-06.
it.each([
  ["voice", "with", PinMessages],
  ["voice", "without", 0n],
  ["stage", "with", PinMessages],
  ["stage", "without", 0n],
])(
  "takes no pin in a %s channel's chat, %s Pin Messages",
  async (kind, _, permissions) => {
    // Arrange
    const { discord, server, lobby, client } = await world(permissions);
    const channel =
      kind === "voice" ? lobby : discord.stageChannel(server, "town-hall");
    const room = (await client.channels.fetch(channel.id)) as VoiceChannel;
    const message = await room.send("house rules");

    // Act
    const pinned = await refusal(message.pin());
    discord.deny(channel, "bot", Connect);
    const unconnected = await refusal(message.pin());

    // Assert
    expect(pinned).toEqual([400, 50019]);
    expect(unconnected).toEqual(MISSING_ACCESS);
  },
);

it("takes no message in a category or a forum, whatever the bot may do there", async () => {
  // Arrange
  const { discord, category, help, client } = await world(0n);
  const send = (channel: { id: string }, content: string) =>
    refusal(
      client.rest.post(Routes.channelMessages(channel.id), {
        body: { content },
      }),
    );

  // Act
  const answers = [
    await send(category, "hello"),
    await send(help, "hello"),
    await send(help, ""),
  ];
  discord.deny(help, "bot", SendMessages);
  answers.push(await send(help, "hello"));

  // Assert
  expect(answers).toEqual(Array(4).fill([400, 50008]));
});

it("answers Missing Access to a forum post without Send Messages", async () => {
  // Arrange
  const { discord, help, cached } = await world(0n);
  discord.deny(help, "bot", SendMessages);

  // Act
  const posted = await refusal(
    cached<ForumChannel>(help).threads.create({
      name: "Crash on start",
      message: { content: "Steps to reproduce" },
    }),
  );

  // Assert
  expect(posted).toEqual(MISSING_ACCESS);
});

it("refuses a nickname over 32 characters, the bot's own or a member's", async () => {
  // Arrange
  const { guild, alice, client } = await world(
    ChangeNickname | ManageNicknames,
  );
  const member = await guild.members.fetch(alice.id);
  const tooLong = "n".repeat(33);

  // Act
  const answers = [
    await refusal(guild.members.me!.setNickname(tooLong)),
    await refusal(
      client.rest.patch(Routes.guildCurrentMemberNickname(guild.id), {
        body: { nick: tooLong },
      }),
    ),
    await refusal(member.setNickname(tooLong)),
  ];
  const longest = await member.setNickname("n".repeat(32));

  // Assert
  expect(answers).toEqual(
    Array(3).fill([
      400,
      50035,
      "nick BASE_TYPE_MAX_LENGTH: Must be 32 or fewer in length.",
    ]),
  );
  expect(longest.nickname).toHaveLength(32);
});

it("names what's wrong with a timeout over 28 days, even for a member the bot can't time out", async () => {
  // Arrange
  const { discord, server, guild, alice } = await world(ModerateMembers);
  const owner = discord.owner(server);
  const days = (n: number) => n * 24 * 60 * 60 * 1000;
  const timeOut = async (id: string, n: number) =>
    refusal((await guild.members.fetch(id)).timeout(days(n)));

  // Act
  const answers = [await timeOut(alice.id, 29), await timeOut(owner.id, 29)];
  const taken = await timeOut(alice.id, 27);

  // Assert
  expect(answers).toEqual(
    Array(2).fill([
      400,
      50035,
      "communication_disabled_until INVALID_COMMUNICATION_DISABLED_TIMESTAMP: Invalid communication disabled timestamp",
    ]),
  );
  expect(taken).toBeUndefined();
});

it("keeps a thread's name when the bot renames it to nothing, and refuses one over 100 characters", async () => {
  // Arrange
  const { text } = await world(CreatePublicThreads | SendMessagesInThreads);
  const thread = await text.threads.create({ name: "Login help" });

  // Act
  const names = [
    (await thread.setName("")).name,
    (await thread.setName("  ")).name,
  ];
  const tooLong = await refusal(thread.setName("n".repeat(101)));

  // Assert
  expect(names).toEqual(["Login help", "Login help"]);
  expect((await thread.messages.fetch()).size).toBe(0);
  expect(tooLong).toEqual([
    400,
    50035,
    "name BASE_TYPE_MAX_LENGTH: Must be 100 or fewer in length.",
  ]);
});

it("lets the bot delete its own thread only while it's empty, unless it has Manage Threads", async () => {
  // Arrange
  const { discord, general, text } = await world(
    CreatePublicThreads | SendMessagesInThreads | ManageChannels,
  );
  const create = (name: string) => text.threads.create({ name });
  const empty = await create("empty");
  const emptied = await create("emptied");
  const mistake = await emptied.send("oops");
  await mistake.delete();
  const renamed = await create("renamed");
  await renamed.setName("renamed again");
  const written = await create("written in");
  await written.send("How can I help?");

  // Act
  const answers = [
    await refusal(empty.delete()),
    await refusal(emptied.delete()),
    await refusal(renamed.delete()),
    await refusal(written.delete()),
  ];
  discord.allow(general, "bot", ManageThreads);
  const allowed = await refusal(written.delete());

  // Assert
  expect(answers).toEqual([
    undefined,
    undefined,
    MISSING_PERMISSIONS,
    MISSING_PERMISSIONS,
  ]);
  expect(allowed).toBeUndefined();
});

it("lets the bot delete its thread after answering a command there in private", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  const deleted = once(client, Events.ThreadDelete);
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    await interaction.reply({
      content: "Closing.",
      flags: MessageFlags.Ephemeral,
    });
    await interaction.channel!.delete();
  });
  await discord.start(client, {
    commands: [{ name: "close", description: "Close this thread" }],
    permissions: CreatePublicThreads | SendMessagesInThreads,
  });
  const text = client.channels.cache.get(general.id) as TextChannel;
  const created = await text.threads.create({ name: "Login help" });
  const thread = await discord.waitForThread(general, "Login help");

  // Act
  await alice.runCommand(thread, "close");

  // Assert
  expect((await deleted)[0].id).toBe(created.id);
});

it("refuses to delete a member's thread to a bot with Manage Channels alone", async () => {
  // Arrange
  const { alice, general, client } = await world(ManageChannels);
  const thread = alice.startThread(general, "Login help");

  // Act
  const deleted = await refusal(client.rest.delete(Routes.channel(thread.id)));

  // Assert
  expect(deleted).toEqual(MISSING_PERMISSIONS);
});

// That Community is what it takes is inferred, not checked: the test guild isn't a Community server.
it("creates an announcement channel in a Community server only", async () => {
  // Arrange
  const community = await world(ManageChannels, { community: true });
  const plain = await world(ManageChannels);
  const news = {
    name: "releases",
    type: ChannelType.GuildAnnouncement,
  } as const;

  // Act
  const channel = await community.guild.channels.create({
    ...news,
    topic: "What's new",
  });
  const post = await channel.send("Patch 2.6 is live");
  const published = await refusal(post.crosspost());
  const refused = await refusal(plain.guild.channels.create(news));

  // Assert
  expect(channel.type).toBe(ChannelType.GuildAnnouncement);
  expect(channel.topic).toBe("What's new");
  expect(published).toBeUndefined();
  expect(refused).toEqual([
    400,
    50035,
    "type BASE_TYPE_CHOICES: Value must be one of {0, 2, 4, 6, 13, 14, 15, 16, 21}.",
  ]);
});
