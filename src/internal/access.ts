import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits as Permission,
  type APIChannel,
  type APIUser,
} from "discord-api-types/v10";
import { computePermissions } from "./payloads.js";
import type { DiscordState } from "./state.js";

// What a user can see. Sources: topics/permissions (without VIEW_CHANNEL nothing else in a channel
// counts), topics/threads (a private thread is for its members and MANAGE_THREADS), and, for a channel
// the bot can't see, the change-log entry "Channel Obfuscation in the Gateway", live since 2026-11-16.

const guildOf = (state: DiscordState, channel: APIChannel) =>
  "guild_id" in channel && channel.guild_id
    ? state.guilds.get(channel.guild_id)
    : undefined;

/** Whether `userId` is in the private thread `channel` or manages threads there. True of any other channel. */
export function reachesThread(
  state: DiscordState,
  userId: string,
  channel: APIChannel,
): boolean {
  const guild = guildOf(state, channel);
  return (
    !guild ||
    channel.type !== ChannelType.PrivateThread ||
    !!state.threadMember(channel.id, userId) ||
    (computePermissions(state, guild, userId, channel) &
      Permission.ManageThreads) !==
      0n
  );
}

/** Whether `userId` can view `channel`. A DM is always open to the two in it. */
export function sees(
  state: DiscordState,
  userId: string,
  channel: APIChannel,
): boolean {
  const guild = guildOf(state, channel);
  if (!guild) return true;
  return (
    (computePermissions(state, guild, userId, channel) &
      Permission.ViewChannel) !==
      0n && reachesThread(state, userId, channel)
  );
}

/**
 * Whether the Gateway sends the bot `channel` in full: one it can view, a category with a channel in it
 * that it can view, or the voice channel it's connected to.
 */
export function gatewayShows(state: DiscordState, channel: APIChannel) {
  const bot = state.bot.id;
  if (sees(state, bot, channel)) return true;
  const guild = guildOf(state, channel)!;
  if (state.voiceStates.get(guild.id)?.get(bot)?.channel_id === channel.id)
    return true;
  return (
    channel.type === ChannelType.GuildCategory &&
    guild.channelIds.some((id) => {
      const child = state.requireChannel(id);
      return (
        "parent_id" in child &&
        child.parent_id === channel.id &&
        sees(state, bot, child)
      );
    })
  );
}

/** CHANNEL_OBFUSCATED. discord-api-types doesn't list it yet. */
const OBFUSCATED = 1 << 17;

/** `channel` as the Gateway sends it to a bot that can't view it: its place in the list, and no more. */
export function hidden(channel: APIChannel) {
  const {
    id,
    type,
    guild_id: guildId,
    position,
    parent_id: parentId,
  } = channel as APIChannel & {
    guild_id: string;
    position: number;
    parent_id?: string | null;
  };
  // The empty fields are what the test guild sent for a text channel on 2026-12-27; a category's and a
  // voice channel's are inferred.
  return {
    id,
    type,
    guild_id: guildId,
    name: "___hidden___",
    position,
    parent_id: parentId ?? null,
    flags: OBFUSCATED,
    ...(type === ChannelType.GuildCategory
      ? {}
      : {
          topic: null,
          nsfw: false,
          rate_limit_per_user: 0,
          last_message_id: null,
        }),
    permission_overwrites: [
      {
        id: guildId,
        type: OverwriteType.Role,
        allow: "0",
        deny: String(Permission.ViewChannel),
      },
    ],
  };
}

/**
 * `needed` as `channel` asks for it: "The SEND_MESSAGES permission has no effect in threads; users must
 * have SEND_MESSAGES_IN_THREADS" (topics/threads#permissions).
 */
export const neededIn = (channel: APIChannel, needed: bigint) =>
  "thread_metadata" in channel && needed & Permission.SendMessages
    ? (needed & ~Permission.SendMessages) | Permission.SendMessagesInThreads
    : needed;

export const isVoice = ({ type }: { type: ChannelType }) =>
  type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice;

/**
 * Whether `perms` open `channel`, seen by a user already. "For voice and stage channels, denying the CONNECT
 * permission also implicitly denies other permissions" (topics/permissions#implicit-permissions).
 */
export const opens = (channel: APIChannel, perms: bigint) =>
  !isVoice(channel) || (perms & Permission.Connect) !== 0n;

/**
 * What a member who isn't a bot holds beyond what the World gives @everyone. A new Discord server lets
 * everyone do these (the test guild's @everyone has them all), but the bot has to be granted them here,
 * so that a permission missing from its invite shows. A channel overwrite still takes them away.
 */
const MEMBER_EXTRAS =
  Permission.AddReactions |
  Permission.AttachFiles |
  Permission.EmbedLinks |
  Permission.CreateInstantInvite |
  Permission.CreatePublicThreads |
  Permission.CreatePrivateThreads;

/** What `user` can do in the guild channel `channel`. */
export const permissionsIn = (
  state: DiscordState,
  user: APIUser,
  channel: APIChannel,
) =>
  computePermissions(
    state,
    guildOf(state, channel)!,
    user.id,
    channel,
    user.bot ? 0n : MEMBER_EXTRAS,
  );

/**
 * `channel` as the gateway sends it, which for a voice channel has its status once it has had one, null after
 * its session ended (GUILD_CREATE and CHANNEL_UPDATE on the test guild, 2026-12-29). REST leaves it out.
 */
export function overGateway(state: DiscordState, channel: APIChannel) {
  if (!gatewayShows(state, channel)) return hidden(channel);
  const { status } = state.voiceSessions.get(channel.id) ?? {};
  return status === undefined ? channel : { ...channel, status };
}
