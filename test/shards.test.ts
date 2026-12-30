/**
 * A bot that runs several shards in one process: each server's events reach the shard Discord picks
 * for it, (guild_id >> 22) % num_shards, and whatever has no server reaches shard 0.
 */
import { on, once } from "node:events";
import {
  Client,
  type ClientOptions,
  Events,
  GatewayIntentBits,
  ShardClientUtil,
  ShardingManager,
  Status,
  type TextChannel,
} from "discord.js";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { createDiscord, type Discord, Permission } from "../src/index.js";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";
import { shardOf, snowflake } from "../src/internal/snowflake.js";

type ShardOptions = Pick<ClientOptions, "shards" | "shardCount">;

const shardedClient = (discord: Discord, options: ShardOptions) =>
  new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...options,
    ...discord.clientOptions,
  });

/** Every event `client` gets from here on, as "shard EVENT", from the raw packets. */
function heardBy(client: Client) {
  const heard: string[] = [];
  client.on(Events.Raw, (packet: { t: string }, shard: number) =>
    heard.push(`${shard} ${packet.t}`),
  );
  return heard;
}

/** A bot on two shards, with a server on each. */
async function twoShards(options: ShardOptions = { shardCount: 2 }) {
  const discord = await createDiscord();
  const first = discord.guild("First", { shard: 0 });
  const second = discord.guild("Second", { shard: 1 });
  const alice = discord.member(first, "alice");
  const bob = discord.member(second, "bob");
  const firstChannel = discord.textChannel(first, "general");
  const secondChannel = discord.textChannel(second, "general");
  const client = shardedClient(discord, options);
  await discord.start(client);
  const servers = { first, second, firstChannel, secondChannel };
  return { discord, client, alice, bob, ...servers };
}

