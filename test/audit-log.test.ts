import { once } from "node:events";
import {
  AuditLogEvent,
  Client,
  Events,
  GatewayIntentBits,
  OverwriteType,
  type GuildAuditLogsEntry,
  type TextChannel,
} from "discord.js";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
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
  const mod = mock.createUser("mod");
  mock.addMember(guild, mod);
  mock.createRole(
    guild,
    "mods",
    Permission.KickMembers | Permission.BanMembers,
    [mod],
  );
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  mock.grantBot(botPermissions);
  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
    ],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
  return {
    guild,
    general,
    mod,
    alice,
    cached: client.guilds.cache.get(guild.id)!,
  };
}

it("names the moderator who kicked a member, in the log and as it happens", async () => {
  const { guild, mod, alice, cached } = await start(Permission.ViewAuditLog);
  const logged = once(client, Events.GuildAuditLogEntryCreate);

  mock.moderate(guild, mod, alice, "kick", "spam");

  const [entry] = await logged;
  expect([
    entry.action,
    entry.executorId,
    entry.targetId,
    entry.reason,
  ]).toEqual([AuditLogEvent.MemberKick, mod.id, alice.id, "spam"]);
  const log = await cached.fetchAuditLogs({
    type: AuditLogEvent.MemberKick,
    limit: 1,
  });
  expect(log.entries.first()?.executor?.username).toBe("mod");
  mock.assertNoUnhandledRequests();
});

it("logs who renamed the server, with the old and new name", async () => {
  // Arrange
  const { guild, cached } = await start(Permission.ViewAuditLog);
  const owner = mock.state.requireUser(guild.ownerId);

  // Act
  mock.renameGuild(guild, "Titan", owner.id);

  // Assert
  const log = await cached.fetchAuditLogs({ type: AuditLogEvent.GuildUpdate });
  const entry = log.entries.first();
  expect([entry?.executorId, entry?.changes]).toEqual([
    owner.id,
    [{ key: "name", old: "g", new: "Titan" }],
  ]);
});

it("logs the bot's own actions with their reason, newest first", async () => {
  const { alice, cached } = await start(
    Permission.ViewAuditLog |
      Permission.BanMembers |
      Permission.ManageNicknames,
  );
  const member = await cached.members.fetch(alice.id);

  await member.setNickname("Al", "rename");
  await cached.members.ban(alice.id, { reason: "spam, again" });

  const log = await cached.fetchAuditLogs();
  expect(log.entries.map((e) => [e.action, e.reason])).toEqual([
    [AuditLogEvent.MemberBanAdd, "spam, again"],
    [AuditLogEvent.MemberUpdate, "rename"],
  ]);
  expect(log.entries.last()?.changes).toEqual([{ key: "nick", new: "Al" }]);
  expect((await cached.bans.fetch(alice.id)).reason).toBe("spam, again");
  mock.assertNoUnhandledRequests();
});

it("refuses the log without View Audit Log, and keeps the entry event from that bot", async () => {
  const { guild, mod, alice, cached } = await start(0n);
  let heard = false;
  client.on(Events.GuildAuditLogEntryCreate, () => (heard = true));

  mock.moderate(guild, mod, alice, "ban");
  await mock.waitForIdle();

  expect(heard).toBe(false);
  await expect(cached.fetchAuditLogs()).rejects.toMatchObject({ code: 50013 });
});

it("doesn't let a member without Ban Members ban", async () => {
  const { guild, mod, alice } = await start(0n);

  expect(() => mock.moderate(guild, alice, mod, "ban")).toThrow("Ban Members");
});

it("logs the bot's own role edits and moves, with its reason", async () => {
  // Arrange
  const { cached } = await start(
    Permission.ViewAuditLog | Permission.ManageRoles,
  );
  const older = await cached.roles.create({ name: "older" });
  const newer = await cached.roles.create({ name: "newer" });

  // Act
  await newer.setName("newest", "tidy up");
  await newer.setPosition(2, { reason: "sort" });
  await older.setName("older"); // Changes nothing, so there's nothing to log.

  // Assert
  const log = await cached.fetchAuditLogs({ user: client.user! });
  expect(
    [...log.entries.values()]
      .reverse()
      // By number: discord.js 14.26.4, the oldest version the kit supports, has no name for a move.
      .map((e) => [Number(e.action), e.targetId, e.reason, e.changes]),
  ).toEqual([
    [AuditLogEvent.RoleCreate, older.id, null, expect.anything()],
    [AuditLogEvent.RoleCreate, newer.id, null, expect.anything()],
    [
      AuditLogEvent.RoleUpdate,
      newer.id,
      "tidy up",
      [{ key: "name", old: "newer", new: "newest" }],
    ],
    [33, null, "sort", []],
  ]);
});

