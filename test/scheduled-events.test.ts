import { once } from "node:events";
import {
  Client,
  Events,
  GatewayIntentBits,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  GuildScheduledEventRecurrenceRuleFrequency as Every,
  GuildScheduledEventStatus,
  type GuildScheduledEventRecurrenceRuleOptions,
} from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscord } from "../src/index.js";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";
import { Permission } from "../src/internal/payloads.js";
import {
  createScheduledEvent,
  deleteScheduledEvent,
  editScheduledEvent,
  setInterest,
} from "../src/internal/scheduled-events.js";

let mock: DiscordMock;
let client: Client;

beforeEach(async () => {
  mock = await createDiscordMock();
});

afterEach(async () => {
  await client?.destroy();
  await mock.close();
});

async function login(intents: GatewayIntentBits[]) {
  client = new Client({ intents, ...mock.clientOptions });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
}

const start = new Date(Date.now() + 86_400_000);

it("tells the bot when a member creates, edits and deletes an event", async () => {
  const guild = mock.createGuild("g");
  const lobby = mock.createVoiceChannel(guild, "lobby");
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  mock.createRole(guild, "hosts", Permission.CreateEvents, [alice]);
  await login([
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildScheduledEvents,
  ]);

  const created = once(client, Events.GuildScheduledEventCreate);
  const event = createScheduledEvent(mock, guild, alice, {
    name: "Raid night",
    start,
    place: { channel: lobby },
  });
  const [heard] = await created;
  // discord.js patches the cached event in place, so read it before the edit.
  expect([heard.name, heard.creatorId, heard.channelId]).toEqual([
    "Raid night",
    alice.id,
    lobby.id,
  ]);
  expect(heard.entityType).toBe(GuildScheduledEventEntityType.Voice);
  expect(heard.scheduledStartTimestamp).toBe(start.getTime());
  const updated = once(client, Events.GuildScheduledEventUpdate);
  editScheduledEvent(mock, guild, alice, event, { name: "Raid night 2" });
  const [before, after] = await updated;
  const deleted = once(client, Events.GuildScheduledEventDelete);
  deleteScheduledEvent(mock, guild, alice, event);
  await deleted;

  expect([before?.name, after.name]).toEqual(["Raid night", "Raid night 2"]);
  expect(client.guilds.cache.get(guild.id)!.scheduledEvents.cache.size).toBe(0);
});

it("refuses an event from a member without Create Events, and someone else's edit without Manage Events", async () => {
  const guild = mock.createGuild("g");
  const alice = mock.createUser("alice");
  const bob = mock.createUser("bob");
  mock.addMember(guild, alice);
  mock.addMember(guild, bob);
  mock.createRole(guild, "hosts", Permission.CreateEvents, [alice, bob]);

  expect(() =>
    createScheduledEvent(mock, guild, mock.createUser("carol"), {
      name: "x",
      start,
      place: { location: "the park" },
    }),
  ).toThrow("without Create Events");
  const event = createScheduledEvent(mock, guild, alice, {
    name: "Meetup",
    start,
    place: { location: "the park" },
  });

  expect(() =>
    editScheduledEvent(mock, guild, bob, event, { name: "mine" }),
  ).toThrow("without Manage Events");
});

it("lists the guild's events, with ones made before the bot connected in its guild", async () => {
  const guild = mock.createGuild("g");
  const owner = mock.state.requireUser(guild.ownerId);
  const event = createScheduledEvent(mock, guild, owner, {
    name: "Meetup",
    start,
    place: { location: "the park" },
  });
  await login([GatewayIntentBits.Guilds]);
  const cached = client.guilds.cache.get(guild.id)!;

  const fetched = await cached.scheduledEvents.fetch({ withUserCount: true });
  const one = await cached.scheduledEvents.fetch({
    guildScheduledEvent: event.id,
    force: true,
  });

  expect(cached.scheduledEvents.cache.has(event.id)).toBe(true);
  expect(fetched.map((e) => e.entityMetadata?.location)).toEqual(["the park"]);
  expect(one.scheduledEndTimestamp).toBe(start.getTime() + 3_600_000);
  await expect(
    cached.scheduledEvents.fetch({ guildScheduledEvent: "1", force: true }),
  ).rejects.toMatchObject({ code: 10070 });
  mock.assertNoUnhandledRequests();
});

async function botWithEvents(botPermissions: bigint) {
  const record = mock.createGuild("g");
  const lobby = mock.createVoiceChannel(record, "lobby");
  const alice = mock.createUser("alice");
  mock.addMember(record, alice);
  mock.grantBot(botPermissions);
  await login([
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildScheduledEvents,
  ]);
  const guild = client.guilds.cache.get(record.id)!;
  return { record, guild, lobby, alice };
}