/** The same on the Mock itself, for what `createDiscord` has no method for or fails the test on. */
async function startOnMock(mock: DiscordMock) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    shardCount: 2,
    ...mock.clientOptions,
  });
  onTestFinished(async () => {
    await client.destroy();
    await mock.close();
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  return client;
}

describe("connecting", () => {
  it.each<[string, ShardOptions]>([
    ['shards: "auto"', { shards: "auto" }],
    ["shardCount: 3", { shardCount: 3 }],
    ["shards: [0, 1, 2]", { shards: [0, 1, 2] }],
  ])("gets %s ready without waiting between shards", async (_, options) => {
    const discord = await createDiscord({ shards: 3 });
    const guilds = [0, 1, 2].map((shard) =>
      discord.guild(`server ${shard}`, { shard }),
    );
    const client = shardedClient(discord, options);
    const started = Date.now();

    await discord.start(client);

    // @discordjs/ws would wait 5s before each shard after the first.
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(client.ws.shards.size).toBe(3);
    expect(
      guilds.map(({ id }) => client.guilds.cache.get(id)?.shardId),
    ).toEqual([0, 1, 2]);
  });

  it("runs one shard unless the bot or the test asks for more", async () => {
    const discord = await createDiscord();
    const server = discord.guild("g");
    const client = shardedClient(discord, { shards: "auto" });

    await discord.start(client);

    expect(client.options.shardCount).toBe(1);
    expect(client.guilds.cache.get(server.id)?.shardId).toBe(0);
  });

  it.each([2, 7, 16])(
    "puts a server on the shard the test says when the bot runs %i",
    async (shardCount) => {
      const discord = await createDiscord();
      const last = shardCount - 1;
      const server = discord.guild("g", { shard: last });
      const client = shardedClient(discord, { shardCount });

      await discord.start(client);

      const guild = client.guilds.cache.get(server.id)!;
      expect(guild.shardId).toBe(last);
      expect(ShardClientUtil.shardIdForGuildId(guild.id, shardCount)).toBe(
        last,
      );
      const age = Date.now() - guild.createdTimestamp;
      expect(age).toBeGreaterThanOrEqual(0);
      expect(age).toBeLessThan(13 * 60_000);
    },
  );

  it("puts a server on a shard past 16 when createDiscord says how many there are", async () => {
    const discord = await createDiscord({ shards: 19 });
    const server = discord.guild("g", { shard: 18 });
    const client = shardedClient(discord, { shards: "auto" });

    await discord.start(client);

    expect(client.guilds.cache.get(server.id)?.shardId).toBe(18);
  });

  it("gives a bot that runs some of the shards only their servers", async () => {
    const { client, second } = await twoShards({ shards: [1], shardCount: 2 });

    expect([...client.guilds.cache.keys()]).toEqual([second.id]);
  });

  it("refuses a shard that doesn't exist, with 4010", async () => {
    const discord = await createDiscord();
    const client = shardedClient(discord, { shards: [2], shardCount: 2 });
    const closed = once(client, Events.ShardDisconnect);

    await expect(discord.start(client)).rejects.toThrow("Invalid shard");

    const [event, shard] = await closed;
    expect([event.code, shard]).toEqual([4010, 2]);
  });
});

describe("events", () => {
  it("sends a server's events to its shard only", async () => {
    const { client, discord, alice, bob, ...on2 } = await twoShards();
    const heard = heardBy(client);

    alice.post(on2.firstChannel, { content: "hi" });
    bob.post(on2.secondChannel, { content: "hi" });
    bob.setNickname("Bobby");
    await discord.waitForIdle();

    expect(heard.toSorted()).toEqual([
      "0 MESSAGE_CREATE",
      "1 GUILD_MEMBER_UPDATE",
      "1 MESSAGE_CREATE",
    ]);
  });

  it("sends commands to the shard of the server they run in", async () => {
    const { client, bob, secondChannel } = await twoShards();
    await client.application!.commands.set([
      { name: "shard", description: "Says which shard answers" },
    ]);
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.isChatInputCommand())
        void interaction.reply(`shard ${interaction.guild!.shardId}`);
    });
    const heard = heardBy(client);

    const reply = await bob.runCommand(secondChannel, "shard");

    expect(reply.content).toBe("shard 1");
    expect(heard).toContain("1 INTERACTION_CREATE");
    expect(heard.filter((event) => event.startsWith("0"))).toEqual([]);
  });

  it("sends direct messages and changes to the bot's account to shard 0", async () => {
    const { client, discord, bob } = await twoShards();
    const heard = heardBy(client);

    bob.dm({ content: "hi" });
    await client.user!.setUsername("renamed");
    await discord.waitForIdle();

    expect(heard.toSorted()).toEqual(["0 MESSAGE_CREATE", "0 USER_UPDATE"]);
  });

  it("sends what happens to a whole server to its shard", async () => {
    const { client, discord, second } = await twoShards();
    const heard = heardBy(client);

    discord.startOutage(second);
    discord.endOutage(second);
    discord.guild("Third", { shard: 1 });
    await client.guilds.cache.get(second.id)!.leave();
    await discord.waitForIdle();

    expect(heard.filter((event) => event.includes("GUILD_CREATE"))).toEqual([
      "1 GUILD_CREATE",
      "1 GUILD_CREATE",
    ]);
    expect(heard.filter((event) => event.startsWith("0"))).toEqual([]);
  });

  it("sends what happens in a server's voice channels to its shard", async () => {
    const discord = await createDiscord();
    const server = discord.guild("Second", { shard: 1 });
    const lobby = discord.voiceChannel(server, "lobby");
    const music = discord.voiceChannel(server, "music");
    const bob = discord.member(server, "bob");
    const client = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
      shardCount: 2,
      ...discord.clientOptions,
    });
    await discord.start(client, {
      permissions:
        Permission.MoveMembers |
        Permission.ManageChannels |
        Permission.SetVoiceChannelStatus,
    });
    const guild = client.guilds.cache.get(server.id)!;
    const heard = heardBy(client);

    guild.shard.send({
      op: 4,
      d: {
        guild_id: guild.id,
        channel_id: lobby.id,
        self_mute: false,
        self_deaf: false,
      },
    });
    await vi.waitFor(() => expect(heard).toContain("1 VOICE_SERVER_UPDATE"));
    bob.joinVoice(lobby);
    await client.rest.put(`/channels/${lobby.id}/voice-status`, {
      body: { status: "Jazz" },
    });
    guild.shard.send({
      op: 43,
      d: { guild_id: guild.id, fields: ["status"] },
    });
    // Moving the bot hands it a second voice server.
    await guild.members.me!.voice.setChannel(music.id);
    await vi.waitFor(() =>
      expect(heard.filter((e) => e === "1 VOICE_SERVER_UPDATE")).toHaveLength(
        2,
      ),
    );
    await guild.channels.delete(lobby.id);
    await discord.waitForIdle();

    expect(new Set(heard)).toEqual(
      new Set([
        "1 VOICE_STATE_UPDATE",
        "1 VOICE_SERVER_UPDATE",
        "1 VOICE_CHANNEL_START_TIME_UPDATE",
        "1 VOICE_CHANNEL_STATUS_UPDATE",
        "1 CHANNEL_INFO",
        "1 CHANNEL_DELETE",
      ]),
    );
  });

  it("tells the shard of a server that kicked the bot", async () => {
    const { client, discord, second } = await twoShards();
    const heard = heardBy(client);
    const gone = once(client, Events.GuildDelete);

    discord.kickBot(second);

    expect((await gone)[0].id).toBe(second.id);
    expect(heard).toContain("1 GUILD_DELETE");
    expect(heard.filter((event) => event.startsWith("0"))).toEqual([]);
  });

  it("fetches the members of servers on different shards", async () => {
    const { client, first, second } = await twoShards();

    const names = await Promise.all(
      [first, second].map(async ({ id }) => {
        const members = await client.guilds.cache.get(id)!.members.fetch();
        return members.map((member) => member.user.username).toSorted();
      }),
    );

    expect(names).toEqual([
      ["First-owner", "alice", "bot"],
      ["Second-owner", "bob", "bot"],
    ]);
  });

  it.each([
    ["members", 8, (id: string) => ({ guild_id: id, query: "", limit: 0 })],
    ["voice", 4, (id: string) => ({ guild_id: id, channel_id: null })],
    ["sounds", 31, (id: string) => ({ guild_ids: [id] })],
    ["channels", 43, (id: string) => ({ guild_id: id, fields: ["status"] })],
  ])("leaves a Gap for another shard's %s", async (_, op, ask) => {
    const mock = await createDiscordMock();
    const guild = mock.createGuild("Second", { shard: 1 });
    const client = await startOnMock(mock);
    client.ws.shards.get(0)!.send({ op, d: ask(guild.id) });
    await vi.waitFor(() =>
      expect(() => mock.assertNoUnhandledRequests()).toThrow(
        `gateway op ${op} on shard 0 for guild ${guild.id}, which shard 1 has`,
      ),
    );
  });
});

