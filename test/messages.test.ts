import { once } from "node:events";
import {
  Client,
  DiscordAPIError,
  Events,
  GatewayIntentBits,
  Routes,
  SnowflakeUtil,
  type FetchMessagesOptions,
  type TextChannel,
} from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";
import { Permission } from "../src/internal/payloads.js";

let mock: DiscordMock;
let client: Client;

beforeEach(async () => {
  mock = await createDiscordMock();
});

afterEach(async () => {
  await client?.destroy();
  await mock.close();
});

async function start(botPermissions: bigint) {
  const guild = mock.createGuild("g");
  const general = mock.createTextChannel(guild, "general");
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  const bob = mock.createUser("bob");
  mock.addMember(guild, bob);
  mock.grantBot(botPermissions);
  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.MessageContent,
    ],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  const channel = client.channels.cache.get(general.id) as TextChannel;
  return { general, channel, alice, bob };
}

async function refusal(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DiscordAPIError);
  return error as DiscordAPIError;
}

it("pins and unpins with Pin Messages, lists pins newest first, and announces each change", async () => {
  const { general, channel, alice } = await start(Permission.PinMessages);
  const first = mock.as(alice).sendMessage(general, "rules");
  const second = mock.as(alice).sendMessage(general, "faq");
  const pinsChanged = once(client, Events.ChannelPinsUpdate);

  await channel.messages.pin(first.id);
  await channel.messages.pin(second.id);

  expect((await pinsChanged)[0].id).toBe(channel.id);
  const pins = await channel.messages.fetchPins();
  expect(pins.items.map((p) => p.message.content)).toEqual(["faq", "rules"]);
  expect(pins.hasMore).toBe(false);
  await channel.messages.unpin(second.id);
  const afterUnpin = await channel.messages.fetchPins();
  expect(afterUnpin.items.map((p) => p.message.content)).toEqual(["rules"]);
  mock.assertNoUnhandledRequests();
});

it("tells the bot a message changed when it pins and unpins it", async () => {
  // Arrange
  const { general, channel, alice } = await start(Permission.PinMessages);
  const rules = mock.as(alice).sendMessage(general, "rules");
  const pinnedFlags = new Promise<boolean[]>((resolve) => {
    const seen: boolean[] = [];
    client.on(Events.MessageUpdate, (_, message) => {
      seen.push(message.pinned!);
      if (seen.length === 2) resolve(seen);
    });
  });

  // Act
  await channel.messages.pin(rules.id);
  await channel.messages.unpin(rules.id);

  // Assert
  expect(await pinnedFlags).toEqual([true, false]);
});

it("pins and unpins through the deprecated routes @discordjs/core still calls", async () => {
  // Arrange
  const { general, channel, alice } = await start(Permission.PinMessages);
  const message = mock.as(alice).sendMessage(general, "rules");

  // Act
  await client.rest.put(Routes.channelPin(channel.id, message.id));
  const pinned = (await client.rest.get(Routes.channelPins(channel.id))) as {
    content: string;
  }[];

  // Assert
  expect(pinned.map((m) => m.content)).toEqual(["rules"]);
  mock.assertNoUnhandledRequests();
});

it("refuses to pin with only Manage Messages, which no longer grants it", async () => {
  const { general, channel, alice } = await start(Permission.ManageMessages);
  const message = mock.as(alice).sendMessage(general, "rules");

  expect((await refusal(channel.messages.pin(message.id))).code).toBe(50013);
});

it("bulk deletes messages, skipping unknown ids, and the bot hears one bulk event", async () => {
  const { general, channel, alice } = await start(Permission.ManageMessages);
  const kept = mock.as(alice).sendMessage(general, "keep");
  const spam = [1, 2].map(() => mock.as(alice).sendMessage(general, "spam"));
  const bulk = once(client, Events.MessageBulkDelete);
  const unknown = SnowflakeUtil.generate().toString();

  await channel.bulkDelete([...spam.map((m) => m.id), unknown]);

  const [deleted] = await bulk;
  expect([...deleted.keys()].sort()).toEqual(spam.map((m) => m.id).sort());
  expect(mock.messagesIn(general)).toEqual([kept]);
  mock.assertNoUnhandledRequests();
});

