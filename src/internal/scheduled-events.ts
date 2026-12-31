import {
  AuditLogEvent,
  ChannelType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  GuildScheduledEventStatus,
  type APIChannel,
  type APIGuildScheduledEvent,
  type APIUser,
} from "discord-api-types/v10";
import { reasonOf, recordAudit } from "./audit.js";
import { pictureFrom } from "./images.js";
import {
  dateProblems,
  formError,
  lengthOf,
  limitProblems,
  notInEnum,
  REQUIRED,
  tooLong,
  type Problem,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import {
  malformedRule,
  nextOccurrence,
  storedRule,
  unsupportedRule,
} from "./recurrence.js";
import { respond, type RestHandler } from "./rest.js";
import { snowflake } from "./snowflake.js";
import type { GuildRecord } from "./state.js";

// Guild scheduled events that members create in the Discord app. Sources: discord-api-docs
// resources/guild-scheduled-event (the object, field requirements by entity type, List and Get,
// Permissions Requirements), events/gateway-events (Guild Scheduled Event Create, Update, Delete:
// "The inner payload is a guild scheduled event object"), events/gateway (GUILD_SCHEDULED_EVENTS),
// resources/audit-log (GUILD_SCHEDULED_EVENT_CREATE 100, UPDATE 101, DELETE 102), and
// docs.discord.food/resources/guild-scheduled-event for the bot's Create, Modify and Delete and
// List Guild Scheduled Event Users. Exceptions to a recurring event aren't modelled.

/** Where an event happens: a voice channel, or a place outside Discord. */
export type EventPlace = { channel: APIChannel } | { location: string };

export interface EventInput {
  name: string;
  start: Date;
  place: EventPlace;
  description?: string;
}

export const isoDate = (value: unknown) =>
  value == null ? null : new Date(String(value)).toISOString();

/** Where an external event is. A voice event's is an empty object once it's edited (test guild, 2026-12-29). */
const placeOf = (metadata: unknown) =>
  ({
    ...(metadata as { location?: string } | null),
  }) as APIGuildScheduledEvent["entity_metadata"];

const unknownEvent = () =>
  respond.error(404, 10070, "Unknown Guild Scheduled Event");

/**
 * Permissions Requirements: a VOICE event needs CREATE_EVENTS, VIEW_CHANNEL and CONNECT in its
 * channel; an EXTERNAL one CREATE_EVENTS in the guild. Editing or deleting someone else's event
 * needs MANAGE_EVENTS in place of CREATE_EVENTS.
 */
/** Why `userId` can't act on `event`, or undefined when they can. */
function eventPermissionProblem(
  mock: DiscordMock,
  guild: GuildRecord,
  userId: string,
  event: { channel_id: string | null; creator_id?: string | null },
) {
  const channel = event.channel_id
    ? mock.state.requireChannel(event.channel_id)
    : undefined;
  const perms = computePermissions(mock.state, guild, userId, channel);
  const own = !event.creator_id || event.creator_id === userId;
  const manage = own
    ? Permission.CreateEvents | Permission.ManageEvents
    : Permission.ManageEvents;
  // "Permissions for events with entity_type: STAGE_INSTANCE" are a stage moderator's.
  const [needed, names] =
    channel?.type === ChannelType.GuildStageVoice
      ? [
          Permission.ViewChannel |
            Permission.ManageChannels |
            Permission.MuteMembers |
            Permission.MoveMembers,
          "View Channel, Manage Channels, Mute Members and Move Members",
        ]
      : [
          Permission.ViewChannel | Permission.Connect,
          "View Channel and Connect",
        ];
  if (!(perms & manage) || (channel && (perms & needed) !== needed))
    return `${own ? "Create Events" : "Manage Events"}${channel ? `, ${names} in its channel` : ""}`;
  return undefined;
}

function requireEventPermissions(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  event: { channel_id: string | null; creator_id?: string | null },
  verb: string,
) {
  const missing = eventPermissionProblem(mock, guild, user.id, event);
  if (missing)
    throw new Error(
      `discordjs-test-kit: ${user.username} can't ${verb} that event without ${missing}`,
    );
}

function announce(
  mock: DiscordMock,
  t:
    | GatewayDispatchEvents.GuildScheduledEventCreate
    | GatewayDispatchEvents.GuildScheduledEventUpdate
    | GatewayDispatchEvents.GuildScheduledEventDelete,
  event: APIGuildScheduledEvent,
) {
  // Every bot in the guild with the intent hears it, whatever the event's channel (inferred, not
  // checked: the docs name no permission for receiving it). Without `creator`: contract run
  // 45912869868 got none on create, update or delete of the bot's own event; for an event a
  // user made, inferred.
  const { creator: _, ...sent } = event;
  mock.gateway.dispatch(t, sent, GatewayIntentBits.GuildScheduledEvents);
}

/** `user` creates a scheduled event in `guild`, as from the Discord app. */
export function createScheduledEvent(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  input: EventInput,
): APIGuildScheduledEvent {
  const channel = "channel" in input.place ? input.place.channel : undefined;
  const stage = channel?.type === ChannelType.GuildStageVoice;
  if (channel && !stage && channel.type !== ChannelType.GuildVoice)
    throw new Error(
      "discordjs-test-kit: an event's channel must be a voice or a stage channel",
    );
  if (lengthOf(input.name) < 1 || lengthOf(input.name) > 100)
    throw new Error("discordjs-test-kit: an event's name is 1-100 characters");
  requireEventPermissions(
    mock,
    guild,
    user,
    { channel_id: channel?.id ?? null },
    "create",
  );
  const event: APIGuildScheduledEvent = {
    id: snowflake(),
    guild_id: guild.id,
    channel_id: channel?.id ?? null,
    creator_id: user.id,
    creator: user,
    name: input.name,
    description: input.description ?? null,
    scheduled_start_time: input.start.toISOString(),
    // EXTERNAL requires an end time; the Discord app's default isn't documented, so the Mock
    // ends a place event an hour after it starts.
    scheduled_end_time: channel
      ? null
      : new Date(input.start.getTime() + 3_600_000).toISOString(),
    privacy_level: GuildScheduledEventPrivacyLevel.GuildOnly,
    status: GuildScheduledEventStatus.Scheduled,
    entity_type: stage
      ? GuildScheduledEventEntityType.StageInstance
      : channel
        ? GuildScheduledEventEntityType.Voice
        : GuildScheduledEventEntityType.External,
    entity_id: null,
    entity_metadata:
      "location" in input.place ? { location: input.place.location } : null,
    image: null,
    recurrence_rule: null,
    // Sent by Discord on every event (contract run 45099526148); not in discord-api-types.
    sku_ids: [],
    guild_scheduled_event_exceptions: [],
  } as APIGuildScheduledEvent;
  addEvent(mock, guild, user.id, event);
  return event;
}

/**
 * Stores a new event, announces it and audits it. "Creating an event will automatically add you
 * as a subscriber", though not a bot: the test guild counted 0 (2026-12-29). Whether that subscription is
 * announced too is undocumented, so it isn't (inferred).
 */
function addEvent(
  mock: DiscordMock,
  guild: GuildRecord,
  creatorId: string,
  event: APIGuildScheduledEvent,
  reason?: string,
) {
  mock.state.scheduledEvents.set(event.id, event);
  mock.state.eventSubscribers.set(
    event.id,
    new Set(creatorId === mock.state.bot.id ? [] : [creatorId]),
  );
  announce(mock, GatewayDispatchEvents.GuildScheduledEventCreate, event);
  recordAudit(mock, guild, {
    action_type: AuditLogEvent.GuildScheduledEventCreate,
    user_id: creatorId,
    target_id: event.id,
    changes: [{ key: "name", new_value: event.name }],
    reason,
  });
}

/** `user` edits `event`'s name, description or start time. */
export function editScheduledEvent(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  event: APIGuildScheduledEvent,
  changes: {
    name?: string | undefined;
    description?: string | undefined;
    start?: Date | undefined;
  },
) {
  requireEventPermissions(mock, guild, user, event, "edit");
  // Status transitions: a COMPLETED or CANCELED event "can no longer be updated".
  if (event.status !== GuildScheduledEventStatus.Scheduled)
    throw new Error("discordjs-test-kit: only a scheduled event can be edited");
  const before = { ...event };
  if (changes.name !== undefined) event.name = changes.name;
  if (changes.description !== undefined)
    event.description = changes.description;
  if (changes.start) {
    const shift =
      changes.start.getTime() - Date.parse(event.scheduled_start_time);
    event.scheduled_start_time = changes.start.toISOString();
    if (event.scheduled_end_time)
      event.scheduled_end_time = new Date(
        Date.parse(event.scheduled_end_time) + shift,
      ).toISOString();
  }
  announce(mock, GatewayDispatchEvents.GuildScheduledEventUpdate, event);
  recordAudit(mock, guild, {
    action_type: AuditLogEvent.GuildScheduledEventUpdate,
    user_id: user.id,
    target_id: event.id,
    changes: (["name", "description", "scheduled_start_time"] as const)
      .filter((key) => before[key] !== event[key])
      .map(
        (key) =>
          ({ key, old_value: before[key], new_value: event[key] }) as never,
      ),
  });
}

/** `user` deletes `event`. */
export function deleteScheduledEvent(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  event: APIGuildScheduledEvent,
) {
  requireEventPermissions(mock, guild, user, event, "delete");
  removeEvent(mock, guild, user.id, event);
}

function removeEvent(
  mock: DiscordMock,
  guild: GuildRecord,
  userId: string,
  event: APIGuildScheduledEvent,
  reason?: string,
) {
  mock.state.deleteScheduledEvent(event.id);
  announce(mock, GatewayDispatchEvents.GuildScheduledEventDelete, event);
  recordAudit(mock, guild, {
    action_type: AuditLogEvent.GuildScheduledEventDelete,
    user_id: userId,
    target_id: event.id,
    changes: [{ key: "name", old_value: event.name }],
    reason,
  });
}

/**
 * `user` marks `event` Interested, or takes it back; the bot hears GUILD_SCHEDULED_EVENT_USER_ADD
 * or _REMOVE with GUILD_SCHEDULED_EVENTS (gateway-events#guild-scheduled-event-user-add: "a guild
 * scheduled event user object", plus guild_id as discord-api-types and discord.js read it).
 * Marking twice, or taking back what wasn't marked, sends nothing (inferred).
 */
export function setInterest(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  event: APIGuildScheduledEvent,
  interested: boolean,
) {
  const subscribers = mock.state.eventSubscribers.get(event.id)!;
  if (subscribers.has(user.id) === interested) return;
  if (interested) subscribers.add(user.id);
  else subscribers.delete(user.id);
  mock.gateway.dispatch(
    interested
      ? GatewayDispatchEvents.GuildScheduledEventUserAdd
      : GatewayDispatchEvents.GuildScheduledEventUserRemove,
    {
      guild_scheduled_event_id: event.id,
      user_id: user.id,
      guild_id: guild.id,
      response: 1,
    },
    GatewayIntentBits.GuildScheduledEvents,
  );
}

/** The guild's events, for GUILD_CREATE's guild_scheduled_events. */
export function scheduledEventsIn(mock: DiscordMock, guildId: string) {
  return [...mock.state.scheduledEvents.values()].filter(
    (event) => event.guild_id === guildId,
  );
}

export function registerScheduledEventRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  // Get Permissions: VIEW_CHANNEL in a VOICE event's channel, none for EXTERNAL. List
  // leaves out the events the bot can't get (test guild, 2026-12-29).
  const visible = (guild: GuildRecord, event: { channel_id: string | null }) =>
    !event.channel_id ||
    (computePermissions(
      state,
      guild,
      state.bot.id,
      state.requireChannel(event.channel_id),
    ) &
      Permission.ViewChannel) !==
      0n;
  const withCount = (event: APIGuildScheduledEvent, count: boolean) =>
    count
      ? {
          ...event,
          user_count: state.eventSubscribers.get(event.id)?.size ?? 0,
        }
      : event;

  rest.route(
    "GET",
    "/guilds/:guildId/scheduled-events",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const count = req.query.get("with_user_count") === "true";
      return respond.json(
        scheduledEventsIn(mock, guild.id)
          .filter((event) => visible(guild, event))
          .map((event) => withCount(event, count)),
      );
    }),
  );

  rest.route(
    "GET",
    "/guilds/:guildId/scheduled-events/:eventId",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const event = state.scheduledEvents.get(req.params.eventId!);
      if (!event || event.guild_id !== guild.id) return unknownEvent();
      if (!visible(guild, event)) return respond.missingAccess();
      return respond.json(
        withCount(event, req.query.get("with_user_count") === "true"),
      );
    }),
  );

  const eventIn = (guild: GuildRecord, eventId: string) => {
    const event = state.scheduledEvents.get(eventId);
    return event && event.guild_id === guild.id ? event : undefined;
  };
  const FINISHED = [
    GuildScheduledEventStatus.Completed,
    GuildScheduledEventStatus.Canceled,
  ];
  /** Why the bot can't act on `event`: 50001 for a channel it can't view, else 50013. */
  const denied = (
    guild: GuildRecord,
    event: { channel_id: string | null; creator_id?: string | null },
  ) => {
    if (!eventPermissionProblem(mock, guild, state.bot.id, event))
      return undefined;
    return visible(guild, event)
      ? respond.missingPermissions()
      : respond.missingAccess();
  };
  const problem = (field: string, code: string, message: string) => ({
    path: [field],
    code: `GUILD_SCHEDULED_EVENT_${code}`,
    message,
  });

  /**
   * What Discord refuses in `body`, for a new event or for `event`. Field codes and messages are the test
   * guild's (2026-12-29); that a missing privacy_level, start time and location are "required" is inferred.
   */
  function eventError(
    guild: GuildRecord,
    body: Record<string, unknown>,
    event?: APIGuildScheduledEvent,
  ) {
    const type = body.entity_type ?? event?.entity_type;
    if (body.entity_type != null || !event) {
      if (type == null)
        return formError([
          {
            path: [],
            code: "TAG_FIELD_MISSING",
            message:
              'Field "entity_type" is required to determine the model type.',
          },
        ]);
      if (![1, 2, 3].includes(type as number))
        return formError([
          {
            path: [],
            code: "UNION_TYPE_CHOICES",
            message: 'Value of field "entity_type" must be one of (1, 2, 3).',
          },
        ]);
    }
    const external = type === GuildScheduledEventEntityType.External;
    const { name, privacy_level: privacy } = body;
    const status = body.status == null ? body.status : Number(body.status);
    const { scheduled_start_time: start, scheduled_end_time: end } = body;
    const metadata = body.entity_metadata as { location?: unknown } | null;
    const has = (field: string) => !event || field in body;
    const required = (field: string) =>
      has(field) && body[field] == null ? [{ path: [field], ...REQUIRED }] : [];
    const malformed = formError([
      ...required("name"),
      ...tooLong(["name"], name, 100),
      ...tooLong(["description"], body.description, 1000),
      ...required("privacy_level"),
      ...required("scheduled_start_time"),
      ...dateProblems(["scheduled_start_time"], start),
      ...dateProblems(["scheduled_end_time"], end),
      ...(status == null || GuildScheduledEventStatus[status]
        ? []
        : [notInEnum("status", body.status)]),
      ...(external
        ? [
            // That a voice event needs one to move to a place is inferred.
            ...(event?.entity_type === type || body.entity_metadata != null
              ? required("entity_metadata")
              : [{ path: ["entity_metadata"], ...REQUIRED }]),
            ...(metadata && metadata.location == null
              ? [{ path: ["entity_metadata", "location"], ...REQUIRED }]
              : tooLong(
                  ["entity_metadata", "location"],
                  metadata?.location,
                  100,
                )),
          ]
        : []),
      ...malformedRule(body.recurrence_rule),
    ]);
    if (malformed) return malformed;

    const problems: Problem[] = [];
    if (
      privacy != null &&
      privacy !== GuildScheduledEventPrivacyLevel.GuildOnly
    )
      problems.push(
        problem(
          "privacy_level",
          "INVALID_PRIVACY_LEVEL",
          "Invalid privacy level for event.",
        ),
      );
    const channelId = has("channel_id") ? body.channel_id : event!.channel_id;
    const channel = state.channels.get(String(channelId));
    const fits = external
      ? channelId == null
      : channel?.type ===
          (type === GuildScheduledEventEntityType.Voice
            ? ChannelType.GuildVoice
            : ChannelType.GuildStageVoice) &&
        "guild_id" in channel &&
        channel.guild_id === guild.id;
    if (!fits)
      problems.push(
        problem(
          // An edit that changes the type alone is told of the type.
          has("channel_id") ? "channel_id" : "entity_type",
          "INVALID_CHANNEL_TYPE",
          "Invalid channel type for event.",
        ),
      );
    const startsAt = Date.parse(
      (start as string | undefined) ?? event!.scheduled_start_time,
    );
    const ends = has("scheduled_end_time")
      ? (end as string | null | undefined)
      : event!.scheduled_end_time;
    if (external && !ends)
      problems.push(
        problem(
          "scheduled_end_time",
          "END_REQUIRED",
          "An end time is required for external events.",
        ),
      );
    if (
      event?.status === GuildScheduledEventStatus.Active &&
      start != null &&
      startsAt !== Date.parse(event.scheduled_start_time)
    )
      return formError([
        problem(
          "scheduled_start_time",
          "SCHEDULE_INVALID_START_BY_STATUS",
          "Cannot update start time of non-scheduled event.",
        ),
      ]);
    if (start != null && startsAt < Date.now())
      problems.push(
        problem(
          "scheduled_start_time",
          "SCHEDULE_PAST",
          "Cannot schedule event in the past.",
        ),
      );
    if (ends && Date.parse(ends) < startsAt)
      problems.push(
        problem(
          "scheduled_end_time",
          "SCHEDULE_END_BEFORE_START",
          "Cannot schedule event to end before starting.",
        ),
      );
    const fiveYears = new Date();
    fiveYears.setFullYear(fiveYears.getFullYear() + 5);
    for (const [field, value] of Object.entries({
      scheduled_start_time: start,
      scheduled_end_time: end,
    }))
      if (value != null && Date.parse(String(value)) > fiveYears.getTime())
        problems.push(
          problem(
            field,
            "SCHEDULE_FUTURE",
            "Scheduled start and end times must be within five years.",
          ),
        );
    if (event && status != null)
      problems.push(...statusProblems(event, status));
    problems.push(...unsupportedRule(body.recurrence_rule));
    return formError(problems);
  }

  // Modify Guild Scheduled Event: "Only the following are valid status changes: SCHEDULED --> ACTIVE,
  // ACTIVE --> COMPLETED, SCHEDULED --> CANCELED".
  const statusProblems = (event: APIGuildScheduledEvent, next: unknown) => {
    const { Scheduled, Active, Completed, Canceled } =
      GuildScheduledEventStatus;
    if (
      next === event.status ||
      (event.status === Scheduled && next !== Completed) ||
      (event.status === Active && next === Completed)
    )
      return [];
    if (next === Completed)
      return [
        problem(
          "status",
          "INVALID_COMPLETE",
          "Cannot complete a non-active event.",
        ),
      ];
    return [
      next === Canceled
        ? problem(
            "status",
            "INVALID_CANCEL",
            "Cannot cancel an active or completed event.",
          )
        : problem(
            "status",
            "INVALID_STATUS_UPDATE",
            "Cannot perform status update.",
          ),
    ];
  };

  // Create Guild Scheduled Event. A VOICE event needs a voice channel_id, an EXTERNAL one
  // entity_metadata.location and scheduled_end_time. `image` sets the cover, any kind of picture; data
  // that isn't one leaves the event without (test guild, 2026-12-29). A STAGE_INSTANCE event is a voice one
  // in a stage channel; the test guild can't have one. The 100 SCHEDULED/ACTIVE limit is a Gap: its error isn't documented.
  rest.route(
    "POST",
    "/guilds/:guildId/scheduled-events",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const invalid = eventError(guild, body);
      if (invalid) return invalid;
      const active = scheduledEventsIn(mock, guild.id).filter(
        (e) => !FINISHED.includes(e.status),
      );
      if (active.length >= 100)
        return rest.gap("more than 100 scheduled or active events");
      const channelId = (body.channel_id as string | undefined) ?? null;
      const refused = denied(guild, { channel_id: channelId });
      if (refused) return refused;
      const event = {
        id: snowflake(),
        guild_id: guild.id,
        channel_id: channelId,
        creator_id: state.bot.id,
        creator: state.bot,
        name: String(body.name).trim(),
        description: (body.description as string | undefined) ?? null,
        scheduled_start_time: isoDate(body.scheduled_start_time)!,
        scheduled_end_time: isoDate(body.scheduled_end_time),
        privacy_level: GuildScheduledEventPrivacyLevel.GuildOnly,
        status: GuildScheduledEventStatus.Scheduled,
        entity_type: body.entity_type,
        entity_id: null,
        entity_metadata: channelId ? null : placeOf(body.entity_metadata),
        image: pictureFrom(body.image).hash ?? null,
        recurrence_rule: storedRule(body.recurrence_rule),
        sku_ids: [],
        guild_scheduled_event_exceptions: [],
      } as APIGuildScheduledEvent;
      addEvent(mock, guild, state.bot.id, event, reasonOf(req));
      // Discord's create response has creator_id but no `creator` (seen in the contract run).
      const { creator: _, ...created } = event;
      return respond.json(created);
    }),
  );

  // Modify Guild Scheduled Event. `image` replaces the cover, and null or data that isn't a picture takes
  // it away. An event that's over takes no change (all from the test guild, 2026-12-29). Someone
  // else's event needs Manage Events.
  const MODIFIABLE = [
    "name",
    "description",
    "scheduled_start_time",
    "scheduled_end_time",
    "status",
    "entity_type",
    "entity_metadata",
    "channel_id",
    "privacy_level",
    "image",
    "recurrence_rule",
  ];
  rest.route(
    "PATCH",
    "/guilds/:guildId/scheduled-events/:eventId",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const event = eventIn(guild, req.params.eventId!);
      if (!event) return unknownEvent();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const other = Object.keys(body).find((key) => !MODIFIABLE.includes(key));
      if (other) return rest.gap(`PATCH a scheduled event's ${other}`);
      const refused = denied(guild, event);
      if (refused) return refused;
      if (FINISHED.includes(event.status))
        return respond.error(403, 180000, "Cannot update a finished event");
      const invalid = eventError(guild, body, event);
      if (invalid) return invalid;
      // Whether that makes the stage live isn't documented.
      if (
        (body.entity_type ?? event.entity_type) ===
          GuildScheduledEventEntityType.StageInstance &&
        Number(body.status) === GuildScheduledEventStatus.Active
      )
        return rest.gap("the start of a stage's scheduled event");
      const changed = event as {
        -readonly [
          K in keyof APIGuildScheduledEvent
        ]: APIGuildScheduledEvent[K];
      };
      if ("channel_id" in body) {
        const moved = denied(guild, {
          ...event,
          channel_id: body.channel_id as string | null,
        });
        if (moved) return moved;
        changed.channel_id = body.channel_id as string | null;
      }
      if ("name" in body) changed.name = String(body.name).trim();
      if ("description" in body)
        changed.description = (body.description as string | null) ?? null;
      if (body.scheduled_start_time != null)
        changed.scheduled_start_time = isoDate(body.scheduled_start_time)!;
      if ("scheduled_end_time" in body)
        changed.scheduled_end_time = isoDate(body.scheduled_end_time);
      if ("recurrence_rule" in body)
        changed.recurrence_rule = storedRule(body.recurrence_rule);
      if (body.status != null) changed.status = Number(body.status);
      // A recurring event that ends is scheduled again, for its next date (test guild, 2026-12-31).
      const from = Date.parse(event.scheduled_start_time);
      const next =
        event.recurrence_rule &&
        event.status === GuildScheduledEventStatus.Completed
          ? nextOccurrence(event.recurrence_rule, from)
          : undefined;
      if (next) {
        changed.status = GuildScheduledEventStatus.Scheduled;
        changed.scheduled_start_time = next.toISOString();
        if (event.scheduled_end_time)
          changed.scheduled_end_time = isoDate(
            new Date(
              Date.parse(event.scheduled_end_time) + next.getTime() - from,
            ).toISOString(),
          );
      }
      if (body.entity_type != null)
        changed.entity_type = body.entity_type as GuildScheduledEventEntityType;
      if ("entity_metadata" in body)
        changed.entity_metadata = placeOf(body.entity_metadata);
      if ("image" in body) changed.image = pictureFrom(body.image).hash ?? null;
      announce(mock, GatewayDispatchEvents.GuildScheduledEventUpdate, event);
      recordAudit(mock, guild, {
        action_type: AuditLogEvent.GuildScheduledEventUpdate,
        user_id: state.bot.id,
        target_id: event.id,
        reason: reasonOf(req),
      });
      // Without `creator`, like the create response (contract run 45912869868).
      const { creator: _, ...modified } = event;
      return respond.json(modified);
    }),
  );

  // Delete Guild Scheduled Event: 204.
  rest.route(
    "DELETE",
    "/guilds/:guildId/scheduled-events/:eventId",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const event = eventIn(guild, req.params.eventId!);
      if (!event) return unknownEvent();
      const refused = denied(guild, event);
      if (refused) return refused;
      removeEvent(mock, guild, state.bot.id, event, reasonOf(req));
      return respond.noContent();
    }),
  );

  // List Guild Scheduled Event Users: bots "always receive the new response body format", a list
  // of guild scheduled event user objects. Ascending by user id (inferred), `limit` 1-100
  // (default 100), `before`/`after` user ids, `with_member` adds the member.
  rest.route(
    "GET",
    "/guilds/:guildId/scheduled-events/:eventId/users",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const event = eventIn(guild, req.params.eventId!);
      if (!event) return unknownEvent();
      if (!visible(guild, event)) return respond.missingAccess();
      const malformed = formError(limitProblems(req.query, 100));
      if (malformed) return malformed;
      const limit = Number(req.query.get("limit") ?? 100);
      const before = req.query.get("before");
      const after = req.query.get("after");
      const withMember = req.query.get("with_member") === "true";
      const ids = [...(state.eventSubscribers.get(event.id) ?? [])]
        .filter((id) => !before || BigInt(id) < BigInt(before))
        .filter((id) => !after || BigInt(id) > BigInt(after))
        .sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
      const page = before ? ids.slice(-limit) : ids.slice(0, limit);
      return respond.json(
        page.map((id) => {
          const member = guild.members.get(id);
          return {
            guild_scheduled_event_id: event.id,
            response: 1,
            user_id: id,
            user: state.requireUser(id),
            ...(withMember && member
              ? { member: { ...member, user: undefined } }
              : {}),
          };
        }),
      );
    }),
  );
}