/** What the bot heard and what the log holds, oldest first: an entry has to be in both. */
async function entriesOf(act: () => Promise<unknown>) {
  const heard: GuildAuditLogsEntry[] = [];
  client.on(Events.GuildAuditLogEntryCreate, (entry) => void heard.push(entry));
  await act();
  await mock.waitForIdle();
  const log = await client.guilds.cache.first()!.fetchAuditLogs();
  const logged = [...log.entries.values()].reverse();
  expect(heard.map((e) => e.id)).toEqual(logged.map((e) => e.id));
  mock.assertNoUnhandledRequests();
  return logged;
}

const brief = (entries: GuildAuditLogsEntry[]) =>
  entries.map((e) => [Number(e.action), e.targetId, e.reason]);

const valueOf = (entry: GuildAuditLogsEntry | undefined, key: string) => {
  const found = entry?.changes.find((c) => c.key === key);
  return [found?.old, found?.new];
};

it("logs the channels the bot makes, edits and deletes", async () => {
  // Arrange
  const { cached } = await start(
    Permission.ViewAuditLog | Permission.ManageChannels,
  );
  let id = "";

  // Act
  const entries = await entriesOf(async () => {
    const channel = await cached.channels.create({
      name: "tickets",
      reason: "open",
    });
    id = channel.id;
    await channel.setName("closed", "rename");
    await channel.setName("closed"); // Changes nothing, so there's nothing to log.
    await channel.delete("done");
  });

  // Assert
  expect(brief(entries)).toEqual([
    [AuditLogEvent.ChannelCreate, id, "open"],
    [AuditLogEvent.ChannelUpdate, id, "rename"],
    [AuditLogEvent.ChannelDelete, id, "done"],
  ]);
  expect(entries.map((e) => valueOf(e, "name"))).toEqual([
    [undefined, "tickets"],
    ["tickets", "closed"],
    ["closed", undefined],
  ]);
});

it("logs each overwrite the bot adds, changes and removes, naming the role", async () => {
  // Arrange
  const { guild, general, alice } = await start(
    Permission.ViewAuditLog |
      Permission.ManageChannels |
      Permission.ManageRoles,
  );
  const channel = (await client.channels.fetch(general.id)) as TextChannel;
  const everyone = guild.id;

  // Act
  const entries = await entriesOf(async () => {
    await channel.permissionOverwrites.edit(everyone, { SendMessages: false });
    await channel.permissionOverwrites.edit(everyone, { SendMessages: true });
    await channel.permissionOverwrites.set([
      { id: alice.id, type: OverwriteType.Member, deny: ["SendMessages"] },
    ]);
  });

  // Assert
  expect(entries.map((e) => [e.action, e.targetId, e.extra])).toEqual([
    [
      AuditLogEvent.ChannelOverwriteCreate,
      general.id,
      expect.objectContaining({ id: everyone, name: "@everyone" }),
    ],
    [
      AuditLogEvent.ChannelOverwriteUpdate,
      general.id,
      expect.objectContaining({ id: everyone }),
    ],
    [
      AuditLogEvent.ChannelOverwriteDelete,
      general.id,
      expect.objectContaining({ id: everyone }),
    ],
    [
      AuditLogEvent.ChannelOverwriteCreate,
      general.id,
      expect.objectContaining({ id: alice.id }),
    ],
  ]);
  const send = String(Permission.SendMessages);
  expect(valueOf(entries[1], "deny")).toEqual([send, "0"]);
  expect(valueOf(entries[1], "allow")).toEqual(["0", send]);
});

it("logs the bot's new and deleted roles, webhooks and invites", async () => {
  // Arrange
  const { general, cached } = await start(
    Permission.ViewAuditLog |
      Permission.ManageRoles |
      Permission.ManageWebhooks |
      Permission.ManageChannels |
      Permission.CreateInstantInvite,
  );
  const channel = (await client.channels.fetch(general.id)) as TextChannel;
  const ids: string[] = [];

  // Act
  const entries = await entriesOf(async () => {
    const role = await cached.roles.create({ name: "vip", reason: "r1" });
    await role.delete("r2");
    const hook = await channel.createWebhook({ name: "news", reason: "w1" });
    await hook.edit({ name: "old news", reason: "w2" });
    await hook.delete("w3");
    const invite = await channel.createInvite({ maxUses: 3, reason: "i1" });
    await invite.delete("i2");
    ids.push(role.id, hook.id, invite.code);
  });

  // Assert
  const [role, hook, code] = ids;
  expect(entries.map((e) => [e.action, e.reason])).toEqual([
    [AuditLogEvent.RoleCreate, "r1"],
    [AuditLogEvent.RoleDelete, "r2"],
    [AuditLogEvent.WebhookCreate, "w1"],
    [AuditLogEvent.WebhookUpdate, "w2"],
    [AuditLogEvent.WebhookDelete, "w3"],
    [AuditLogEvent.InviteCreate, "i1"],
    [AuditLogEvent.InviteDelete, "i2"],
  ]);
  expect(entries.slice(0, 5).map((e) => e.targetId)).toEqual([
    role,
    role,
    hook,
    hook,
    hook,
  ]);
  expect(valueOf(entries[1], "name")).toEqual(["vip", undefined]);
  expect(valueOf(entries[3], "name")).toEqual(["news", "old news"]);
  expect(valueOf(entries[5], "code")).toEqual([undefined, code]);
  expect(valueOf(entries[5], "max_uses")).toEqual([undefined, 3]);
});

