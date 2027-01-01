import { once } from "node:events";
import {
  Client,
  Events,
  GatewayDispatchEvents,
  type GatewayDispatchPayload,
  GatewayIntentBits,
  GuildFeature,
  GuildOnboardingPromptType,
  Routes,
} from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscord } from "../src/index.js";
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

async function login() {
  client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
}

it("shows a guild's onboarding as switched off", async () => {
  // Arrange
  const guild = mock.createGuild("g");
  await login();

  // Act
  const onboarding = await client.guilds.cache.get(guild.id)!.fetchOnboarding();

  // Assert
  expect([onboarding.enabled, onboarding.prompts.size]).toEqual([false, 0]);
});

it("refuses the settings a bot without Manage Server can't read or change", async () => {
  // Arrange
  const guild = mock.createGuild("g");
  await login();
  const cached = client.guilds.cache.get(guild.id)!;

  // Act
  const reads = [
    cached.fetchWelcomeScreen(),
    cached.fetchVanityData(),
    cached.fetchIntegrations(),
    cached.editWelcomeScreen({ description: "hi" }),
    cached.editOnboarding({ enabled: false }),
    client.rest.patch(Routes.guildMemberVerification(guild.id), {
      body: { enabled: false },
    }),
    client.guilds.setIncidentActions(guild.id, { invitesDisabledUntil: null }),
  ];

  // Assert
  await expect(reads[0]).rejects.toMatchObject({ code: 10069 });
  for (const refused of reads.slice(1))
    await expect(refused).rejects.toMatchObject({ code: 50013 });
});

it("answers member verification, a missing integration and a disabled widget image as Discord does", async () => {
  // Arrange
  const guild = mock.createGuild("g");
  await login();

  // Act
  const verification = client.rest.get(
    Routes.guildMemberVerification(guild.id),
  );
  const integration = client.rest.delete(
    Routes.guildIntegration(guild.id, "1"),
  );
  const image = client.rest.get(Routes.guildWidgetImage(guild.id));

  // Assert
  await expect(verification).rejects.toMatchObject({
    status: 403,
    code: 10004,
  });
  await expect(integration).rejects.toMatchObject({ code: 10005 });
  await expect(image).rejects.toMatchObject({ status: 404, code: 10004 });
});

it("lists the bots' integrations to a bot with Manage Server", async () => {
  // Arrange
  const guild = mock.createGuild("g");
  mock.grantBot(Permission.ManageGuild);
  const music = mock.createUser("music", { bot: true });
  mock.addMember(guild, music);
  mock.addMember(guild, mock.createUser("alice"));
  await login();
  const cached = client.guilds.cache.get(guild.id)!;

  // Act
  const listed = await cached.fetchIntegrations();

  // Assert
  expect(listed.map((i) => [i.name, i.type, i.application?.bot?.id])).toEqual([
    ["bot", "discord", client.user!.id],
    ["music", "discord", music.id],
  ]);
  expect([...(await cached.fetchIntegrations()).keys()]).toEqual([
    ...listed.keys(),
  ]);
});

it("pauses invites and DMs for up to a day", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const invite = discord.owner(server).createInvite(general);
  client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(client, {
    commands: [],
    permissions: Permission.ManageGuild,
  });
  const guild = client.guilds.cache.get(server.id)!;
  const pause = (hours: number) =>
    guild.setIncidentActions({
      invitesDisabledUntil: new Date(Date.now() + hours * 3_600_000),
    });
  const updated = once(client, Events.GuildUpdate);
  const sent: unknown[] = [];
  client.on(Events.Raw, (packet: GatewayDispatchPayload) => {
    if (packet.t === GatewayDispatchEvents.GuildUpdate)
      sent.push(packet.d.incidents_data);
  });

  // Act
  const paused = await pause(2);
  const refused = [pause(25), pause(-1)];

  // Assert
  await updated;
  expect(guild.incidentsData?.invitesDisabledUntil).toEqual(
    paused.invitesDisabledUntil,
  );
  await expect(refused[0]).rejects.toThrow(
    "invites_disabled_until[INVALID_INVITES_DISABLED_UNTIL_TIME_TOO_FAR]: Invites disabled time cannot exceed 24 hours into the future",
  );
  await expect(refused[1]).rejects.toThrow(
    "invites_disabled_until[INVALID_INVITES_DISABLED_UNTIL_TIME]: Invites disabled until time must be in the future",
  );
  expect(() => discord.member(server, "raider", { invite })).toThrow(
    "raider can't join SIN: its invites are paused until",
  );
  await guild.setIncidentActions({ invitesDisabledUntil: null });
  expect(discord.member(server, "alice", { invite }).name).toBe("alice");
  // The gateway's record has five fields where the answer above has three. Ending the pause empties it.
  await expect
    .poll(() => sent.at(-1))
    .toEqual({
      invites_disabled_until: null,
      dms_disabled_until: null,
      lockdown_duration_hours: null,
      raid_detected_at: null,
      dm_spam_detected_at: null,
    });
});

