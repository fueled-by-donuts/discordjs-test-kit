/** A moderator gives, removes, edits and moves roles from the Discord app. */
import {
  AuditLogEvent,
  Client,
  Constants,
  Events,
  GatewayIntentBits,
  GuildFeature,
  Routes,
  type APIRole,
  type GuildAuditLogsEntry,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

/** Roles from the lowest: vip, helpers, the moderator's, then the bot's. */
async function world(
  permissions = Permission.ManageRoles,
  options: { gradientRoles?: boolean } = {},
) {
  const discord = await createDiscord();
  const server = discord.guild("g", options);
  const vip = discord.role(server, "vip");
  const helpers = discord.role(server, "helpers");
  const alice = discord.member(server, "Alice");
  const mod = discord.member(server, "Mod", {
    permissions: Permission.ManageRoles,
  });
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
    ],
    ...discord.clientOptions,
  });
  await discord.start(client, { permissions });
  const guild = client.guilds.cache.get(server.id)!;
  const logged: GuildAuditLogsEntry[] = [];
  client.on(Events.GuildAuditLogEntryCreate, (entry) => logged.push(entry));
  /** The roles from the lowest, as discord.js ranks them. */
  const ranking = () =>
    [...guild.roles.cache.values()]
      .toSorted((a, b) => a.comparePositionTo(b))
      .map((role) => role.name);
  const owner = discord.owner(server);
  return {
    discord,
    server,
    client,
    guild,
    vip,
    helpers,
    alice,
    mod,
    owner,
    logged,
    ranking,
  };
}

it("gives and removes a role, and the bot hears each and who did it", async () => {
  // Arrange
  const { discord, client, guild, vip, alice, mod, logged } = await world(
    Permission.ViewAuditLog,
  );
  // discord.js reports an update only for a member it has cached.
  await guild.members.fetch(alice.id);
  const heard: boolean[][] = [];
  client.on(Events.GuildMemberUpdate, (before, after) =>
    heard.push([before, after].map((m) => m.roles.cache.has(vip.id))),
  );

  // Act
  mod.giveRole(alice, vip);
  mod.removeRole(alice, vip);
  await discord.waitForIdle();

  // Assert
  expect(heard).toEqual([
    [false, true],
    [true, false],
  ]);
  expect(
    logged.map((e) => [e.action, e.executorId, e.targetId, e.changes]),
  ).toEqual([
    [
      AuditLogEvent.MemberRoleUpdate,
      mod.id,
      alice.id,
      [{ key: "$add", new: [{ id: vip.id, name: "vip" }] }],
    ],
    [
      AuditLogEvent.MemberRoleUpdate,
      mod.id,
      alice.id,
      [{ key: "$remove", new: [{ id: vip.id, name: "vip" }] }],
    ],
  ]);
});

it("sends nothing when a member already has the role they're given", async () => {
  // Arrange
  const { discord, client, vip, alice, mod } = await world();
  mod.giveRole(alice, vip); // Also what caches her: discord.js reports the next update.
  await discord.waitForIdle();
  let updates = 0;
  client.on(Events.GuildMemberUpdate, () => updates++);

  // Act
  mod.giveRole(alice, vip);
  await discord.waitForIdle();

  // Assert
  expect(updates).toBe(0);
});

it("refuses to give a role to a member without Manage Roles, or one that isn't below theirs", async () => {
  // Arrange
  const { discord, server, vip, alice, mod } = await world();
  const admins = discord.role(server, "admins");
  const bob = discord.member(server, "Bob", { roles: [admins] });

  // Act
  const withoutPermission = () => bob.giveRole(mod, vip);
  const above = () => mod.giveRole(alice, admins);

  // Assert
  expect(withoutPermission).toThrow(
    "Bob can't give Mod vip: it needs Manage Roles and a role above vip",
  );
  expect(above).toThrow(
    "Mod can't give Alice admins: it needs Manage Roles and a role above admins",
  );
});