it("answers a bulk delete before the bot hears its event, and a single one after", async () => {
  // Arrange
  const { general, channel, alice } = await start(Permission.ManageMessages);
  const sent = [1, 2, 3].map(() => mock.as(alice).sendMessage(general, "spam"));
  const order: string[] = [];
  client.on(Events.MessageDelete, () => order.push("messageDelete"));
  client.on(Events.MessageBulkDelete, () => order.push("messageDeleteBulk"));
  const bulk = once(client, Events.MessageBulkDelete);

  // Act
  await channel.messages.delete(sent[0]!.id);
  order.push("deleted one");
  await channel.bulkDelete([sent[1]!.id, sent[2]!.id]);
  order.push("deleted two");
  await bulk;

  // Assert
  expect(order).toEqual([
    "messageDelete",
    "deleted one",
    "deleted two",
    "messageDeleteBulk",
  ]);
});

it("refuses a bulk delete with a message over two weeks old, or too few ids", async () => {
  const { general, channel, alice } = await start(Permission.ManageMessages);
  const recent = mock.as(alice).sendMessage(general, "new");
  const old = SnowflakeUtil.generate({
    timestamp: Date.now() - 15 * 24 * 60 * 60 * 1000,
  }).toString();

  expect(
    (await refusal(channel.bulkDelete([recent.id, old], false))).code,
  ).toBe(50034);
  expect(
    (
      await refusal(
        client.rest.post(`/channels/${general.id}/messages/bulk-delete`, {
          body: { messages: [recent.id] },
        }),
      )
    ).code,
  ).toBe(50035);
});

it("refuses a reply to a message that isn't in the channel, naming the reference", async () => {
  // Arrange
  const { channel } = await start(
    Permission.SendMessages | Permission.ReadMessageHistory,
  );

  // Act
  const sent = channel.send({
    content: "reply",
    reply: { messageReference: "1000000000000000000", failIfNotExists: true },
  });

  // Assert
  await expect(sent).rejects.toMatchObject({
    code: 50035,
    rawError: {
      errors: {
        message_reference: {
          _errors: [{ code: "MESSAGE_REFERENCE_UNKNOWN_MESSAGE" }],
        },
      },
    },
  });
});

it("refuses a reply without Read Message History, even with Send Messages", async () => {
  // Arrange
  const { general, channel, alice } = await start(
    Permission.SendMessages | Permission.ReadMessageHistory,
  );
  const posted = mock.as(alice).sendMessage(general, "anyone around?");
  mock.setOverwrite(
    general,
    { id: mock.state.bot.id, type: 1 },
    { deny: Permission.ReadMessageHistory },
  );

  // Act
  const sent = channel.send({
    content: "here",
    reply: { messageReference: posted.id },
  });

  // Assert
  expect((await refusal(sent)).code).toBe(160002);
});

it("refuses to list who reacted without Read Message History, with Missing Access", async () => {
  // Arrange
  const { general, channel, alice } = await start(
    Permission.ReadMessageHistory,
  );
  const posted = mock.as(alice).sendMessage(general, "poll");
  mock.as(alice).react(posted, "👍");
  const message = await channel.messages.fetch(posted.id);
  mock.setOverwrite(
    general,
    { id: mock.state.bot.id, type: 1 },
    { deny: Permission.ReadMessageHistory },
  );

  // Act
  const users = message.reactions.resolve("👍")!.users.fetch();

  // Assert
  await expect(users).rejects.toMatchObject({ code: 50001 });
});

it("removes another user's reaction, an emoji's, then all, lists who reacted, and announces each", async () => {
  const { general, channel, alice, bob } = await start(
    Permission.ManageMessages | Permission.ReadMessageHistory,
  );
  const posted = mock.as(alice).sendMessage(general, "poll");
  for (const user of [alice, bob]) mock.as(user).react(posted, "👍");
  mock.as(alice).react(posted, "👎");
  const message = await channel.messages.fetch(posted.id);
  const thumbsUp = message.reactions.resolve("👍")!;

  const removed = once(client, Events.MessageReactionRemove);
  await thumbsUp.users.remove(alice.id);
  expect((await removed)[1].id).toBe(alice.id);
  expect((await thumbsUp.users.fetch()).map((u) => u.username)).toEqual([
    "bob",
  ]);

  const emojiCleared = once(client, Events.MessageReactionRemoveEmoji);
  await thumbsUp.remove();
  expect((await emojiCleared)[0].emoji.name).toBe("👍");

  const allCleared = once(client, Events.MessageReactionRemoveAll);
  await message.reactions.removeAll();
  await allCleared;
  expect(posted.reactions).toEqual([]);
  mock.assertNoUnhandledRequests();
});

it("unpins through the deprecated route", async () => {
  // Arrange
  const { general, channel, alice } = await start(Permission.PinMessages);
  const message = mock.as(alice).sendMessage(general, "rules");
  await client.rest.put(Routes.channelPin(channel.id, message.id));

  // Act
  await client.rest.delete(Routes.channelPin(channel.id, message.id));

  // Assert
  expect((await channel.messages.fetchPins()).items).toEqual([]);
});