const HOST =
  Permission.CreateEvents | Permission.ViewChannel | Permission.Connect;

const tournament = {
  name: "Tournament",
  scheduledStartTime: start,
  scheduledEndTime: new Date(start.getTime() + 7_200_000),
  privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
  entityType: GuildScheduledEventEntityType.External,
  entityMetadata: { location: "Lobby 3" },
} as const;

it("creates an event at a place outside Discord, without the bot among the interested", async () => {
  // Arrange
  const { guild } = await botWithEvents(HOST);
  const created = once(client, Events.GuildScheduledEventCreate);

  // Act
  const event = await guild.scheduledEvents.create(tournament);

  // Assert
  expect([event.creatorId, event.entityMetadata?.location]).toEqual([
    client.user!.id,
    "Lobby 3",
  ]);
  expect((await created)[0].id).toBe(event.id);
  expect((await event.fetchSubscribers()).size).toBe(0);
});

// A 1x1 PNG, as discord.js sends an image: a buffer it turns into a data URI.
const GIF = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const COVER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

it("creates an event with a cover image, and replaces the cover", async () => {
  // Arrange
  const { guild } = await botWithEvents(HOST);
  const event = await guild.scheduledEvents.create({
    ...tournament,
    image: COVER,
  });
  const first = event.image;

  // Act
  const edited = await event.edit({
    image: `data:image/gif;base64,${GIF}`,
  });

  // Assert
  expect(first).toMatch(/^[0-9a-f]{32}$/);
  expect(edited.image).toMatch(/^[0-9a-f]{32}$/);
  expect(edited.image).not.toBe(first);
  expect(edited.coverImageURL()).toContain(
    `/guild-events/${event.id}/${edited.image}`,
  );
});

it("leaves an event without a cover when it isn't an image", async () => {
  // Arrange
  const { guild } = await botWithEvents(HOST);

  // Act
  const created = await guild.scheduledEvents.create({
    ...tournament,
    image: "data:text/plain;base64,aGk=",
  });

  // Assert
  expect(created.image).toBeNull();
});

it("creates an event in a voice channel", async () => {
  // Arrange
  const { guild, lobby } = await botWithEvents(HOST);

  // Act
  const event = await guild.scheduledEvents.create({
    name: "Raid night",
    scheduledStartTime: start,
    privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
    entityType: GuildScheduledEventEntityType.Voice,
    channel: lobby.id,
  });

  // Assert
  expect(event.channelId).toBe(lobby.id);
});

it("refuses a place event without an end time", async () => {
  // Arrange
  const { guild } = await botWithEvents(HOST);

  // Act
  const created = guild.scheduledEvents.create({
    ...tournament,
    scheduledEndTime: undefined,
  });

  // Assert
  await expect(created).rejects.toMatchObject({ code: 50035 });
});

it("refuses to create an event without Create Events", async () => {
  // Arrange
  const { guild } = await botWithEvents(0n);

  // Act
  const created = guild.scheduledEvents.create(tournament);

  // Assert
  await expect(created).rejects.toMatchObject({ code: 50013 });
});

it("starts the bot's event, and the bot hears the update", async () => {
  // Arrange
  const { guild } = await botWithEvents(HOST);
  const event = await guild.scheduledEvents.create(tournament);
  const updated = once(client, Events.GuildScheduledEventUpdate);

  // Act
  await event.setStatus(GuildScheduledEventStatus.Active);

  // Assert
  expect((await updated)[1].status).toBe(GuildScheduledEventStatus.Active);
});

it("refuses to restart a completed event", async () => {
  // Arrange
  const { guild } = await botWithEvents(HOST);
  const event = await guild.scheduledEvents.create(tournament);
  await event.setStatus(GuildScheduledEventStatus.Active);
  await event.setStatus(GuildScheduledEventStatus.Completed);

  // Act
  const restarted = guild.scheduledEvents.edit(event.id, {
    status: GuildScheduledEventStatus.Active,
  });

  // Assert
  await expect(restarted).rejects.toMatchObject({
    code: 180000,
    status: 403,
  });
});

it("refuses to edit someone else's event without Manage Events", async () => {
  // Arrange
  const { record, guild, alice } = await botWithEvents(HOST);
  mock.createRole(record, "hosts", Permission.CreateEvents, [alice]);
  const theirs = createScheduledEvent(mock, record, alice, {
    name: "Movie night",
    start,
    place: { location: "Cinema" },
  });

  // Act
  const renamed = guild.scheduledEvents.edit(theirs.id, { name: "Mine now" });

  // Assert
  await expect(renamed).rejects.toMatchObject({ code: 50013 });
});

it("deletes the bot's event", async () => {
  // Arrange
  const { guild } = await botWithEvents(HOST);
  const event = await guild.scheduledEvents.create(tournament);
  const deleted = once(client, Events.GuildScheduledEventDelete);

  // Act
  await event.delete();

  // Assert
  expect((await deleted)[0].id).toBe(event.id);
});