describe("losing the connection", () => {
  it(
    "reconnects every shard after disconnect",
    { timeout: 15_000 },
    async () => {
      const { client, discord, alice, bob, ...on2 } = await twoShards();
      const contents: string[] = [];
      client.on(Events.MessageCreate, (m) => contents.push(m.content));

      discord.disconnect();
      alice.post(on2.firstChannel, { content: "lost" });
      bob.post(on2.secondChannel, { content: "lost" });
      await discord.reconnect();
      alice.post(on2.firstChannel, { content: "first" });
      bob.post(on2.secondChannel, { content: "second" });
      await discord.waitForIdle();

      expect(client.ws.shards.map((shard) => shard.status)).toEqual([0, 0]);
      expect(contents.toSorted()).toEqual(["first", "second"]);
    },
  );

  it("replays to each shard what it missed when its session resumes", async () => {
    const mock = await createDiscordMock();
    const channels = [0, 1].map((shard) => {
      const guild = mock.createGuild(`server ${shard}`, { shard });
      const user = mock.createUser(`user ${shard}`);
      mock.addMember(guild, user);
      return { user, channel: mock.createTextChannel(guild, "general") };
    });
    const client = await startOnMock(mock);
    const heard = heardBy(client);
    const resumed = on(client, Events.ShardResume);

    mock.gateway.dropConnections();
    for (const { user, channel } of channels)
      mock.as(user).sendMessage(channel, "while away");
    const shards = [
      (await resumed.next()).value[0],
      (await resumed.next()).value[0],
    ];

    expect(shards.toSorted()).toEqual([0, 1]);
    expect(heard.toSorted()).toEqual([
      "0 MESSAGE_CREATE",
      "0 RESUMED",
      "1 MESSAGE_CREATE",
      "1 RESUMED",
    ]);
  });
});