it("edits a role, and the bot hears what changed and who did it", async () => {
  // Arrange
  const { discord, client, vip, alice, owner, logged, guild } = await world(
    Permission.ViewAuditLog,
  );
  owner.giveRole(alice, vip);
  await discord.waitForIdle();
  const heard: unknown[] = [];
  client.on(Events.GuildRoleUpdate, (before, after) =>
    heard.push([before.name, after.name, after.mentionable]),
  );

  // Act
  owner.editRole(vip, {
    name: "VIP+",
    permissions: Permission.AttachFiles,
    mentionable: true,
  });
  await discord.waitForIdle();

  // Assert
  expect(heard).toEqual([["vip", "VIP+", true]]);
  const cached = guild.members.cache.get(alice.id)!;
  expect(cached.permissions.has(Permission.AttachFiles)).toBe(true);
  const entry = logged.at(-1)!;
  expect([entry.action, entry.executorId, entry.targetId]).toEqual([
    AuditLogEvent.RoleUpdate,
    owner.id,
    vip.id,
  ]);
  expect(entry.changes).toEqual([
    { key: "name", old: "vip", new: "VIP+" },
    { key: "permissions", old: "0", new: String(Permission.AttachFiles) },
    { key: "mentionable", old: false, new: true },
  ]);
});

it("leaves alone what an edit doesn't mention", async () => {
  // Arrange
  const { discord, vip, owner, guild } = await world();
  owner.editRole(vip, { permissions: Permission.AttachFiles });

  // Act
  owner.editRole(vip, { name: "VIP+", permissions: undefined });
  await discord.waitForIdle();

  // Assert
  const role = guild.roles.cache.get(vip.id)!;
  expect([role.name, role.permissions.bitfield]).toEqual([
    "VIP+",
    Permission.AttachFiles,
  ]);
});

it("refuses to edit a role above theirs, or to grant a permission they lack", async () => {
  // Arrange
  const { discord, server, vip, mod } = await world();
  const admins = discord.role(server, "admins");

  // Act
  const above = () => mod.editRole(admins, { name: "Admins" });
  const beyond = () =>
    mod.editRole(vip, {
      permissions: Permission.ManageRoles | Permission.BanMembers,
    });

  // Assert
  expect(above).toThrow("Mod can't edit admins");
  expect(beyond).toThrow(
    "Mod can't give vip permissions they don't have: BanMembers",
  );
});

it("moves a role next to another, and the bot hears each one that changed place", async () => {
  // Arrange
  const { discord, client, vip, helpers, mod, ranking } = await world();
  const heard: string[] = [];
  client.on(Events.GuildRoleUpdate, (_, role) =>
    heard.push(`${role.name} ${role.rawPosition}`),
  );

  // Act
  mod.moveRole(vip, { above: helpers });
  await discord.waitForIdle();
  const above = ranking();
  mod.moveRole(vip, { below: helpers });
  await discord.waitForIdle();

  // Assert
  expect(above).toEqual(["@everyone", "helpers", "vip", "Mod's role", "bot"]);
  expect(ranking()).toEqual([
    "@everyone",
    "vip",
    "helpers",
    "Mod's role",
    "bot",
  ]);
  expect(heard).toEqual(["helpers 1", "vip 2", "vip 1", "helpers 2"]);
});

it("names who moved a role in the audit log", async () => {
  // Arrange
  const { discord, vip, helpers, mod, logged } = await world(
    Permission.ViewAuditLog,
  );

  // Act
  mod.moveRole(vip, { above: helpers });
  await discord.waitForIdle();

  // Assert
  // By number: discord.js 14.26.4, the oldest version the kit supports, has no name for it.
  expect(logged.map((e) => [Number(e.action), e.executorId])).toEqual([
    [33, mod.id],
  ]);
});

it("stops the bot from handing out a role moved above its own, until it's moved back", async () => {
  // Arrange
  const { discord, guild, vip, alice, owner } = await world();
  const member = await guild.members.fetch(alice.id);
  owner.moveRole(vip, { above: "bot" });
  await discord.waitForIdle();

  // Act
  const refused = await member.roles.add(vip.id).catch((e: unknown) => e);
  owner.moveRole(vip, { below: "bot" });
  await discord.waitForIdle();
  const updated = await member.roles.add(vip.id);

  // Assert
  expect(refused).toMatchObject({ code: 50013 });
  expect(updated.roles.cache.has(vip.id)).toBe(true);
});