it("removes the bot's own reaction and announces it", async () => {
  // Arrange
  const { general, channel, alice } = await start(
    Permission.ViewChannel |
      Permission.ReadMessageHistory |
      Permission.AddReactions,
  );
  const posted = mock.as(alice).sendMessage(general, "vote");
  const message = await channel.messages.fetch(posted.id);
  const reaction = await message.react("👍");
  const removed = once(client, Events.MessageReactionRemove);

  // Act
  await reaction.users.remove();

  // Assert
  expect((await removed)[1].id).toBe(client.user!.id);
});

it("pages through pins by date, and refuses anything else", async () => {
  const { general, channel } = await start(
    Permission.SendMessages |
      Permission.ReadMessageHistory |
      Permission.PinMessages,
  );
  await (await channel.send("keep")).pin();

  const later = await channel.messages.fetchPins({
    before: new Date(Date.now() + 60_000),
  });
  const earlier = await channel.messages.fetchPins({
    before: new Date(Date.now() - 60_000),
  });

  expect(later.items.map(({ message }) => message.content)).toEqual(["keep"]);
  expect(earlier.items).toEqual([]);
  await expect(
    client.rest.get(Routes.channelMessagesPins(general.id), {
      query: new URLSearchParams({ before: general.id }),
    }),
  ).rejects.toThrow("before[DATE_TIME_TYPE_PARSE]");
});

it("pages through messages before, after and around one, newest first, 50 unless asked", async () => {
  // Arrange
  const { general, channel, alice } = await start(
    Permission.ReadMessageHistory,
  );
  const sent = Array.from({ length: 60 }, (_, i) =>
    mock.as(alice).sendMessage(general, String(i)),
  );
  const fetched = async (options: FetchMessagesOptions) =>
    [...(await channel.messages.fetch(options)).values()].map((m) => m.content);
  const { id } = sent[30]!;

  // Act
  const latest = await fetched({});
  const before = await fetched({ before: id, limit: 3 });
  const after = await fetched({ after: id, limit: 3 });
  const around = await fetched({ around: id, limit: 5 });
  const aroundLatest = await fetched({ around: sent[59]!.id, limit: 5 });

  // Assert
  expect(latest).toHaveLength(50);
  expect(latest[0]).toBe("59");
  expect(before).toEqual(["29", "28", "27"]);
  expect(after).toEqual(["33", "32", "31"]);
  expect(around).toEqual(["32", "31", "30", "29", "28"]);
  expect(aroundLatest).toEqual(["59", "58", "57"]);
});

it("gives the channel the time of its last pin, until nothing is pinned", async () => {
  // Arrange
  const { general, channel, alice } = await start(Permission.PinMessages);
  const rules = mock.as(alice).sendMessage(general, "rules");
  const lastPin = async () =>
    (
      (await client.rest.get(Routes.channel(general.id))) as {
        last_pin_timestamp?: string | null;
      }
    ).last_pin_timestamp;
  const never = await lastPin();

  // Act
  await channel.messages.pin(rules.id);
  const pinned = await lastPin();
  const { items } = await channel.messages.fetchPins();
  await channel.messages.unpin(rules.id);

  // Assert
  expect(never).toBeUndefined();
  expect(Date.parse(pinned!)).toBe(items[0]!.pinnedTimestamp);
  expect(await lastPin()).toBeUndefined();
});

it("shows the message a reply answers as it is now, so the reply's edit doesn't undo it for the bot", async () => {
  // Arrange
  const { channel } = await start(Permission.SendMessages);
  const question = await channel.send("old");
  const reply = await question.reply("answer");
  await question.edit("new");
  await expect.poll(() => question.content).toBe("new");
  const edited = once(client, Events.MessageUpdate);

  // Act
  await reply.edit("better answer");

  // Assert
  await edited;
  expect(channel.messages.cache.get(question.id)!.content).toBe("new");
});

it("shows a reply without the message it answered once that's deleted", async () => {
  // Arrange
  const { channel } = await start(Permission.SendMessages);
  const question = await channel.send("question");
  const reply = await question.reply("answer");
  await question.delete();

  // Act
  const raw = await client.rest.get(
    Routes.channelMessage(channel.id, reply.id),
  );
  await channel.messages.fetch({ force: true } as FetchMessagesOptions);

  // Assert
  expect(raw).toMatchObject({
    referenced_message: null,
    message_reference: { message_id: question.id },
  });
  expect(channel.messages.cache.has(question.id)).toBe(false);
});
