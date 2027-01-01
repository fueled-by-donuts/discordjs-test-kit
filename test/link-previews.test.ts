import {
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type Message,
  type TextChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

const CAT = "https://example.com/post/1";
const DOG = "https://example.com/post/2";

async function world() {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  discord.linkPreview(CAT, { title: "My cat", description: "Asleep" });
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  const updates: { titles: (string | null)[]; edited: number | null }[] = [];
  client.on(Events.MessageUpdate, (_, now) =>
    updates.push({
      titles: now.embeds.map((e) => e.title),
      edited: now.editedTimestamp,
    }),
  );
  await discord.start(client, {
    permissions: Permission.ManageMessages,
  });
  const channel = client.channels.cache.get(general.id) as TextChannel;
  return { discord, server, general, alice, client, channel, updates };
}

const titles = (m: Message) => m.embeds.map((e) => e.title);

it("shows a link's preview a moment after the first message with it, and at once after that", async () => {
  const { discord, channel, updates } = await world();

  const first = await channel.send(`look ${CAT}`);
  expect(titles(first)).toEqual([]);
  await discord.waitForIdle();
  expect(updates).toEqual([{ titles: ["My cat"], edited: null }]);
  expect(titles(await first.fetch(true))).toEqual(["My cat"]);

  const second = await channel.send(CAT);
  expect(titles(second)).toEqual(["My cat"]);
  await discord.waitForIdle();
  expect(updates).toHaveLength(1);
});

it("shows the preview of a member's link, and lets the bot hide it", async () => {
  const { discord, general, alice, client, updates } = await world();
  // A link-fixing bot: it waits for the preview, hides it and answers with its own.
  client.on(Events.MessageUpdate, async (_, now) => {
    if (now.author.bot || !now.embeds.length) return;
    await now.suppressEmbeds(true);
  });

  const post = alice.post(general, { content: `look ${CAT}` });
  await discord.waitForIdle();

  expect(post.embeds).toEqual([]);
  expect(post.flags).toBe(MessageFlags.SuppressEmbeds);
  expect(updates).toEqual([
    { titles: ["My cat"], edited: null },
    { titles: [], edited: null },
  ]);
});

it("keeps the preview in step with the text", async () => {
  const { discord, channel } = await world();
  const sent = await channel.send(CAT);
  await discord.waitForIdle();

  expect(titles(await sent.edit(`more ${CAT}`))).toEqual(["My cat"]);
  expect(titles(await sent.edit("no link"))).toEqual([]);
  expect(titles(await sent.edit(CAT))).toEqual(["My cat"]);
  expect(titles(await sent.edit({ embeds: [] }))).toEqual(["My cat"]);
  expect(titles(await sent.suppressEmbeds(true))).toEqual([]);
  expect(titles(await sent.edit(`x ${CAT}`))).toEqual([]);
  expect(titles(await sent.suppressEmbeds(false))).toEqual(["My cat"]);
  const own = { embeds: [new EmbedBuilder().setTitle("Mine")] };
  expect(titles(await sent.edit(own))).toEqual(["Mine"]);
  expect(titles(await sent.edit(CAT))).toEqual(["Mine"]);
});

it("shows one preview per link, and none for a link that's hidden, in code or in an embed", async () => {
  const { discord, channel, updates } = await world();
  discord.linkPreview(DOG, new EmbedBuilder().setTitle("My dog"));
  await channel.send(`${CAT} ${DOG}`);
  await discord.waitForIdle();
  expect(updates.map((u) => u.titles)).toEqual([["My cat", "My dog"]]);

  for (const [text, shown] of [
    [`[the post](${CAT}), (${DOG}).`, ["My cat", "My dog"]],
    [`${CAT} ${CAT}`, ["My cat"]],
    [`<${CAT}>`, []],
    [`[the post](<${CAT}>)`, []],
    [`||${CAT}||`, []],
    [`\`${CAT}\``, []],
    [`${CAT}0`, []],
  ] as const)
    expect([text, titles(await channel.send(text))]).toEqual([text, shown]);
  const own = { embeds: [new EmbedBuilder().setDescription(CAT)] };
  expect(titles(await channel.send(own))).toEqual([null]);
});

it("shows none for an author without Embed Links", async () => {
  const { discord, general, channel, alice, updates } = await world();
  discord.deny(general, "bot", Permission.EmbedLinks);
  const sent = await channel.send(CAT);
  await discord.waitForIdle();
  expect(titles(await sent.fetch(true))).toEqual([]);
  expect(updates).toEqual([]);

  const post = alice.post(general, { content: CAT });
  await discord.waitForIdle();
  expect(post.embeds).toHaveLength(1);
});

it("says what a link looks like when it's given something else", async () => {
  const discord = await createDiscord();
  expect(() => discord.linkPreview("example.com", { title: "x" })).toThrow(
    /takes a whole link/,
  );
});
