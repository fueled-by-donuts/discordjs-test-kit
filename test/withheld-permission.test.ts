import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ChannelType,
  Events,
  PermissionFlagsBits,
  type GuildTextBasedChannel,
  type TextChannel,
} from "discord.js";
import { afterAll, expect, it, vi } from "vitest";
import {
  createDiscord,
  Permission,
  type DiscordOptions,
} from "../src/index.js";
import {
  readRecords,
  RECORDS,
  WITHHELD,
} from "../src/internal/permission-check.js";
import { commands, createBot } from "./fixtures/bot.js";

// The kit writes a test's record after the test's own hooks.
const folder = mkdtempSync(join(tmpdir(), "kit-withheld-"));
afterAll(() => rmSync(folder, { recursive: true }));

/** A bot in #general and in #staff, which is closed to everyone, run as the check runs it without `permission`. */
async function boot(
  permission: bigint,
  permissions: bigint,
  options: DiscordOptions = {},
) {
  vi.stubEnv(RECORDS, folder);
  vi.stubEnv(WITHHELD, String(permission));
  const discord = await createDiscord(options);
  vi.unstubAllEnvs();
  const server = discord.guild("My Server", { shard: 0 });
  const general = discord.textChannel(server, "general");
  const staff = discord.textChannel(server, "staff");
  discord.deny(staff, "everyone", Permission.ViewChannel);
  const alice = discord.member(server, "alice");
  const { client } = createBot({ shards: "auto", ...discord.clientOptions });
  await discord.start(client, { commands, permissions });
  const guild = client.guilds.cache.get(server.id)!;
  const channel = (id: string) =>
    guild.channels.cache.get(id) as GuildTextBasedChannel;
  const can = (id: string, bit: bigint) =>
    channel(id).permissionsFor(guild.members.me!).has(bit);
  return {
    discord,
    server,
    general,
    staff,
    alice,
    client,
    guild,
    channel,
    can,
  };
}

it("takes a permission out of the bot's role", async () => {
  // Arrange
  const { general, client, guild, can, alice } = await boot(
    Permission.BanMembers,
    Permission.BanMembers | Permission.KickMembers,
  );
  const seen: (boolean | undefined)[] = [];
  client.on(Events.InteractionCreate, (interaction) =>
    seen.push(interaction.appPermissions.has(PermissionFlagsBits.BanMembers)),
  );

  // Act
  await alice.runCommand(general, "echo", { text: "hi" });
  const ban = guild.members.ban(alice.id);

  // Assert
  await expect(ban).rejects.toMatchObject({ code: 50013 });
  expect(seen).toEqual([false]);
  expect(can(general.id, Permission.BanMembers)).toBe(false);
  expect(can(general.id, Permission.KickMembers)).toBe(true);
});

it("denies the bot what everyone has, in channels made later too, and leaves it to members", async () => {
  // Arrange
  const { discord, server, general, guild, channel, can, alice } = await boot(
    Permission.SendMessages,
    Permission.ManageChannels | Permission.ManageRoles,
  );

  // Act
  const later = discord.textChannel(server, "later");
  discord.allow(general, "bot", Permission.SendMessages);
  const own = await guild.channels.create({
    name: "own",
    type: ChannelType.GuildText,
    permissionOverwrites: [
      { id: guild.members.me!.id, allow: Permission.SendMessages },
    ],
  });
  await own.permissionOverwrites.delete(guild.members.me!.id);
  await discord.waitForIdle();

  // Assert
  for (const { id } of [general, later, own]) {
    expect(can(id, Permission.SendMessages)).toBe(false);
    expect(can(id, Permission.ViewChannel)).toBe(true);
    await expect((channel(id) as TextChannel).send("hi")).rejects.toMatchObject(
      { code: 50013 },
    );
  }
  alice.post(general, { content: "members can" });
  expect(discord.messages(general)).toHaveLength(1);
});

it("leaves an administrator everything else, in closed channels too", async () => {
  // Arrange
  const { staff, channel, can } = await boot(
    Permission.EmbedLinks,
    Permission.Administrator,
  );

  // Act
  const sent = await (channel(staff.id) as TextChannel).send("hi");
  const embed = (channel(staff.id) as TextChannel).send({
    embeds: [{ title: "hi" }],
  });

  // Assert
  await expect(embed).rejects.toMatchObject({ code: 50013 });
  expect(sent.content).toBe("hi");
  expect(can(staff.id, Permission.Administrator)).toBe(false);
  expect(can(staff.id, Permission.EmbedLinks)).toBe(false);
  expect(can(staff.id, Permission.ManageGuild)).toBe(true);
});

it("denies it on every shard", async () => {
  // Arrange
  const { discord, server, general, alice, client } = await boot(
    Permission.SendMessages,
    Permission.ManageRoles,
    { shards: 2 },
  );

  // Act
  const second = discord.guild("Second", { shard: 1 });
  const there = discord.textChannel(second, "there");
  await discord.waitForIdle();

  // Assert
  expect(client.guilds.cache.get(second.id)!.shardId).toBe(1);
  expect(client.guilds.cache.get(server.id)!.shardId).toBe(0);
  for (const { id } of [general, there]) {
    const channel = client.channels.cache.get(id) as TextChannel;
    const mine = channel.permissionsFor(channel.guild.members.me!);
    expect(mine.has(Permission.SendMessages)).toBe(false);
    expect(mine.has(Permission.ViewChannel)).toBe(true);
    await expect(channel.send("hi")).rejects.toMatchObject({ code: 50013 });
  }
  expect(
    (await alice.runCommand(general, "echo", { text: "hi" })).content,
  ).toBe("hi");
});

const FORM = "sends a form the bot answers";
it(FORM, async () => {
  const { general, alice } = await boot(Permission.BanMembers, 0n);
  await alice.runCommand(general, "feedback", {}, { Topic: "the kit" });
});
it("counts neither the command nor the form as unanswered", () => {
  const record = readRecords(folder).find(({ test }) => test.endsWith(FORM));
  expect(record).toMatchObject({ problems: [] });
});
