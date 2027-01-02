/** What a bot turns on in a server, and what boosts let it show. */
import {
  Client,
  Events,
  GatewayIntentBits,
  GuildFeature,
  Routes,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function start(
  options: { community?: boolean; boostLevel?: 1 | 2 | 3 },
  permissions = Permission.ManageGuild | Permission.ManageRoles,
) {
  const discord = await createDiscord();
  const server = discord.guild("Server", options);
  const general = discord.textChannel(server, "general");
  const staff = discord.textChannel(server, "staff");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    ...discord.clientOptions,
  });
  await discord.start(client, { permissions });
  const guild = client.guilds.cache.get(server.id)!;
  return { discord, server, general, staff, client, guild };
}

it("pauses a Community server's invites: nobody joins with one until the bot turns them on again", async () => {
  const { discord, server, general, guild } = await start({
    community: true,
  });
  const code = discord.owner(server).createInvite(general);
  await guild.disableInvites();
  expect(() => discord.member(server, "Raider", { invite: code })).toThrow(
    "its invites are paused",
  );
  expect(guild.features).toContain(GuildFeature.InvitesDisabled);
  await guild.disableInvites(false);
  discord.member(server, "Alice", { invite: code });
  await discord.waitForIdle();

  expect(guild.features).not.toContain(GuildFeature.InvitesDisabled);
  expect(guild.members.cache.some((m) => m.displayName === "Alice")).toBe(true);
});

it("refuses to pause the invites of a server that isn't a Community one, and ignores features a bot can't set", async () => {
  const { client, guild } = await start({});
  const set = (features: unknown) =>
    client.rest.patch(Routes.guild(guild.id), {
      body: { features },
    }) as Promise<{ features: string[] }>;

  await expect(set(["INVITES_DISABLED"])).rejects.toMatchObject({
    code: 50001,
  });
  await expect(set(["DISCOVERABLE"])).rejects.toMatchObject({ code: 50001 });
  await expect(set("x")).rejects.toThrow("Only iterables");
  expect((await set(["BANNER", "NOPE"])).features).toEqual([]);
});

it("turns Community on for a bot with Administrator, and not for one without", async () => {
  const plain = await start({});
  const admin = await start({}, Permission.Administrator);
  const body = ({ general, staff }: typeof admin) => ({
    features: [GuildFeature.Community],
    rulesChannel: general.id,
    publicUpdatesChannel: staff.id,
  });

  await expect(
    plain.guild.edit({ features: [GuildFeature.Community] }),
  ).rejects.toMatchObject({ code: 50001 });
  await admin.guild.edit(body(admin));
  const talks = await admin.guild.channels.create({ name: "Talks", type: 13 });

  expect(admin.guild.features).toContain("COMMUNITY");
  expect(talks.name).toBe("Talks");
});

it("shows what each Boost level gives among the server's features", async () => {
  const features = async (boostLevel: 1 | 2 | 3) =>
    (await start({ boostLevel })).guild.features;

  expect(await features(1)).toEqual(["ANIMATED_ICON", "INVITE_SPLASH"]);
  expect(await features(2)).toContain("ROLE_ICONS");
  expect(await features(2)).not.toContain("VANITY_URL");
  expect(await features(3)).toContain("VANITY_URL");
});

it("gives a role an icon from Boost level 2, and the server its banner", async () => {
  const { guild, client } = await start({ boostLevel: 2 });
  const fan = await guild.roles.create({ name: "Fan", unicodeEmoji: "🎉" });
  const heard: (string | null)[] = [];
  client.on(Events.GuildRoleUpdate, (_, now) =>
    heard.push(now.icon ?? now.unicodeEmoji),
  );

  expect(fan.unicodeEmoji).toBe("🎉");
  await fan.setUnicodeEmoji(null);
  await fan.setIcon(PNG);
  await guild.setBanner(PNG);

  expect(heard).toEqual([null, expect.stringMatching(/^[0-9a-f]{32}$/)]);
  expect(fan.iconURL()).toContain(`/role-icons/${fan.id}/`);
  expect(guild.bannerURL()).toContain(`/banners/${guild.id}/`);
});

it("refuses a role's icon below Boost level 2", async () => {
  const { guild } = await start({ boostLevel: 1 });

  await expect(
    guild.roles.create({ name: "Fan", unicodeEmoji: "🎉" }),
  ).rejects.toMatchObject({ code: 50101 });
});
