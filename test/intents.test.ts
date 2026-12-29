/**
 * Which events reach a bot depends on the intents it connects with (events/gateway#list-of-intents). A bot
 * that forgot one hears nothing on Discord, so its test has to fail the same way.
 */
import { once } from "node:events";
import {
  ChannelType,
  Client,
  Events,
  GatewayIntentBits as Intent,
  Partials,
  type Message,
  type TextChannel,
} from "discord.js";
import { expect, it, onTestFinished } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

const EVERY_INTENT = Object.values(Intent)
  .filter((bit) => typeof bit === "number")
  .reduce((all, bit) => all | bit, 0);

/** The names of the events a client with `intents` was sent. */
function listen(clientOptions: object, intents: number) {
  const client = new Client({ intents, ...clientOptions });
  const heard: string[] = [];
  client.on(Events.Raw, ({ t }: { t: string | null }) => heard.push(String(t)));
  return { client, heard };
}

/** The same bot twice, on one Discord: with `intent` as its only one beside Guilds, and with every other. */
async function startTwice(intent: Intent) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const lobby = discord.voiceChannel(server, "Lobby");
  const owner = discord.owner(server);
  const alice = discord.member(server, "Alice");
  const { clientOptions, token } = discord;
  const only = listen(clientOptions, Intent.Guilds | intent);
  const others = listen(clientOptions, EVERY_INTENT & ~intent);
  await discord.start(only.client, {
    permissions:
      Permission.ManageGuild |
      Permission.ManageWebhooks |
      Permission.ManageChannels |
      Permission.CreatePrivateThreads |
      Permission.SendMessagesInThreads |
      Permission.BanMembers,
  });
  const ready = once(others.client, Events.ClientReady);
  onTestFinished(() => others.client.destroy());
  await others.client.login(token);
  await ready;
  return { discord, server, general, lobby, owner, alice, only, others };
}
type World = Awaited<ReturnType<typeof startTwice>>;

const cases: [
  keyof typeof Intent,
  string[],
  (w: World) => void | Promise<unknown>,
][] = [
  [
    "GuildMembers",
    ["GUILD_MEMBER_ADD", "GUILD_MEMBER_UPDATE", "GUILD_MEMBER_REMOVE"],
    ({ discord, server }) => {
      const bob = discord.member(server, "Bob");
      bob.setNickname("Bobby");
      bob.leaveGuild();
    },
  ],
  [
    "GuildModeration",
    ["GUILD_BAN_ADD"],
    ({ owner, alice }) => owner.ban(alice),
  ],
  [
    "GuildExpressions",
    ["GUILD_EMOJIS_UPDATE"],
    ({ owner }) => void owner.addEmoji("pog"),
  ],
  [
    "GuildWebhooks",
    ["WEBHOOKS_UPDATE"],
    ({ general, only }) =>
      only.client.guilds.cache
        .first()!
        .channels.createWebhook({ channel: general.id, name: "news" }),
  ],
  [
    "GuildInvites",
    ["INVITE_CREATE"],
    ({ owner, general }) => void owner.createInvite(general),
  ],
  [
    "GuildVoiceStates",
    ["VOICE_STATE_UPDATE"],
    ({ alice, lobby }) => alice.joinVoice(lobby),
  ],
  [
    "GuildPresences",
    ["PRESENCE_UPDATE"],
    ({ alice }) => alice.setPresence({ status: "idle" }),
  ],
  [
    "GuildMessages",
    ["MESSAGE_CREATE", "MESSAGE_UPDATE", "MESSAGE_DELETE"],
    ({ alice, general }) => {
      const message = alice.post(general, { content: "hi" });
      alice.editMessage(message, "hello");
      alice.deleteMessage(message);
    },
  ],
  [
    "GuildMessageReactions",
    ["MESSAGE_REACTION_ADD", "MESSAGE_REACTION_REMOVE"],
    ({ alice, general }) => {
      const message = alice.post(general, { content: "hi" });
      alice.react(message, "👍");
      alice.unreact(message, "👍");
    },
  ],
  [
    "GuildMessageTyping",
    ["TYPING_START"],
    ({ alice, general }) => alice.startTyping(general),
  ],
  [
    "DirectMessages",
    ["MESSAGE_CREATE", "MESSAGE_UPDATE", "MESSAGE_DELETE"],
    ({ alice }) => {
      const message = alice.dm({ content: "hi" });
      alice.editMessage(message, "hello");
      alice.deleteMessage(message);
    },
  ],
  [
    "DirectMessageReactions",
    ["MESSAGE_REACTION_ADD", "MESSAGE_REACTION_REMOVE"],
    ({ alice }) => {
      const message = alice.dm({ content: "hi" });
      alice.react(message, "👍");
      alice.unreact(message, "👍");
    },
  ],
  [
    "GuildScheduledEvents",
    ["GUILD_SCHEDULED_EVENT_CREATE"],
    ({ owner }) =>
      void owner.createEvent(
        "Raid",
        "the park",
        new Date(Date.now() + 3_600_000),
      ),
  ],
  [
    "AutoModerationExecution",
    ["AUTO_MODERATION_ACTION_EXECUTION"],
    async ({ alice, general, only }) => {
      await only.client.guilds.cache.first()!.autoModerationRules.create({
        name: "No spam",
        eventType: 1,
        triggerType: 1,
        triggerMetadata: { keywordFilter: ["spam"] },
        actions: [{ type: 1 }],
        enabled: true,
      });
      expect(() => alice.post(general, { content: "spam" })).toThrow("AutoMod");
    },
  ],
];

