import {
  GatewayIntentBits,
  GuildFeature,
  OverwriteType,
  PermissionFlagsBits,
  type APIChannel,
  type APIGuildMember,
  type APIMessage,
} from "discord-api-types/v10";
import { overGateway, sees } from "./access.js";
import type { DiscordState, GuildRecord } from "./state.js";

// Every flag Discord documents, under the names discord.js uses (PermissionFlagsBits).
export const Permission = PermissionFlagsBits;

// Highest documented bit is MANAGE_OFFICIAL_MESSAGES (1 << 53): docs.discord.food/topics/permissions.
export const ALL_PERMISSIONS = (1n << 54n) - 1n;
const ALL = ALL_PERMISSIONS;

/**
 * What a timed-out member keeps: "Timed out members will temporarily lose all permissions except
 * VIEW_CHANNEL and READ_MESSAGE_HISTORY. Owners and admin users with ADMINISTRATOR permissions are
 * exempt" (topics/permissions#permissions-for-timed-out-members).
 */
const TIMED_OUT = Permission.ViewChannel | Permission.ReadMessageHistory;

/**
 * Discord's permission algorithm: base from roles, then @everyone/role/member overwrites, then a
 * timeout. `extras` count as held by @everyone.
 */
export function computePermissions(
  state: DiscordState,
  guild: GuildRecord,
  userId: string,
  channel?: APIChannel,
  extras = 0n,
): bigint {
  if (guild.ownerId === userId) return ALL;
  const member = guild.members.get(userId);
  if (!member) return 0n;
  let base = BigInt(guild.roles.get(guild.id)!.permissions) | extras;
  for (const roleId of member.roles)
    base |= BigInt(guild.roles.get(roleId)?.permissions ?? "0");
  if (base & Permission.Administrator) return ALL;
  const until = member.communication_disabled_until;
  const kept = until && Date.parse(until) > Date.now() ? TIMED_OUT : ALL;
  // A thread takes its parent's overwrites (docs.discord.food/topics/threads).
  if (channel) channel = state.permissionChannel(channel);
  if (!channel || !("permission_overwrites" in channel)) return base & kept;

  const overwrites = channel.permission_overwrites ?? [];
  const apply = (ow: { allow: string; deny: string } | undefined) => {
    if (!ow) return;
    base &= ~BigInt(ow.deny);
    base |= BigInt(ow.allow);
  };
  apply(overwrites.find((o) => o.id === guild.id));
  let allow = 0n;
  let deny = 0n;
  for (const ow of overwrites) {
    if (ow.type === OverwriteType.Role && member.roles.includes(ow.id)) {
      allow |= BigInt(ow.allow);
      deny |= BigInt(ow.deny);
    }
  }
  apply({ allow: String(allow), deny: String(deny) });
  apply(
    overwrites.find((o) => o.type === OverwriteType.Member && o.id === userId),
  );
  return base & kept;
}

/** What each Boost level adds (support.discord.com, "Server Boosting FAQ"). */
const BOOST_FEATURES: GuildFeature[][] = [
  [],
  [GuildFeature.AnimatedIcon, GuildFeature.InviteSplash],
  [GuildFeature.Banner, GuildFeature.RoleIcons],
  [GuildFeature.AnimatedBanner, GuildFeature.VanityURL],
];

/** resources/guild#guild-object-guild-features: the ones the World has. */
export const featuresOf = (guild: GuildRecord): GuildFeature[] => [
  ...(guild.community ? [GuildFeature.Community] : []),
  ...(guild.invitesPaused ? [GuildFeature.InvitesDisabled] : []),
  ...BOOST_FEATURES.slice(0, guild.boostLevel + 1).flat(),
  ...(guild.gradientRoles ? [GuildFeature.EnhancedRoleColors] : []),
  ...(guild.welcomeScreen?.enabled ? [GuildFeature.WelcomeScreenEnabled] : []),
  ...(guild.screening?.enabled
    ? [GuildFeature.MemberVerificationGateEnabled]
    : []),
];

/** The boosts each level takes, which the docs don't say: inferred, not checked. */
export const BOOSTS = [0, 2, 7, 14] as const;

/** The guild object (resources/guild#guild-object), as REST answers it. */
export function guildPayload(guild: GuildRecord) {
  return {
    id: guild.id,
    name: guild.name,
    ...guild.settings,
    discovery_splash: null,
    owner_id: guild.ownerId,
    roles: [...guild.roles.values()],
    // The emoji object's `user` comes only from the List and Get Routes (docs.discord.food
    // resources/emoji); the guild object leaves it out (inferred for stickers).
    emojis: [...guild.emojis.values()].map(({ user: _, ...emoji }) => emoji),
    stickers: [...guild.stickers.values()].map(
      ({ user: _, ...sticker }) => sticker,
    ),
    features: featuresOf(guild),
    mfa_level: 0,
    application_id: null,
    vanity_url_code: null,
    // The rest is what the test guild answered for a server without boosts (2026-12-29).
    premium_tier: guild.boostLevel,
    premium_subscription_count: BOOSTS[guild.boostLevel],
    nsfw: false,
    nsfw_level: 0,
    max_members: 25_000_000,
    max_presences: null,
    max_video_channel_users: 25,
    max_stage_video_channel_users: 50,
    hub_type: null,
    incidents_data: guild.incidents,
  };
}

