/** What a bot changes about a channel's kind: spoilers, tags that are required, text or announcements, media. */
import {
  ChannelFlags,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  Routes,
  type APIChannel,
  type ForumChannel,
  type TextChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

const SPOILER = 1 << 21;

async function start(options: { community?: boolean } = {}) {
  const discord = await createDiscord();
  const server = discord.guild("Server", options);
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
    ...discord.clientOptions,
  });
  await discord.start(client, {
    permissions: Permission.ManageChannels | Permission.ManageThreads,
  });
  const guild = client.guilds.cache.get(server.id)!;
  const channel = guild.channels.cache.get(general.id) as TextChannel;
  const create = (body: object) =>
    client.rest.post(Routes.guildChannels(guild.id), {
      body,
    }) as Promise<APIChannel>;
  return { discord, server, client, guild, channel, alice, create };
}

it("marks a channel as a spoiler, until it's age-restricted", async () => {
  const { client, channel } = await start();
  const heard: (number | undefined)[] = [];
  client.on(Events.ChannelUpdate, (_, now) =>
    heard.push((now as TextChannel).flags?.bitfield),
  );

  await channel.edit({ flags: SPOILER });
  await channel.edit({ nsfw: true });
  await channel.edit({ flags: SPOILER });

  expect(heard).toEqual([SPOILER, 0, 0]);
});

it("keeps the spoiler flag of a new channel, age-restricted or not, and no other flag", async () => {
  const { create } = await start();

  const made = [
    await create({ name: "a", flags: SPOILER }),
    await create({ name: "b", flags: SPOILER, nsfw: true }),
    await create({ name: "c", type: 15, flags: ChannelFlags.RequireTag }),
    await create({ name: "d", type: 4, flags: SPOILER }),
    await create({ name: "e", flags: null }),
  ];

  expect(made.map((channel) => channel.flags)).toEqual([
    SPOILER,
    SPOILER,
    0,
    SPOILER,
    0,
  ]);
});

it("refuses the flags a channel can't have, and leaves out the ones only Discord sets", async () => {
  const { channel, guild, client } = await start();
  const forum = await guild.channels.create({
    name: "help",
    type: ChannelType.GuildForum,
  });
  const edit = (id: string, flags: unknown) =>
    client.rest.patch(Routes.channel(id), {
      body: { flags },
    }) as Promise<APIChannel>;

  await expect(edit(channel.id, 1 << 4)).rejects.toMatchObject({ code: 40066 });
  await expect(edit(forum.id, 1 << 4)).rejects.toMatchObject({ code: 40066 });
  await expect(edit(channel.id, 1 << 15)).rejects.toMatchObject({
    code: 50182,
  });
  await expect(edit(channel.id, "x")).rejects.toThrow('Value "x" is not long.');
  expect((await edit(channel.id, 1 << 1)).flags).toBe(0);
  expect((await edit(channel.id, String(SPOILER))).flags).toBe(SPOILER);

  await (forum as ForumChannel).setAvailableTags([{ name: "bug" }]);
  expect((await edit(forum.id, 1 << 4)).flags).toBe(ChannelFlags.RequireTag);
});

it("turns a text channel into an announcement channel and back, in a Community server", async () => {
  const { client, channel, guild } = await start({ community: true });
  const heard: ChannelType[] = [];
  client.on(Events.ChannelUpdate, (_, now) => heard.push(now.type));

  const news = await channel.edit({ type: ChannelType.GuildAnnouncement });
  await news.edit({ type: ChannelType.GuildText });

  expect(heard).toEqual([ChannelType.GuildAnnouncement, ChannelType.GuildText]);
  expect(guild.channels.cache.get(channel.id)?.type).toBe(
    ChannelType.GuildText,
  );
});

it("refuses every other change of type", async () => {
  const { client, channel, guild } = await start();
  const voice = await guild.channels.create({
    name: "Lounge",
    type: ChannelType.GuildVoice,
  });
  const turn = (id: string, type: unknown) =>
    client.rest.patch(Routes.channel(id), { body: { type } });

  await expect(turn(channel.id, 5)).rejects.toThrow("one of (0,)");
  await expect(turn(channel.id, 99)).rejects.toThrow("not a valid enum value");
  await expect(turn(voice.id, 0)).rejects.toThrow(
    "This channel's type cannot be changed",
  );
});

it("makes a media channel in a Community server, where members post", async () => {
  const { discord, server, guild, alice } = await start({ community: true });

  const art = await guild.channels.create({
    name: "Fan Art",
    type: ChannelType.GuildMedia,
    topic: "Post your drawings",
    availableTags: [{ name: "sketch" }],
  });
  const { thread } = alice.postInForum(
    await discord.waitForForum(server, "fan-art"),
    {
      title: "My cat",
      content: "hi",
      tags: ["sketch"],
      files: [
        {
          name: "cat.png",
          data: new Uint8Array([1]),
          contentType: "image/png",
        },
      ],
    },
  );
  await discord.waitForIdle();

  expect([art.type, art.topic]).toEqual([
    ChannelType.GuildMedia,
    "Post your drawings",
  ]);
  const post = art.threads.cache.get(thread.id);
  expect([post?.name, post?.appliedTags]).toEqual([
    "My cat",
    [art.availableTags[0]!.id],
  ]);
});

it("refuses a media channel outside a Community server", async () => {
  const { create } = await start();

  await expect(create({ name: "art", type: 16 })).rejects.toMatchObject({
    code: 50024,
  });
});