it("sets a Community server's welcome screen, and refuses another server one", async () => {
  // Arrange
  const guild = mock.createGuild("g", { community: true });
  const plain = mock.createGuild("plain");
  const rules = mock.createTextChannel(guild, "rules");
  mock.grantBot(Permission.ManageGuild);
  await login();
  const cached = client.guilds.cache.get(guild.id)!;
  const updated = once(client, Events.GuildUpdate);

  // Act
  const screen = await cached.editWelcomeScreen({
    enabled: true,
    description: "Hi",
    welcomeChannels: [{ channel: rules.id, description: "Start", emoji: "👋" }],
  });

  // Assert
  await updated;
  expect([screen.description, screen.enabled]).toEqual(["Hi", true]);
  const read = await cached.fetchWelcomeScreen();
  expect(
    read.welcomeChannels.map((c) => [c.channelId, c.description, c.emoji.name]),
  ).toEqual([[rules.id, "Start", "👋"]]);
  expect(cached.features).toContain(GuildFeature.WelcomeScreenEnabled);
  await expect(
    client.guilds.cache.get(plain.id)!.editWelcomeScreen({ enabled: false }),
  ).rejects.toMatchObject({ status: 403, code: 50001 });
});

it("keeps a Community server's onboarding, and switches it on once enough channels are open", async () => {
  // Arrange
  const guild = mock.createGuild("g", { community: true });
  const channels = Array.from({ length: 7 }, (_, i) =>
    mock.createTextChannel(guild, `c${i}`),
  );
  const red = mock.createRole(guild, "red", 0n, []);
  mock.grantBot(Permission.ManageGuild | Permission.ManageRoles);
  await login();
  const cached = client.guilds.cache.get(guild.id)!;
  const prompts = [
    {
      title: "Colour",
      singleSelect: true,
      type: GuildOnboardingPromptType.MultipleChoice,
      options: [{ title: "Red", roles: [red.id], emoji: "🔴" }],
    },
  ];

  // Act
  const saved = await cached.editOnboarding({ prompts });
  const tooFew = cached.editOnboarding({
    enabled: true,
    defaultChannels: channels.slice(1).map((c) => c.id),
  });

  // Assert
  const option = saved.prompts.first()!.options.first()!;
  expect([option.title, option.emoji?.name, [...option.roles.keys()]]).toEqual([
    "Red",
    "🔴",
    [red.id],
  ]);
  await expect(tooFew).rejects.toMatchObject({ code: 350000 });
  const on = await cached.editOnboarding({
    enabled: true,
    defaultChannels: channels.map((c) => c.id),
  });
  expect([on.enabled, [...on.prompts.keys()]]).toEqual([
    true,
    [...saved.prompts.keys()],
  ]);
  expect((await cached.fetchOnboarding()).defaultChannels.size).toBe(7);
});

it("tells the bot the system channel is no longer set when it's deleted, before the channel goes", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("g");
  const welcome = discord.textChannel(server, "welcome");
  const bot = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(bot, {
    permissions: Permission.ManageGuild | Permission.ManageChannels,
  });
  const guild = await bot.guilds.cache
    .get(server.id)!
    .setSystemChannel(welcome.id);
  const heard: string[] = [];
  bot.on(Events.GuildUpdate, (before, after) =>
    heard.push(`${before.systemChannelId} → ${after.systemChannelId}`),
  );
  bot.on(Events.ChannelDelete, ({ id }) => heard.push(`deleted ${id}`));

  // Act
  await guild.channels.delete(welcome.id);

  // Assert
  await expect
    .poll(() => heard)
    .toEqual([`${welcome.id} → null`, `deleted ${welcome.id}`]);
});
