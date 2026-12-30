import { AuditLogEvent, Client, Events, GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

/** A stock anti-raid bot: whoever deletes a channel or makes a role or a webhook loses their roles. */
function antiRaidBot(options: { rest: { api: string } }) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildModeration],
    ...options,
  });
  const watched = [
    AuditLogEvent.ChannelCreate,
    AuditLogEvent.ChannelDelete,
    AuditLogEvent.RoleCreate,
    AuditLogEvent.RoleDelete,
    AuditLogEvent.WebhookCreate,
  ];
  client.on(Events.GuildAuditLogEntryCreate, async (entry, guild) => {
    if (!watched.includes(entry.action)) return;
    const member = await guild.members.fetch(entry.executorId!);
    await member.roles.set([], `raid: ${AuditLogEvent[entry.action]}`);
  });
  return client;
}

async function setUp() {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const vip = discord.role(server, "VIP");
  const raider = discord.member(server, "Raider", {
    permissions:
      Permission.ManageChannels |
      Permission.ManageRoles |
      Permission.ManageWebhooks,
  });
  const client = antiRaidBot(discord.clientOptions);
  await discord.start(client, {
    permissions: Permission.ViewAuditLog | Permission.ManageRoles,
  });
  return { discord, server, general, vip, raider, client };
}

type World = Awaited<ReturnType<typeof setUp>>;

it.each<[string, (world: World) => unknown]>([
  ["creates a channel", ({ raider }) => raider.createChannel("raided")],
  ["deletes a channel", ({ raider, general }) => raider.deleteChannel(general)],
  ["creates a role", ({ raider }) => raider.createRole("raiders")],
  ["deletes a role", ({ raider, vip }) => raider.deleteRole(vip)],
  [
    "makes a webhook",
    ({ raider, general }) => raider.createWebhook(general, "spam"),
  ],
])("names the member who %s, so the bot can stop them", async (_, raid) => {
  // Arrange
  const world = await setUp();

  // Act
  raid(world);
  await world.discord.waitForIdle();

  // Assert
  expect(() => world.raider.createChannel("again")).toThrow("ManageChannels");
});

it("lets a member do only what their permissions allow", async () => {
  // Arrange
  const { discord, server, general, vip, raider } = await setUp();
  const alice = discord.member(server, "Alice");

  // Assert
  expect(() => alice.createChannel("mine")).toThrow("it needs ManageChannels");
  expect(() => alice.deleteChannel(general)).toThrow("it needs ManageChannels");
  expect(() => alice.createRole("mine")).toThrow("it needs Manage Roles");
  expect(() => alice.deleteRole(vip)).toThrow("it needs Manage Roles");
  expect(() => alice.createWebhook(general, "x")).toThrow(
    "it needs ManageWebhooks",
  );
  expect(() => raider.createRole("admin", Permission.BanMembers)).toThrow(
    "BanMembers",
  );
  expect(() => raider.createWebhook(general, "discord")).toThrow(
    "takes no webhook named",
  );
  expect(() => raider.createChannel("")).toThrow("1 to 100 characters");
});

it("shows the bot what the member made: a role, and a channel in its category", async () => {
  // Arrange
  const { discord, server, client } = await setUp();
  const owner = discord.owner(server);
  const tickets = discord.category(server, "Tickets");

  // Act
  const role = owner.createRole("Helpers", Permission.KickMembers);
  const channel = owner.createChannel("ticket-1", tickets);
  await discord.waitForIdle();

  // Assert
  const guild = client.guilds.cache.get(server.id)!;
  expect(guild.roles.cache.get(role.id)?.permissions.bitfield).toBe(
    Permission.KickMembers,
  );
  expect(guild.channels.cache.get(channel.id)?.parentId).toBe(tickets.id);
});