it("tells the bot when a member marks an event Interested, and lists them with their member", async () => {
  // Arrange
  const { record, guild, alice } = await botWithEvents(HOST);
  const event = await guild.scheduledEvents.create(tournament);
  // discord.js drops the event for a user it hasn't cached, unless the bot enables Partials.User.
  await client.users.fetch(alice.id);
  const added = once(client, Events.GuildScheduledEventUserAdd);

  // Act
  setInterest(
    mock,
    record,
    alice,
    mock.state.scheduledEvents.get(event.id)!,
    true,
  );

  // Assert
  const [, user] = await added;
  expect(user.id).toBe(alice.id);
  const subscribers = await event.fetchSubscribers({ withMember: true });
  expect(subscribers.get(alice.id)?.member?.id).toBe(alice.id);
});

it("tells the bot when a member takes Interested back", async () => {
  // Arrange
  const { record, guild, alice } = await botWithEvents(HOST);
  const event = await guild.scheduledEvents.create(tournament);
  const stored = mock.state.scheduledEvents.get(event.id)!;
  setInterest(mock, record, alice, stored, true);
  await client.users.fetch(alice.id);
  const removed = once(client, Events.GuildScheduledEventUserRemove);

  // Act
  setInterest(mock, record, alice, stored, false);

  // Assert
  expect((await removed)[1].id).toBe(alice.id);
});

it("schedules an event on a stage, for a bot that could moderate it", async () => {
  // Arrange
  const guild = mock.createGuild("g", { community: true });
  const stage = mock.createStageChannel(guild, "stage");
  const lobby = mock.createVoiceChannel(guild, "lobby");
  mock.grantBot(Permission.CreateEvents);
  await login([GatewayIntentBits.Guilds]);
  const events = client.guilds.cache.get(guild.id)!.scheduledEvents;
  const create = (channel: string) =>
    events.create({
      name: "Town hall",
      scheduledStartTime: start,
      privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
      entityType: GuildScheduledEventEntityType.StageInstance,
      channel,
    });

  // Act
  const refused = create(stage.id);

  // Assert
  await expect(refused).rejects.toMatchObject({ code: 50013 });
  mock.grantBot(
    Permission.ManageChannels | Permission.MuteMembers | Permission.MoveMembers,
  );
  const event = await create(stage.id);
  expect([event.channelId, event.entityType]).toEqual([
    stage.id,
    GuildScheduledEventEntityType.StageInstance,
  ]);
  expect((await event.edit({ name: "Q&A" })).name).toBe("Q&A");
  await expect(create(lobby.id)).rejects.toThrow(
    "channel_id[GUILD_SCHEDULED_EVENT_INVALID_CHANNEL_TYPE]: Invalid channel type for event.",
  );
});

/** A server where the bot can create events, and a Sunday at noon to start them on. */
async function calendar() {
  const guild = mock.createGuild("g");
  mock.grantBot(Permission.CreateEvents);
  await login([GatewayIntentBits.Guilds]);
  const sunday = new Date();
  sunday.setUTCHours(12, 0, 0, 0);
  sunday.setUTCDate(sunday.getUTCDate() + 14 - sunday.getUTCDay());
  const { scheduledEvents } = client.guilds.cache.get(guild.id)!;
  const create = (rule: object) =>
    scheduledEvents.create({
      name: "Raid night",
      scheduledStartTime: sunday,
      scheduledEndTime: sunday.getTime() + 3_600_000,
      privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
      entityType: GuildScheduledEventEntityType.External,
      entityMetadata: { location: "The arcade" },
      recurrenceRule: {
        startAt: sunday,
        ...rule,
      } as GuildScheduledEventRecurrenceRuleOptions,
    });
  return { sunday, create };
}

const days = 86_400_000;

// The test guild moved each of these the same way, 2026-12-31.
it.each([
  ["each day", { frequency: Every.Daily, interval: 1 }, 1],
  [
    "Tuesday to Saturday",
    { frequency: Every.Daily, interval: 1, byWeekday: [5, 1, 2, 3, 4] },
    2,
  ],
  ["each week", { frequency: Every.Weekly, interval: 1, byWeekday: [6] }, 7],
  ["each Tuesday", { frequency: Every.Weekly, interval: 1, byWeekday: [1] }, 2],
  [
    "every other week",
    { frequency: Every.Weekly, interval: 2, byWeekday: [6] },
    14,
  ],
] as const)(
  "schedules an event that repeats %s for its next date when it ends",
  async (_, rule, later) => {
    // Arrange
    const { sunday, create } = await calendar();
    const event = await create(rule);

    // Act
    await event.edit({ status: GuildScheduledEventStatus.Active });
    const ended = await event.edit({
      status: GuildScheduledEventStatus.Completed,
    });

    // Assert
    expect(ended.status).toBe(GuildScheduledEventStatus.Scheduled);
    expect(ended.scheduledStartTimestamp! - sunday.getTime()).toBe(
      later * days,
    );
    expect(ended.scheduledEndTimestamp! - ended.scheduledStartTimestamp!).toBe(
      3_600_000,
    );
    expect(ended.recurrenceRule!.startTimestamp).toBe(sunday.getTime());
  },
);

