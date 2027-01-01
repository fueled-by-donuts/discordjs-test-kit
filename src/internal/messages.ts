import {
  AuditLogEvent,
  ChannelType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  MessageType,
  type APIAuditLogEntry,
  type APIChannel,
  type APIMessage,
  type APITextChannel,
  type RESTPostAPIChannelMessagesBulkDeleteJSONBody,
} from "discord-api-types/v10";
import { isVoice } from "./access.js";
import { reasonOf, recordAudit } from "./audit.js";
import { emojiKey, reactionEmoji } from "./emojis.js";
import {
  badLength,
  dateProblems,
  formError,
  idListProblems,
  limitProblems,
  notOneOf,
  REQUIRED,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { Permission } from "./payloads.js";
import { ORDINARY } from "./references.js";
import { respond, type RestHandler, type RestRequest } from "./rest.js";
import { timeOf } from "./snowflake.js";
import { archivedAnswer, writeSystemMessage } from "./threads.js";

// Pin, bulk delete and reaction Routes. Sources: discord-api-docs resources/message (Get Channel
// Pins, Pin Message, Unpin Message, Bulk Delete Messages, Get Reactions, Delete User Reaction,
// Delete All Reactions, Delete All Reactions for Emoji), topics/opcodes-and-status-codes for the
// JSON codes, and docs.discord.food/resources/message. HTTP statuses the docs don't give are
// inferred, not checked.

const MAX_PINS = 250; // 30003 "Maximum number of pins reached for the channel (250)"
const TWO_WEEKS_MS = 14 * 24 * 60 * 60 * 1000;

const unknownEmoji = () => respond.error(400, 10014, "Unknown Emoji");

/**
 * Registered before the Model's message Routes: `GET /messages/pins` would otherwise match
 * `GET /messages/:messageId`, as Discord's router never does.
 */
export function registerMessageRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state, gateway } = mock;
  /** When each pinned message was pinned, by message id. */
  const pinnedAt = new Map<string, string>();

  const guildIdOf = (channel: APIChannel) =>
    "guild_id" in channel && channel.guild_id ? channel.guild_id : undefined;
  const systemMessage = () =>
    respond.error(400, 50021, "Cannot execute action on a system message");
  /** The channel and message a route names, or the refusal Discord gives. */
  const target = (req: RestRequest, needed: bigint) => {
    const channel = state.channels.get(req.params.channelId!);
    if (!channel) return { refused: respond.unknownChannel() };
    const denied = mock.checkBotPerms(channel, needed);
    if (denied) return { refused: denied };
    const message = mock
      .historyIn(channel)
      .find((m) => m.id === req.params.messageId);
    if (!message) return { refused: respond.unknownMessage() };
    return { channel, message };
  };
  const pinsIn = (channel: APIChannel) =>
    mock
      .historyIn(channel)
      .filter((m) => m.pinned)
      .sort((a, b) => pinnedAt.get(b.id)!.localeCompare(pinnedAt.get(a.id)!));
  const withoutReactions = (m: APIMessage) => ({ ...m, reactions: undefined });

  /** CHANNEL_PINS_UPDATE (gateway-events#channel-pins-update): GUILDS in guilds, DIRECT_MESSAGES in DMs. */
  const announcePins = (channel: APIChannel) => {
    const guildId = guildIdOf(channel);
    const latest = pinsIn(channel)[0];
    const at = latest ? pinnedAt.get(latest.id)! : null;
    // The channel has it too, except with no pin left. Deleting a pinned message sends no
    // CHANNEL_PINS_UPDATE and leaves it as it was (test guild, 2027-01-01).
    if (at) Object.assign(channel, { last_pin_timestamp: at });
    else delete (channel as APITextChannel).last_pin_timestamp;
    gateway.dispatch(
      GatewayDispatchEvents.ChannelPinsUpdate,
      {
        ...(guildId ? { guild_id: guildId } : {}),
        channel_id: channel.id,
        last_pin_timestamp: at,
      },
      guildId ? GatewayIntentBits.Guilds : GatewayIntentBits.DirectMessages,
    );
  };

  // Get Channel Pins: VIEW_CHANNEL; without READ_MESSAGE_HISTORY "no pins will be returned".
  // Newest pin first; `before` is a pinned_at timestamp.
  rest.route(
    "GET",
    "/channels/:channelId/messages/pins",
    authed((req) => {
      const channel = state.channels.get(req.params.channelId!);
      if (!channel) return respond.unknownChannel();
      const denied = mock.checkBotPerms(channel, 0n);
      if (denied) return denied;
      const before = req.query.get("before");
      const malformed = formError([
        ...limitProblems(req.query, 50),
        ...dateProblems(["before"], before),
      ]);
      if (malformed) return malformed;
      if (mock.checkBotPerms(channel, Permission.ReadMessageHistory))
        return respond.json({ items: [], has_more: false });
      const limit = Number(req.query.get("limit") ?? 50);
      const pins = pinsIn(channel).filter(
        (m) => !before || pinnedAt.get(m.id)! < new Date(before).toISOString(),
      );
      return respond.json({
        items: pins.slice(0, limit).map((m) => ({
          pinned_at: pinnedAt.get(m.id)!,
          message: mock.readable(withoutReactions(m)),
        })),
        has_more: pins.length > limit,
      });
    }),
  );

  // List Pinned Messages (deprecated; discord.js's fetchPinned still calls it): up to 50 messages. The
  // test guild answered 200 without READ_MESSAGE_HISTORY (2026-12-29); that it leaves the pins out, as
  // above, is inferred, not checked.
  rest.route(
    "GET",
    "/channels/:channelId/pins",
    authed((req) => {
      const channel = state.channels.get(req.params.channelId!);
      if (!channel) return respond.unknownChannel();
      const denied = mock.checkBotPerms(channel, 0n);
      if (denied) return denied;
      if (mock.checkBotPerms(channel, Permission.ReadMessageHistory))
        return respond.json([]);
      return respond.json(
        pinsIn(channel)
          .slice(0, 50)
          .map((m) => mock.readable(withoutReactions(m))),
      );
    }),
  );

  // Pin and Unpin Message need PIN_MESSAGES, split from MANAGE_MESSAGES on 2026-02-23
  // (discord-api-docs change-log). 204, fires CHANNEL_PINS_UPDATE, and MESSAGE_UPDATE with the
  // message's new `pinned` (contract run 48617148198). Pinning a pinned message,
  // or unpinning one that isn't, is answered 204 (2026-12-29), without an event (inferred). A message that
  // isn't there is 10008 as a 400 here, and one of Discord's own can't be pinned (2026-12-29).
  // The test guild also asked for READ_MESSAGE_HISTORY, and took no pin in a voice channel's chat, with
  // PIN_MESSAGES or without (2026-12-29). A stage's did the same in the answers Discord gave
  // github.com/SilentHacks/simcord (2026-11-06). Which of the two comes first is inferred, not checked.
  const pinTarget = (req: RestRequest) => {
    const channel = state.channels.get(req.params.channelId!);
    if (
      channel &&
      isVoice(channel) &&
      !mock.checkBotPerms(channel, Permission.ReadMessageHistory)
    )
      return {
        refused: respond.error(
          400,
          50019,
          "This message cannot be pinned in this channel",
        ),
      };
    const found = target(
      req,
      Permission.PinMessages | Permission.ReadMessageHistory,
    );
    return channel && found.refused?.status === 404
      ? { refused: respond.error(400, 10008, "Unknown Message") }
      : found;
  };
  /** That the target is the message's author, as for a delete, is inferred, not checked. */
  const auditPin = (
    req: RestRequest,
    action: AuditLogEvent,
    channel: APIChannel,
    message: APIMessage,
  ) => {
    if ("guild_id" in channel && channel.guild_id)
      recordAudit(mock, state.requireGuild(channel.guild_id), {
        action_type: action,
        user_id: state.bot.id,
        target_id: message.author.id,
        options: {
          channel_id: channel.id,
          message_id: message.id,
        } as APIAuditLogEntry["options"],
        reason: reasonOf(req),
      });
  };
  const pin = authed((req) => {
    const { refused, channel, message } = pinTarget(req);
    if (refused) return refused;
    const archived = archivedAnswer(channel);
    if (archived) return archived;
    if (!ORDINARY.includes(message.type)) return systemMessage();
    if (message.pinned) return respond.noContent();
    if (pinsIn(channel).length >= MAX_PINS)
      return respond.error(
        400,
        30003,
        "Maximum number of pins reached for the channel (250)",
      );
    message.pinned = true;
    pinnedAt.set(message.id, new Date().toISOString());
    announcePins(channel);
    gateway.dispatchMessage("MESSAGE_UPDATE", message);
    // The channel then says who pinned it (test guild, 2026-12-27).
    writeSystemMessage(mock, channel, {
      type: MessageType.ChannelPinnedMessage,
      about: { channel_id: channel.id, message_id: message.id },
    });
    auditPin(req, AuditLogEvent.MessagePin, channel, message);
    return respond.noContent();
  });
  const unpin = authed((req) => {
    const { refused, channel, message } = pinTarget(req);
    if (refused) return refused;
    const archived = archivedAnswer(channel);
    if (archived) return archived;
    if (!message.pinned) return respond.noContent();
    message.pinned = false;
    pinnedAt.delete(message.id);
    announcePins(channel);
    gateway.dispatchMessage("MESSAGE_UPDATE", message);
    auditPin(req, AuditLogEvent.MessageUnpin, channel, message);
    return respond.noContent();
  });
  rest.route("PUT", "/channels/:channelId/messages/pins/:messageId", pin);
  rest.route("DELETE", "/channels/:channelId/messages/pins/:messageId", unpin);
  // Pin Message (deprecated) and Unpin Message (deprecated), docs.discord.com resources/message:
  // "Use Pin Message instead". @discordjs/core 2.x's pinMessage still calls them. The docs give
  // them no behaviour of their own, so they answer as the current routes (inferred, not checked).
  rest.route("PUT", "/channels/:channelId/pins/:messageId", pin);
  rest.route("DELETE", "/channels/:channelId/pins/:messageId", unpin);

  // Bulk Delete Messages: guild channels only, MANAGE_MESSAGES, 2 to 100 ids. Ids that don't
  // exist "count towards the minimum and maximum" and are skipped; one older than two weeks, or a
  // duplicate, fails the request with a 400. Fires MESSAGE_DELETE_BULK with the ids it deleted.
  rest.route(
    "POST",
    "/channels/:channelId/messages/bulk-delete",
    authed((req) => {
      const channel = state.channels.get(req.params.channelId!);
      if (!channel) return respond.unknownChannel();
      const guildId = guildIdOf(channel);
      if (!guildId || channel.type === ChannelType.GroupDM)
        return respond.error(
          400,
          50003,
          "Cannot execute action on a DM channel",
        );
      const hidden = mock.checkBotPerms(channel, 0n);
      if (hidden) return hidden;
      const ids = ((
        req.body as RESTPostAPIChannelMessagesBulkDeleteJSONBody | undefined
      )?.messages ?? null) as string[] | null;
      // The list before the permission, and 50035 for its length rather than the code table's 50016
      // (test guild, 2026-12-29).
      const malformed = formError(
        ids === null
          ? [{ path: ["messages"], ...REQUIRED }]
          : [
              ...badLength(["messages"], ids, 2, 100),
              ...idListProblems(["messages"], ids),
            ],
      );
      if (malformed || !ids) return malformed;
      const denied = mock.checkBotPerms(channel, Permission.ManageMessages);
      if (denied) return denied;
      if (ids.some((id) => Date.now() - timeOf(id) > TWO_WEEKS_MS))
        return respond.error(
          400,
          50034,
          "You can only bulk delete messages that are under 14 days old.",
        );
      const archived = archivedAnswer(channel);
      if (archived) return archived;
      const deleted = mock
        .historyIn(channel)
        .filter((m) => ids.includes(m.id))
        .map((m) => {
          state.deleteMessage(channel.id, m.id);
          pinnedAt.delete(m.id);
          return m.id;
        });
      gateway.dispatch(
        GatewayDispatchEvents.MessageDeleteBulk,
        { ids: deleted, channel_id: channel.id, guild_id: guildId },
        GatewayIntentBits.GuildMessages,
      );
      // MESSAGE_BULK_DELETE: target_id is the channel, count how many went (audit-log docs).
      recordAudit(mock, state.requireGuild(guildId), {
        action_type: AuditLogEvent.MessageBulkDelete,
        user_id: state.bot.id,
        target_id: channel.id,
        options: { count: String(deleted.length) },
        reason: reasonOf(req),
      });
      return respond.noContent();
    }),
  );

  /** Reaction events: GUILD_MESSAGE_REACTIONS in guilds, DIRECT_MESSAGE_REACTIONS in DMs. */
  const announceReaction = (
    t: GatewayDispatchEvents,
    channel: APIChannel,
    message: APIMessage,
    extra: object,
  ) => {
    const guildId = guildIdOf(channel);
    gateway.dispatch(
      t,
      {
        channel_id: channel.id,
        message_id: message.id,
        ...(guildId ? { guild_id: guildId } : {}),
        ...extra,
      },
      guildId
        ? GatewayIntentBits.GuildMessageReactions
        : GatewayIntentBits.DirectMessageReactions,
    );
  };

  // Get Reactions: users who reacted with `emoji`, ordered by id for `after`, 25 by default.
  // Without READ_MESSAGE_HISTORY, 50001 Missing Access (checked by the contract run).
  rest.route(
    "GET",
    "/channels/:channelId/messages/:messageId/reactions/:emoji",
    authed((req) => {
      const { refused, message } = target(req, Permission.ReadMessageHistory);
      if (refused) return refused;
      const type = req.query.get("type");
      const malformed = formError([
        ...limitProblems(req.query, 100),
        ...(type && !["0", "1", "3"].includes(type)
          ? [notOneOf(["type"], [0, 1, 3])]
          : []),
      ]);
      if (malformed) return malformed;
      const emoji = reactionEmoji(state, message, req.params.emoji!);
      if (!emoji) return unknownEmoji();
      const after = BigInt(req.query.get("after") ?? 0);
      const limit = Number(req.query.get("limit") ?? 25);
      const ids = [
        ...(state.reactors.get(`${message.id}:${emojiKey(emoji)}`) ?? []),
      ]
        .filter((id) => BigInt(id) > after)
        .sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
      return respond.json(
        ids.slice(0, limit).map((id) => state.requireUser(id)),
      );
    }),
  );

  // Delete User Reaction: MANAGE_MESSAGES. The bot's own reaction has its @me Route.
  rest.route(
    "DELETE",
    "/channels/:channelId/messages/:messageId/reactions/:emoji/:userId",
    authed((req) => {
      if (req.params.userId === "@me") return undefined;
      const { refused, channel, message } = target(
        req,
        Permission.ManageMessages,
      );
      if (refused) return refused;
      const denied = archivedAnswer(channel);
      if (denied) return denied;
      const emoji = reactionEmoji(state, message, req.params.emoji!);
      if (!emoji) return unknownEmoji();
      mock.removeReaction(req.params.userId!, message, emoji);
      return respond.noContent();
    }),
  );

  // Delete All Reactions for Emoji: MANAGE_MESSAGES, fires MESSAGE_REACTION_REMOVE_EMOJI. With
  // nothing to remove the mock sends no event, here and below (inferred, not checked).
  rest.route(
    "DELETE",
    "/channels/:channelId/messages/:messageId/reactions/:emoji",
    authed((req) => {
      const { refused, channel, message } = target(
        req,
        Permission.ManageMessages,
      );
      if (refused) return refused;
      const denied = archivedAnswer(channel);
      if (denied) return denied;
      const emoji = reactionEmoji(state, message, req.params.emoji!);
      if (!emoji) return unknownEmoji();
      if (state.clearReactions(message, emoji))
        announceReaction(
          GatewayDispatchEvents.MessageReactionRemoveEmoji,
          channel,
          message,
          { emoji },
        );
      return respond.noContent();
    }),
  );

  // Delete All Reactions: MANAGE_MESSAGES, fires MESSAGE_REACTION_REMOVE_ALL.
  rest.route(
    "DELETE",
    "/channels/:channelId/messages/:messageId/reactions",
    authed((req) => {
      const { refused, channel, message } = target(
        req,
        Permission.ManageMessages,
      );
      if (refused) return refused;
      const denied = archivedAnswer(channel);
      if (denied) return denied;
      if (state.clearReactions(message))
        announceReaction(
          GatewayDispatchEvents.MessageReactionRemoveAll,
          channel,
          message,
          {},
        );
      return respond.noContent();
    }),
  );
}
