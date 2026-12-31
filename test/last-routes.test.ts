import { once } from "node:events";
import {
  Client,
  Events,
  GatewayIntentBits,
  WebhookClient,
  type TextChannel as DjsTextChannel,
  Routes,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function world(intents: GatewayIntentBits[] = []) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, ...intents],
    ...discord.clientOptions,
  });
  const start = (permissions?: bigint) =>
    discord.start(client, { commands: [], permissions });
  return { discord, server, general, client, start };
}

it("answers Discord's own sticker packs and stickers", async () => {
  // Arrange
  const { client, start } = await world();
  await start();

  // Act
  const packs = await client.fetchStickerPacks();
  const mallow = await client.fetchStickerPacks({
    packId: "796138864933863456",
  });
  const wave = await client.fetchSticker("749054660769218631");

  // Assert
  expect(packs.size).toBe(14);
  expect([mallow.name, mallow.stickers.size > 5]).toEqual([
    "Mallow The Rascal",
    true,
  ]);
  expect([wave.name, wave.description]).toEqual(["Wave", "Wumpus waves hello"]);
  await expect(client.fetchStickerPacks({ packId: "1" })).rejects.toMatchObject(
    { status: 404, code: 10061 },
  );
});

it("refuses the whole member list twice within 30 seconds, as Discord does", async () => {
  // Arrange
  const { discord, server, client, start } = await world([
    GatewayIntentBits.GuildMembers,
  ]);
  discord.member(server, "alice");
  await start();
  const { members } = client.guilds.cache.get(server.id)!;

  // Act
  const first = await members.fetch();
  const second = await members.fetch().catch((error: unknown) => error);
  const byName = await members.fetch({ query: "al", limit: 5 });
  await discord.skipTime(30_000);
  const later = await members.fetch();

  // Assert
  expect([first.size, byName.size, later.size]).toEqual([3, 1, 3]);
  expect(second).toMatchObject({ name: "GatewayRateLimitError" });
  const { data } = second as { data: { retry_after: number; opcode: number } };
  expect(data.opcode).toBe(8);
  expect(data.retry_after).toBeGreaterThan(25);
  expect(data.retry_after).toBeLessThanOrEqual(30);
});

// By route: discord.js 14.26.4, the oldest version the kit supports, has no method for these lists.
it("limits an invite to the users in a file", async () => {
  // Arrange
  const { discord, server, general, client, start } = await world();
  const other = discord.guild("Other");
  const alice = discord.member(other, "alice");
  await start(Permission.CreateInstantInvite);
  const csv = (...lines: string[]) => ({
    files: [
      {
        key: "target_users_file",
        name: "users.csv",
        data: Buffer.from(lines.join("\n")),
      },
    ],
  });
  const create = (options: object) =>
    client.rest.post(Routes.channelInvites(general.id), options) as Promise<{
      code: string;
    }>;
  const list = (code: string) =>
    client.rest.get(`/invites/${code}/target-users`) as Promise<ArrayBuffer>;
  const status = (code: string) =>
    client.rest.get(`/invites/${code}/target-users/job-status`) as Promise<{
      status: number;
      total_users: number;
    }>;

  // Act
  const { code } = await create(csv("user_id", alice.id, alice.id));
  await expect(list(code)).rejects.toMatchObject({ status: 400, code: 40115 });
  const working = await status(code);
  await discord.skipTime(1_000);
  const done = await status(code);

  // Assert
  expect([working.status, done.status, done.total_users]).toEqual([1, 2, 1]);
  expect(Buffer.from(await list(code)).toString()).toBe(
    `user_id\r\n${alice.id}\r\n`,
  );
  await expect(
    client.rest.put(`/invites/${code}/target-users`, csv("user_id", "abc")),
  ).rejects.toMatchObject({ code: 50035 });
  expect(() => discord.member(server, "bob", { invite: code })).toThrow(
    "for the users the bot listed only",
  );
  const open = await create({ body: { unique: true } });
  await expect(list(open.code)).rejects.toMatchObject({ code: 10129 });
  await expect(status(open.code)).rejects.toMatchObject({ code: 10124 });
});

it("posts a Slack message as Discord translates it", async () => {
  // Arrange
  const { discord, general, client, start } = await world();
  await start(Permission.ManageWebhooks);
  const channel = client.channels.cache.get(general.id) as DjsTextChannel;
  const { id, token } = await channel.createWebhook({ name: "builds" });
  const webhook = new WebhookClient(
    { id, token: token! },
    discord.clientOptions,
  );

  // Act
  await webhook.sendSlackMessage({
    text: "*done* <https://example.com|log> &lt;1m&gt; <!here>",
    username: "CI",
    attachments: [
      {
        color: "good",
        pretext: "main",
        text: "passed",
        title: "Build 7",
        title_link: "https://example.com/7",
        fields: [{ title: "Tests", value: "12", short: true }],
        footer: "ci",
        ts: 1_700_000_000,
      },
    ],
  });

  // Assert
  const message = await discord.waitForMessage(general, "*done*");
  expect(message.author.username).toBe("CI");
  expect(message.content).toBe(
    "*done* [log](https://example.com) &lt;1m&gt; @here",
  );
  expect(message.embeds).toMatchObject([
    {
      title: "Build 7",
      url: "https://example.com/7",
      description: "main\npassed",
      color: 3581519,
      fields: [{ name: "Tests", value: "12", inline: true }],
      footer: { text: "ci" },
    },
  ]);
  expect(Date.parse(message.embeds[0]!.timestamp!)).toBe(1_700_000_000_000);
  await expect(
    webhook.sendSlackMessage({ attachments: [{ text: "x", color: "nope" }] }),
  ).rejects.toMatchObject({ code: 50035 });
  await expect(webhook.sendSlackMessage({})).rejects.toMatchObject({
    code: 50006,
  });
  await expect(
    webhook.sendSlackMessage({ attachments: [{ fallback: "x" }] }),
  ).rejects.toMatchObject({ code: 50035 });
});

it("tells the bot when another bot is added and kicked", async () => {
  // Arrange
  const { discord, server, client, start } = await world([
    GatewayIntentBits.GuildIntegrations,
  ]);
  const raw: { t: string; d: { id?: string; name?: string } }[] = [];
  client.on(Events.Raw, (packet) => {
    if (/INTEGRATION/.test(packet.t ?? "")) raw.push(packet);
  });
  await start();
  const updated = once(client, Events.GuildIntegrationsUpdate);

  // Act
  const music = discord.member(server, "music", { bot: true });
  discord.member(server, "alice");
  discord.owner(server).kick(music);

  // Assert
  expect((await updated)[0].id).toBe(server.id);
  await discord.waitForIdle();
  expect(raw.map(({ t }) => t)).toEqual([
    "INTEGRATION_CREATE",
    "GUILD_INTEGRATIONS_UPDATE",
    "INTEGRATION_DELETE",
    "GUILD_INTEGRATIONS_UPDATE",
  ]);
  expect(raw[0]!.d.name).toBe("music");
  expect(raw[2]!.d.id).toBe(raw[0]!.d.id);
});

it("answers that an activity nobody launched doesn't exist", async () => {
  // Arrange
  const { client, start } = await world();
  await start();

  // Act
  // By route: discord.js 14.26.4 has no fetchActivityInstance().
  const looked = client.rest.get(
    `/applications/${client.application!.id}/activity-instances/i-1-gc-2-3`,
  );

  // Assert
  await expect(looked).rejects.toMatchObject({ status: 404, code: 0 });
});