it("moves a role up to just below the moderator's own, and no higher", async () => {
  // Arrange
  const { discord, server, vip, helpers, mod, ranking } = await world();
  const seniors = discord.role(server, "seniors");
  const lead = discord.member(server, "Lead", { roles: [seniors] });
  const owner = discord.owner(server);
  owner.editRole(seniors, { permissions: Permission.ManageRoles });

  // Act
  lead.moveRole(vip, { below: seniors });
  await discord.waitForIdle();
  const higher = () => lead.moveRole(vip, { above: seniors });
  const pastTheBot = () => mod.moveRole(helpers, { above: "bot" });

  // Assert
  expect(ranking().slice(-3)).toEqual(["bot", "vip", "seniors"]);
  expect(higher).toThrow(
    "Lead can't move vip above seniors: it needs Manage Roles and a role above vip and seniors",
  );
  expect(pastTheBot).toThrow("Mod can't move helpers above bot");
});

it("finds a role the bot makes, for a moderator to move", async () => {
  // Arrange
  const { discord, server, guild, alice, owner, ranking } = await world();
  const made = await guild.roles.create({ name: "Red" });
  const member = await guild.members.fetch(alice.id);

  // Act
  const red = await discord.waitForRole(server, "Red");
  owner.moveRole(red, { above: "bot" });
  await discord.waitForIdle();

  // Assert
  expect(red.id).toBe(made.id);
  expect(ranking().slice(-2)).toEqual(["bot", "Red"]);
  await expect(member.roles.add(made)).rejects.toMatchObject({ code: 50013 });
});

it("names the server's roles when none matches", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("g");
  discord.role(server, "vip");
  const elsewhere = discord.guild("elsewhere");

  // Act
  const red = discord.waitForRole(server, "Red");
  const any = discord.waitForRole(elsewhere, /./);

  // Assert
  const failed = await Promise.allSettled([red, any]);
  expect(
    failed.map((f) => f.status === "rejected" && f.reason.message),
  ).toEqual([
    'discordjs-test-kit: no role in g matched "Red" within 2s. Roles there: vip',
    "discordjs-test-kit: no role in elsewhere matched /./ within 2s. It has no roles",
  ]);
});

it("says what's wrong with a move that can't be made", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("g");
  const vip = discord.role(server, "vip");
  const owner = discord.owner(server);

  // Act
  const besideItself = () => owner.moveRole(vip, { above: vip });
  const noBotRole = () => owner.moveRole(vip, { above: "bot" });
  const nowhere = () => owner.moveRole(vip, {} as never);

  // Assert
  expect(besideItself).toThrow("can't move vip above vip: that's one role");
  expect(noBotRole).toThrow(
    "the bot has no role in g: start it with permissions to give it one",
  );
  expect(nowhere).toThrow("moveRole needs { above } or { below }");
});

it("names a role that isn't in the server any more", async () => {
  // Arrange
  const { guild, vip, alice, owner } = await world();
  await guild.roles.delete(vip.id);

  // Act
  const given = () => owner.giveRole(alice, vip);

  // Assert
  expect(given).toThrow("g has no role vip: it was deleted");
});

it("names what editRole can't change", async () => {
  // Arrange
  const { vip, owner } = await world();

  // Act
  const colored = () => owner.editRole(vip, { color: 0xff0000 } as never);

  // Assert
  expect(colored).toThrow("editRole can't change color");
});

it("gives a role its color, whichever way the bot names it", async () => {
  // Arrange
  const { client, guild } = await world();
  const path = Routes.guildRoles(guild.id);

  // Act
  const red = await guild.roles.create({
    name: "red",
    colors: { primaryColor: 0xff0000 },
  });
  const created = red.color;
  await red.setColors({ primaryColor: 0x0000ff });
  const old = (await client.rest.post(path, {
    body: { name: "green", color: 0x00ff00 },
  })) as APIRole;

  // Assert
  expect([created, red.color]).toEqual([0xff0000, 0x0000ff]);
  expect(red.colors.secondaryColor).toBeNull();
  expect(old.colors.primary_color).toBe(0x00ff00);
});