it("logs the bot's threads and pins", async () => {
  // Arrange
  const { general, alice } = await start(
    Permission.ViewAuditLog |
      Permission.CreatePublicThreads |
      Permission.ManageThreads |
      Permission.PinMessages,
  );
  const channel = (await client.channels.fetch(general.id)) as TextChannel;
  const post = mock.as(alice).sendMessage(general, "hello");
  const message = await channel.messages.fetch(post.id);

  // Act
  const entries = await entriesOf(async () => {
    const thread = await channel.threads.create({ name: "help", reason: "t1" });
    await thread.setLocked(true, "t2");
    await thread.delete("t3");
    await message.pin("p1");
    await message.unpin("p2");
  });

  // Assert
  expect(entries.map((e) => [e.action, e.reason])).toEqual([
    [AuditLogEvent.ThreadCreate, "t1"],
    [AuditLogEvent.ThreadUpdate, "t2"],
    [AuditLogEvent.ThreadDelete, "t3"],
    [AuditLogEvent.MessagePin, "p1"],
    [AuditLogEvent.MessageUnpin, "p2"],
  ]);
  expect(valueOf(entries[1], "locked")).toEqual([false, true]);
  expect(entries[3]?.targetId).toBe(alice.id);
  expect(entries[3]?.extra).toMatchObject({ messageId: post.id });
});

it("merges quick repeats into the first entry, which keeps its reason and sends one event", async () => {
  // Arrange
  const { guild, general, alice, mod, cached } = await start(
    Permission.ViewAuditLog |
      Permission.MoveMembers |
      Permission.ManageChannels,
  );
  mock.createRole(guild, "cleaners", Permission.ManageMessages, [mod]);
  const lobby = mock.createVoiceChannel(guild, "Lobby");
  const other = mock.createVoiceChannel(guild, "Other");
  const spam = ["1", "2", "3"].map((text) =>
    mock.as(alice).sendMessage(general, text),
  );
  await mock.waitForIdle();

  // Act
  const entries = await entriesOf(async () => {
    for (const message of spam) mock.as(mod).deleteOwnMessage(message);
    mock.joinVoice(guild, alice, lobby);
    mock.joinVoice(guild, mod, lobby);
    await cached.members.edit(alice.id, { channel: other.id, reason: "first" });
    await cached.members.edit(mod.id, { channel: other.id, reason: "second" });
    await cached.members.edit(alice.id, { channel: null });
    await cached.channels.setPositions([{ channel: general.id, position: 5 }]);
  });

  // Assert
  expect(brief(entries)).toEqual([
    [AuditLogEvent.MessageDelete, alice.id, null],
    [AuditLogEvent.MemberMove, null, "first"],
    [AuditLogEvent.MemberDisconnect, null, null],
    [16, null, null],
  ]);
  expect(entries[0]?.extra).toMatchObject({ count: 3 });
  expect(entries[1]?.extra).toMatchObject({ count: 2 });
});

it("doesn't merge a delete of someone else's message, nor one five minutes later", async () => {
  // Arrange
  const { guild, general, alice, mod, cached } = await start(
    Permission.ViewAuditLog,
  );
  mock.createRole(guild, "cleaners", Permission.ManageMessages, [mod]);
  const bob = mock.createUser("bob");
  mock.addMember(guild, bob);
  const byAlice = [1, 2].map((n) =>
    mock.as(alice).sendMessage(general, String(n)),
  );
  const byBob = mock.as(bob).sendMessage(general, "3");

  // Act
  mock.as(mod).deleteOwnMessage(byAlice[0]!);
  mock.as(mod).deleteOwnMessage(byBob);
  vi.setSystemTime(Date.now() + 5 * 60_000);
  onTestFinished(() => void vi.useRealTimers());
  mock.as(mod).deleteOwnMessage(byAlice[1]!);

  // Assert
  const log = await cached.fetchAuditLogs();
  expect([...log.entries.values()].reverse().map((e) => e.targetId)).toEqual([
    alice.id,
    bob.id,
    alice.id,
  ]);
});

it("doesn't log a message the bot deletes", async () => {
  // Arrange
  const { general, alice } = await start(
    Permission.ViewAuditLog | Permission.ManageMessages,
  );
  const post = mock.as(alice).sendMessage(general, "spam");
  const channel = (await client.channels.fetch(general.id)) as TextChannel;

  // Act
  const entries = await entriesOf(() => channel.messages.delete(post.id));

  // Assert
  expect(entries).toEqual([]);
});