it.each(cases)(
  "sends %s events to a bot with that intent only",
  async (intent, events, act) => {
    // Arrange
    const world = await startTwice(Intent[intent]);
    const { discord, only, others } = world;
    await discord.waitForIdle();
    for (const { heard } of [only, others]) heard.length = 0;

    // Act
    await act(world);
    await discord.waitForIdle();

    // Assert
    expect(only.heard.filter((t) => events.includes(t))).toEqual(events);
    expect(others.heard.filter((t) => events.includes(t))).toEqual([]);
  },
);

it("tells a bot without the Server Members intent that it joined a thread, not that others did", async () => {
  // Arrange
  const { discord, general, alice, only, others } = await startTwice(
    Intent.GuildMembers,
  );
  const channel = (await only.client.channels.fetch(general.id)) as TextChannel;
  await discord.waitForIdle();
  for (const { heard } of [only, others]) heard.length = 0;
  const joins = (heard: string[]) =>
    heard.filter((t) => t === "THREAD_MEMBERS_UPDATE").length;

  // Act
  const ticket = await channel.threads.create({
    name: "ticket",
    type: ChannelType.PrivateThread,
  });
  await discord.waitForIdle();
  const own = joins(others.heard);
  await ticket.members.add(alice.id);
  await discord.waitForIdle();

  // Assert
  expect(joins(others.heard)).toBe(own);
  expect(joins(only.heard)).toBe(own + 1);
});

it("shows a bot without Message Content what mentions it, and who else a message mentions", async () => {
  // Arrange
  const discord = await createDiscord({ privilegedIntents: [] });
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const bob = discord.member(server, "Bob", { nickname: "Bobby" });
  const client = new Client({
    intents: [Intent.Guilds, Intent.GuildMessages],
    partials: [Partials.GuildMember],
    ...discord.clientOptions,
  });
  const seen: Message[] = [];
  client.on(Events.MessageCreate, (message) => seen.push(message));
  await discord.start(client);

  // Act
  alice.post(general, { content: "hello" });
  alice.post(general, { content: `<@${client.user!.id}> warn <@${bob.id}>` });
  await discord.waitForIdle();

  // Assert
  expect(seen.map((m) => m.content)).toEqual([
    "",
    `<@${client.user!.id}> warn <@${bob.id}>`,
  ]);
  expect(seen[1]!.mentions.members!.get(bob.id)?.nickname).toBe("Bobby");
});