/**
 * `incidents_data` as the gateway sends it: with two fields REST leaves out (test guild, 2026-12-30,
 * GUILD_UPDATE). Nothing in the kit detects a raid or DM spam, so they stay null.
 */
const sentIncidents = ({ incidents }: GuildRecord) =>
  incidents && {
    ...incidents,
    raid_detected_at: null,
    dm_spam_detected_at: null,
  };

/** What GUILD_UPDATE carries. */
export const guildUpdatePayload = (guild: GuildRecord) => ({
  ...guildPayload(guild),
  incidents_data: sentIncidents(guild),
});

/** The presences of those of `userIds` who are online. */
export const onlinePresences = (
  state: DiscordState,
  guild: GuildRecord,
  userIds: Iterable<string>,
) =>
  [...userIds].flatMap((id) => {
    const presence = state.presences.get(id);
    return presence && presence.status !== "offline"
      ? [{ ...presence, guild_id: guild.id }]
      : [];
  });

export function guildCreatePayload(
  state: DiscordState,
  guild: GuildRecord,
  intents: number,
) {
  // docs.discord.food/gateway/gateway-events#gateway-guild-object, footnote 1: bots without
  // GUILD_PRESENCES get only their own member and members in voice.
  // With it, a guild under large_threshold (50 by default) sends every member.
  const voiceStates = [...(state.voiceStates.get(guild.id)?.values() ?? [])];
  const members =
    intents & GatewayIntentBits.GuildPresences
      ? [...guild.members.values()]
      : [
          guild.members.get(state.bot.id)!,
          ...voiceStates.map((v) => guild.members.get(v.user_id)!),
        ];
  // REST answers a null `max_presences`, GUILD_CREATE has none (contract run).
  const { max_presences: _max, ...sent } = guildUpdatePayload(guild);
  return {
    ...sent,
    // GUILD_CREATE's roles have no `description`, though REST's do (seen in the contract run).
    roles: [...guild.roles.values()].map((role) => {
      const { description: _, ...rest } = role as typeof role & {
        description?: string | null;
      };
      return rest;
    }),
    joined_at: new Date().toISOString(),
    large: false,
    unavailable: false,
    member_count: guild.members.size,
    members,
    // Channels inside GUILD_CREATE carry no guild_id; the guild is implied.
    channels: guild.channelIds.map((id) => {
      const { guild_id: _, ...channel } = overGateway(
        state,
        state.requireChannel(id),
      ) as APIChannel & { guild_id?: string };
      return channel;
    }),
    // Active threads the bot can view (docs.discord.food/topics/threads#gateway-events).
    threads: [...state.channels.values()].filter(
      (c) =>
        "thread_metadata" in c &&
        c.guild_id === guild.id &&
        !c.thread_metadata?.archived &&
        sees(state, state.bot.id, c),
    ),
    // Footnote 2: a bot with GUILD_PRESENCES "receive[s] all presences if the guild has less than
    // large_threshold members". Members who never came online send none (inferred).
    presences:
      intents & GatewayIntentBits.GuildPresences
        ? onlinePresences(state, guild, guild.members.keys())
        : [],
    // "Array of partial voice state objects" without guild_id (gateway-events#guild-create).
    voice_states: voiceStates.map(({ guild_id: _, ...voice }) => voice),
    stage_instances: [...state.stageInstances.values()].filter(
      (stage) => stage.guild_id === guild.id,
    ),
    // Without those in a channel the bot can't view, which Discord leaves out of the list and sends no
    // events for. That this one leaves them out too is inferred, not checked.
    guild_scheduled_events: [...state.scheduledEvents.values()].filter(
      (event) =>
        event.guild_id === guild.id &&
        (!event.channel_id ||
          (computePermissions(
            state,
            guild,
            state.bot.id,
            state.requireChannel(event.channel_id),
          ) &
            Permission.ViewChannel) !==
            0n),
    ),
    soundboard_sounds: soundboardSoundsOf(guild),
  };
}

export function interactionMember(
  state: DiscordState,
  guild: GuildRecord,
  member: APIGuildMember,
  channel: APIChannel,
) {
  return {
    ...member,
    permissions: String(
      computePermissions(state, guild, member.user.id, channel),
    ),
  };
}

/**
 * The guild's sounds as GUILD_CREATE and SOUNDBOARD_SOUNDS carry them. Whether `user` is included
 * there is undocumented; it's left out, as the docs list it only where a sound is created or
 * updated, or fetched over REST. Inferred, not checked against Discord.
 */
export function soundboardSoundsOf(guild: GuildRecord) {
  return [...guild.soundboardSounds.values()].map(({ user: _, ...s }) => s);
}

/**
 * `message` as a bot without the Message Content intent gets it: the "fields that expose message
 * content" empty (events/gateway#message-content-intent), in a forward's copy too, with the people it
 * mentions (seen on the test guild).
 */
export function withoutContent(message: APIMessage): APIMessage {
  const empty = { content: "", embeds: [], attachments: [], components: [] };
  return {
    ...message,
    ...empty,
    poll: undefined,
    ...(message.message_snapshots
      ? {
          message_snapshots: message.message_snapshots.map((s) => ({
            message: { ...s.message, ...empty, mentions: [] },
          })),
        }
      : {}),
  };
}