it("gives a role two colors, or the holographic three, on a server with gradient roles", async () => {
  // Arrange
  const { guild } = await world(undefined, { gradientRoles: true });
  const { Primary, Secondary, Tertiary } = Constants.HolographicStyle;

  // Act
  const role = await guild.roles.create({
    name: "sunset",
    colors: { primaryColor: 0xff0000, secondaryColor: 0xffaa00 },
  });
  const created = { ...role.colors };
  await role.setColors({
    primaryColor: Primary,
    secondaryColor: Secondary,
    tertiaryColor: Tertiary,
  });

  // Assert
  expect(guild.features).toContain(GuildFeature.EnhancedRoleColors);
  expect(created).toEqual({
    primaryColor: 0xff0000,
    secondaryColor: 0xffaa00,
    tertiaryColor: null,
  });
  expect(role.colors.tertiaryColor).toBe(Tertiary);
});

it("refuses a role with two colors on a server without gradient roles", async () => {
  // Arrange
  const { guild } = await world();
  const role = await guild.roles.create({ name: "plain" });

  // Act
  const edited = role.setColors({ primaryColor: 1, secondaryColor: 2 });

  // Assert
  await expect(edited).rejects.toMatchObject({ code: 670006 });
  expect(guild.features).not.toContain(GuildFeature.EnhancedRoleColors);
});

it("knows the bot's own role, which nobody can hand out", async () => {
  // Arrange
  const { client, guild, vip, alice, owner } = await world();
  const own = guild.roles.botRoleFor(client.user!);

  // Act
  const member = await guild.members.fetch(alice.id);
  const given = client.rest.put(
    Routes.guildMemberRole(guild.id, alice.id, own!.id),
  );

  // Assert
  expect(own).toMatchObject({ name: "bot", managed: true });
  await expect(given).rejects.toMatchObject({ code: 50013 });
  expect(member.roles.cache.has(own!.id)).toBe(false);
  // As a test reaches it: a role the bot's own code found.
  const handle = { id: own!.id, name: own!.name } as typeof vip;
  expect(() => owner.giveRole(alice, handle)).toThrow(
    "bot is a bot's own role, which nobody can give or take",
  );
});

it("refuses a role's name over 100 characters and a color that isn't one", async () => {
  const { guild, client } = await world();
  const create = (body: object) =>
    client.rest.post(Routes.guildRoles(guild.id), { body });

  await expect(create({ name: "x".repeat(101) })).rejects.toThrow(
    "name[BASE_TYPE_BAD_LENGTH]",
  );
  await expect(create({ color: 0x1000000 })).rejects.toThrow(
    "color[NUMBER_TYPE_MAX]",
  );
});

it("takes a deleted role out of the channels' permissions, before the role goes", async () => {
  // Arrange
  const { discord, server, client, guild, vip } = await world(
    Permission.ManageRoles | Permission.ManageChannels,
  );
  const lounge = discord.textChannel(server, "lounge");
  const channel = await guild.channels.fetch(lounge.id);
  if (!channel || channel.isThread()) throw new Error("no lounge");
  await channel.permissionOverwrites.create(vip.id, { SendMessages: false });
  await expect
    .poll(() => channel.permissionOverwrites.cache.has(vip.id))
    .toBe(true);
  const heard: string[] = [];
  client.on(Events.ChannelUpdate, (_, after) => {
    if (!after.isDMBased())
      heard.push(`overwrites: ${after.permissionOverwrites.cache.size}`);
  });
  client.on(Events.GuildRoleDelete, ({ name }) => heard.push(name));

  // Act
  await guild.roles.delete(vip.id);

  // Assert
  await expect.poll(() => heard).toEqual(["overwrites: 0", "vip"]);
  const fetched = await guild.channels.fetch(lounge.id, { force: true });
  expect(fetched).toHaveProperty("permissionOverwrites.cache.size", 0);
});
