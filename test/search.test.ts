/** Search Guild Messages. The texts and what they find are the test guild's answers of 2026-12-30. */
import {
  Client,
  GatewayIntentBits,
  Routes,
  type APIMessage,
  type RESTPostAPIChannelMessageJSONBody,
  type TextChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

interface Found {
  messages: (APIMessage & { hit: boolean })[][];
  total_results: number;
  threads?: { id: string }[];
  members?: { user_id: string }[];
}

async function world(privilegedIntents?: []) {
  const discord = await createDiscord({ privilegedIntents });
  const server = discord.guild("SIN");
  const channel = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(client, { commands: [] });
  const general = client.channels.cache.get(channel.id) as TextChannel;
  const search = async (query: string) =>
    (await client.rest.get(`/guilds/${server.id}/messages/search`, {
      query: new URLSearchParams(query),
    })) as Found;
  /** What a search finds, as the text of each message. */
  const finds = async (query: string) =>
    (await search(query)).messages.map(
      ([m]) => m!.content || m!.embeds[0]!.title,
    );
  const say = (body: RESTPostAPIChannelMessageJSONBody) =>
    client.rest.post(Routes.channelMessages(general.id), {
      body,
    }) as Promise<APIMessage>;
  return { discord, server, channel, alice, search, finds, say };
}

it("finds a text as Discord does: near words, in order, whatever their ending", async () => {
  // Arrange
  const { finds, say } = await world();
  await say({ content: "probing the walrus quickly" });
  await say({ content: "a walrus and https://example.com/x" });
  await say({ embeds: [{ title: "walrus card", description: "Hello there" }] });
  await say({ content: "crème brûlée walruses, running" });
  await say({ content: "one two three four five six" });
  await say({ content: "runner ran quick; it's co-operate www.foo.com" });
  const count = async (query: string) => (await finds(query)).length;

  // Act
  const counts: Record<string, number> = {};
  for (const query of [
    "content=WALRUS",
    "content=walr",
    "content=one four",
    "content=one five",
    "content=one four&slop=0",
    "content=one five&slop=10",
    "content=two one",
    "content=two one&slop=1",
    "content=three one",
    "content=six one&slop=100",
    'content="one three"',
    "content=one zebra",
    "content=quickly probing",
    "content=creme brulee",
    "content=crème",
    "content=run",
    "content=ran",
    "content=runner",
    "content=runn",
    "content=quickly",
    "content=hello",
    "content=its",
    "content=cooperate",
    "content=operate",
    "content=example.com",
    "content=example",
    "content=https://example.com/x",
    "content= ",
    "content=!!!",
  ])
    counts[query.slice(8)] = await count(query);

  // Assert
  expect(counts).toEqual({
    WALRUS: 4,
    walr: 0,
    "one four": 1,
    "one five": 0,
    "one four&slop=0": 0,
    "one five&slop=10": 1,
    "two one": 1,
    "two one&slop=1": 0,
    "three one": 0,
    "six one&slop=100": 1,
    '"one three"': 1,
    "one zebra": 0,
    "quickly probing": 0,
    "creme brulee": 0,
    crème: 1,
    run: 1,
    ran: 1,
    runner: 1,
    runn: 0,
    quickly: 2,
    hello: 1,
    its: 1,
    cooperate: 0,
    operate: 1,
    "example.com": 1,
    example: 0,
    "https://example.com/x": 1,
    " ": 6,
    "!!!": 0,
  });
});

it("filters by author, link, reply, mention and place, a page at a time", async () => {
  // Arrange
  const { channel, alice, finds, search, say } = await world();
  const first = alice.post(channel, { content: "first" });
  const link = await say({ content: "see https://example.com/x" });
  await say({ embeds: [{ title: "card" }] });
  await say({ content: "reply", message_reference: { message_id: first.id } });
  await say({ content: `hi <@${alice.id}>` });
  const thread = alice.startThread(channel, "side");
  alice.post(thread, { content: "inside" });

  // Assert
  expect(await finds(`author_id=${alice.id}&content=first`)).toEqual(["first"]);
  expect(await finds("author_type=user&content=first")).toEqual(["first"]);
  expect(await finds("author_type=-bot&content=card")).toEqual([]);
  expect(await finds("has=link&has=embed")).toEqual([
    "card",
    "see https://example.com/x",
  ]);
  expect(await finds("has=-embed&has=-link&author_type=bot")).toEqual([
    `hi <@${alice.id}>`,
    "reply",
  ]);
  expect(await finds(`replied_to_user_id=${alice.id}`)).toEqual(["reply"]);
  expect(await finds(`replied_to_message_id=${first.id}`)).toEqual(["reply"]);
  expect(await finds(`mentions=${alice.id}&content=hi`)).toEqual([
    `hi <@${alice.id}>`,
  ]);
  expect(await finds("link_hostname=example.com")).toHaveLength(1);
  expect(await finds(`max_id=${link.id}`)).toEqual(["first"]);
  expect(await finds(`min_id=${first.id}&sort_order=asc&limit=2`)).toEqual([
    "see https://example.com/x",
    "card",
  ]);
  expect(await finds("sort_order=asc&limit=1&offset=1")).toEqual([
    "see https://example.com/x",
  ]);
  // A channel's threads are searched with it, and named.
  const inside = await search(`channel_id=${channel.id}&content=inside`);
  expect(inside).toMatchObject({
    total_results: 1,
    messages: [[{ content: "inside", hit: true }]],
    threads: [{ id: thread.id }],
  });
});

it("leaves out what the bot can't read, and refuses a channel it can't search", async () => {
  // Arrange
  const { discord, server, search, finds } = await world();
  const secret = discord.textChannel(server, "secret");
  discord.deny(secret, "bot", Permission.ViewChannel);
  discord.owner(server).post(secret, { content: "treasure" });

  // Act
  const messages: string[] = [];
  for (const query of [
    `channel_id=${secret.id}`,
    "channel_id=1",
    "limit=26",
    "has=x",
    "channel_id=x",
    "pinned=x",
  ])
    messages.push(
      (await search(query).catch((e: Error) => e.message)) as string,
    );

  // Assert
  expect(await finds("content=treasure")).toEqual([]);
  expect(messages).toEqual([
    "Missing Access",
    "Missing Access",
    expect.stringContaining("limit[NUMBER_TYPE_MAX]: int value should be less"),
    expect.stringContaining(
      'has[0][ENUM_TYPE_COERCE]: Value "x" is not a valid enum value.',
    ),
    expect.stringContaining(
      'channel_id[0][NUMBER_TYPE_COERCE]: Value "x" is not snowflake.',
    ),
    expect.stringContaining("pinned[BOOLEAN_TYPE_CONVERT]"),
  ]);
});

it("refuses a bot whose app doesn't have the Message Content intent", async () => {
  const { search } = await world([]);

  await expect(search("content=hi")).rejects.toMatchObject({ code: 50001 });
});