it("schedules a monthly event on the same weekday of the next month, and a yearly one a year later", async () => {
  // Arrange
  const { sunday, create } = await calendar();
  const nth = Math.min(4, Math.ceil(sunday.getUTCDate() / 7)) as 1 | 2 | 3 | 4;
  const end = async (event: Awaited<ReturnType<typeof create>>) => {
    await event.edit({ status: GuildScheduledEventStatus.Active });
    await event.edit({ status: GuildScheduledEventStatus.Completed });
    return event.scheduledStartAt!;
  };

  // Act
  const monthly = await end(
    await create({
      frequency: Every.Monthly,
      interval: 1,
      byNWeekday: [{ n: nth, day: 6 }],
    }),
  );
  const yearly = await end(
    await create({
      frequency: Every.Yearly,
      interval: 1,
      byMonth: [3],
      byMonthDay: [14],
    }),
  );

  // Assert
  expect(monthly.getTime()).toBeGreaterThan(sunday.getTime());
  expect([monthly.getUTCDay(), Math.ceil(monthly.getUTCDate() / 7)]).toEqual([
    0,
    nth,
  ]);
  expect([yearly.getUTCMonth() + 1, yearly.getUTCDate()]).toEqual([3, 14]);
});

it("ends a repeating event for good when it's canceled or stops repeating", async () => {
  // Arrange
  const { create } = await calendar();
  const canceled = await create({ frequency: Every.Daily, interval: 1 });
  const stopped = await create({ frequency: Every.Daily, interval: 1 });

  // Act
  await canceled.edit({ status: GuildScheduledEventStatus.Canceled });
  await stopped.edit({
    status: GuildScheduledEventStatus.Active,
    recurrenceRule: null,
  });
  await stopped.edit({ status: GuildScheduledEventStatus.Completed });

  // Assert
  expect(canceled.status).toBe(GuildScheduledEventStatus.Canceled);
  expect(stopped.status).toBe(GuildScheduledEventStatus.Completed);
});

// As the test guild answered, 2026-12-31.
it.each([
  ["_UNSUPPORTED", { frequency: Every.Daily, interval: 2 }],
  ["_UNSUPPORTED", { frequency: Every.Weekly, interval: 3 }],
  ["_WEEKLY", { frequency: Every.Weekly, interval: 1, byWeekday: [0, 1] }],
  ["_WEEKDAY", { frequency: Every.Daily, interval: 1, byWeekday: [0, 2] }],
  [
    "_MONTHLY",
    { frequency: Every.Weekly, interval: 1, byNWeekday: [{ n: 1, day: 6 }] },
  ],
  ["_YEARLY", { frequency: Every.Yearly, interval: 1, byMonth: [1] }],
  [
    'Value "8" is not a valid enum value',
    { frequency: Every.Weekly, interval: 1, byWeekday: [8] },
  ],
  [
    "int32 value should be less than or equal to 5",
    { frequency: Every.Monthly, interval: 1, byNWeekday: [{ n: 6, day: 6 }] },
  ],
  ['Value "9" is not a valid enum value', { frequency: 9, interval: 1 }],
])("refuses a rule with %s", async (why, rule) => {
  // Arrange
  const { create } = await calendar();

  // Act
  const created = create(rule);

  // Assert
  await expect(created).rejects.toThrow(why);
});

it("tells the bot nothing of an event in a voice channel it can't see", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("g");
  const staff = discord.voiceChannel(server, "staff");
  const lobby = discord.voiceChannel(server, "lobby");
  const owner = discord.owner(server);
  const bot = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildScheduledEvents],
    ...discord.clientOptions,
  });
  await discord.start(bot);
  discord.deny(staff, "bot", Permission.ViewChannel);
  const heard: unknown[] = [];
  bot.on(Events.GuildScheduledEventCreate, ({ name }) => heard.push(name));
  bot.on(Events.GuildScheduledEventDelete, ({ name }) => heard.push(name));

  // Act
  owner.deleteEvent(owner.createEvent("Staff meeting", staff, start));
  owner.createEvent("Game night", lobby, start);

  // Assert
  await expect.poll(() => heard).toContain("Game night");
  expect(heard).toEqual(["Game night"]);
});