describe("setting it up wrong", () => {
  it.each([0, 1.5, Number.NaN])("refuses shards: %s", async (shards) => {
    await expect(createDiscord({ shards })).rejects.toThrow(
      "shards must be a whole number, 1 or more",
    );
  });

  it("refuses a shard that isn't a whole number", async () => {
    const discord = await createDiscord();

    expect(() => discord.guild("g", { shard: -1 })).toThrow(
      "shard must be a whole number, 0 or more",
    );
  });

  it("says so when a server is on a shard the bot doesn't run", async () => {
    const discord = await createDiscord();
    discord.guild("Second", { shard: 1 });
    const client = shardedClient(discord, {});

    await expect(discord.start(client)).rejects.toThrow(
      "Second is on shard 1, but the bot runs 1 shard",
    );
  });

  it("asks how many shards there are when the bot runs more than 16", async () => {
    const discord = await createDiscord();
    const second = discord.guild("Second", { shard: 1 });
    // Its id is on shard 1 of 17 by chance for 12 minutes in every 17 times 12.
    const shardCount = [17, 19].find((n) => shardOf(second.id, n) !== 1)!;
    const client = shardedClient(discord, { shardCount });

    await expect(discord.start(client)).rejects.toThrow(
      `createDiscord({ shards: ${shardCount} })`,
    );
  });

  it("never gives two servers on a shard the same id", async () => {
    const discord = await createDiscord();
    const first = discord.guild("First", { shard: 1 });

    // An id's last 12 bits count up from the one before, and start over after 4096.
    const last = (id: string) => BigInt(id) & 4095n;
    while (last(snowflake()) !== ((last(first.id) - 1n) & 4095n));

    expect(discord.guild("Second", { shard: 1 }).id).not.toBe(first.id);
  });

  it("says so for a server made after start too", async () => {
    const { discord } = await twoShards();

    expect(() => discord.guild("Third", { shard: 2 })).toThrow(
      "Third is on shard 2, but the bot runs 2 shards",
    );
    expect(() => discord.guild("Fourth", { shard: 1 })).not.toThrow();
  });

  describe("under a ShardingManager", () => {
    // The manager writes these when it's made, and discord.js reads them when a client is.
    beforeEach(() => {
      for (const name of [
        "SHARDING_MANAGER",
        "SHARDING_MANAGER_MODE",
        "DISCORD_TOKEN",
      ])
        vi.stubEnv(name, undefined);
    });
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("refuses the bot instead of hanging", async () => {
      const discord = await createDiscord();
      const manager = new ShardingManager(import.meta.filename, {
        token: discord.token,
        totalShards: 2,
      });
      const client = shardedClient(discord, {});

      await expect(discord.start(client)).rejects.toThrow(
        "the bot runs under discord.js's ShardingManager",
      );
      expect(manager.shards.size).toBe(0);
    });
  });
});

it("moves the timers of a bot on two shards together, and keeps both connected", async () => {
  // Arrange: a loop per server, and one that sets the presence on every shard
  const { discord, client, first, second, firstChannel, secondChannel } =
    await twoShards();
  const order: string[] = [];
  const loops = [...client.guilds.cache.values()].flatMap((guild, i) =>
    setInterval(
      async () => {
        order.push(`${guild.name} on shard ${guild.shardId}`);
        const { id } = guild.id === first.id ? firstChannel : secondChannel;
        await (guild.channels.cache.get(id) as TextChannel).send("tick");
      },
      (i + 2) * 600_000,
    ),
  );
  loops.push(setInterval(() => client.user!.setPresence({}), 60_000));
  onTestFinished(() => loops.forEach(clearInterval));

  // Act
  await discord.skipTime(3_600_000);

  // Assert: every 20 minutes on one, every 30 on the other
  const [one, other] = [...client.guilds.cache.values()].map(
    (guild) => `${guild.name} on shard ${guild.shardId}`,
  );
  expect(new Set([one, other])).toEqual(
    new Set(["First on shard 0", "Second on shard 1"]),
  );
  expect(order.slice(0, 3)).toEqual([one, other, one]);
  expect(order).toHaveLength(5);
  const ticks = [firstChannel, secondChannel].map(
    (channel) => discord.messages(channel).length,
  );
  expect(ticks.sort()).toEqual([2, 3]);
  expect([...client.ws.shards.values()].map((shard) => shard.status)).toEqual([
    Status.Ready,
    Status.Ready,
  ]);
  expect(client.guilds.cache.has(second.id)).toBe(true);
});
