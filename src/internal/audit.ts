import { isDeepStrictEqual } from "node:util";
import {
  AuditLogEvent,
  AuditLogOptionsType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  type APIAuditLogChange,
  type APIAuditLogEntry,
  type APIChannel,
  type APIMessage,
  type APIOverwrite,
  type APIRole,
} from "discord-api-types/v10";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import { respond, type RestHandler, type RestRequest } from "./rest.js";
import { snowflake, timeOf } from "./snowflake.js";
import type { GuildRecord, InviteRecord, WebhookRecord } from "./state.js";

// The audit log. Sources: discord-api-docs
// resources/audit-log (entry, change and optional info objects, $add/$remove for roles, Get Guild
// Audit Log, X-Audit-Log-Reason), events/gateway-events#guild-audit-log-entry-create ("only sent
// to bots with the VIEW_AUDIT_LOG permission"), events/gateway (GUILD_MODERATION).

/** The `X-Audit-Log-Reason` header, which carries "URL-encoded UTF-8 characters". */
export function reasonOf(req: RestRequest): string | undefined {
  const header = req.headers["x-audit-log-reason"];
  return typeof header === "string" ? decodeURIComponent(header) : undefined;
}

/** One changed field, as an entry's `changes` has it. */
export const change = (key: string, oldValue: unknown, newValue: unknown) =>
  ({
    key,
    // "If old_value isn't included, it indicated that the property was previously null", and a
    // missing new_value means it was reset to null.
    ...(oldValue === null ? {} : { old_value: oldValue }),
    ...(newValue === null ? {} : { new_value: newValue }),
  }) as APIAuditLogChange;

/** Who did it, and the reason they gave. A webhook's token names nobody. */
export interface AuditedBy {
  id: string | null;
  reason?: string | undefined;
}

type Fields = Record<string, unknown>;

/**
 * The changes from `before` to `after`: all of `after` for something new, all of `before` for something
 * deleted. A field that's null on both sides isn't one.
 */
export const differences = (before: Fields, after: Fields) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .map((key) => [key, before[key] ?? null, after[key] ?? null] as const)
    .filter(([, old, now]) => !isDeepStrictEqual(old, now))
    .map(([key, old, now]) => change(key, old, now));

// What an entry can say about each object. "The change keys may be any field on the changed object",
// "though none are guaranteed to be present": which ones Discord sends is inferred, not checked.
const pick = (from: object, keys: string[]): Fields =>
  structuredClone(
    Object.fromEntries(keys.map((key) => [key, (from as Fields)[key]])),
  );

/** A channel's fields, or a thread's. Overwrites and positions have entries of their own. */
export const channelFacts = (channel: APIChannel): Fields => ({
  ...pick(channel, [
    "name",
    "type",
    "topic",
    "nsfw",
    "parent_id",
    "rate_limit_per_user",
    "bitrate",
    "user_limit",
    "rtc_region",
    "video_quality_mode",
    "available_tags",
    "applied_tags",
    "default_reaction_emoji",
    "default_sort_order",
    "default_forum_layout",
    "default_thread_rate_limit_per_user",
    "default_auto_archive_duration",
    "flags",
  ]),
  ...("thread_metadata" in channel && channel.thread_metadata
    ? pick(channel.thread_metadata, [
        "archived",
        "locked",
        "auto_archive_duration",
        "invitable",
      ])
    : {}),
});

export const roleFacts = (role: APIRole) =>
  pick(role, [
    "name",
    "permissions",
    "color",
    "colors",
    "hoist",
    "mentionable",
    "icon",
    "unicode_emoji",
  ]);

/** "Additional channel_id and inviter_id keys (instead of object's channel.id and inviter.id)": docs.discord.food. */
export const inviteFacts = (invite: InviteRecord): Fields => ({
  code: invite.code,
  channel_id: invite.channelId,
  inviter_id: invite.inviterId,
  uses: invite.uses,
  max_uses: invite.max_uses,
  max_age: invite.max_age,
  temporary: invite.temporary,
});

/** "avatar_hash key (instead of avatar)". */
export const webhookFacts = (webhook: WebhookRecord): Fields => ({
  type: webhook.sourceChannelId ? 2 : 1,
  name: webhook.name,
  channel_id: webhook.channelId,
  avatar_hash: webhook.avatar,
});

/**
 * An entry for something made (no `before`), deleted (no `after`) or edited, which changes nothing when
 * the two are the same.
 */
export function auditChange(
  mock: DiscordMock,
  guild: GuildRecord,
  action: AuditLogEvent,
  targetId: string | null,
  { before, after }: { before?: Fields; after?: Fields },
  by: AuditedBy,
  options?: APIAuditLogEntry["options"],
) {
  const changes = differences(before ?? {}, after ?? {});
  if (before && after && !changes.length) return;
  recordAudit(mock, guild, {
    action_type: action,
    user_id: by.id,
    target_id: targetId,
    changes,
    options,
    reason: by.reason,
  });
}

/** One entry per overwrite that was added, changed or removed, on the channel they're in. */
export function auditOverwrites(
  mock: DiscordMock,
  guild: GuildRecord,
  channelId: string,
  before: APIOverwrite[],
  after: APIOverwrite[],
  by: AuditedBy,
) {
  const ids = new Set([...before, ...after].map(({ id }) => id));
  for (const id of ids) {
    const old = before.find((o) => o.id === id);
    const now = after.find((o) => o.id === id);
    const { type } = (now ?? old)!;
    const facts = (o: APIOverwrite) =>
      pick(o, old && now ? ["allow", "deny"] : ["id", "type", "allow", "deny"]);
    auditChange(
      mock,
      guild,
      !old
        ? AuditLogEvent.ChannelOverwriteCreate
        : !now
          ? AuditLogEvent.ChannelOverwriteDelete
          : AuditLogEvent.ChannelOverwriteUpdate,
      channelId,
      {
        ...(old && { before: facts(old) }),
        ...(now && { after: facts(now) }),
      },
      by,
      {
        id,
        // "role ("0") or member ("1")", as strings.
        type: String(type) as AuditLogOptionsType,
        ...(type === 0 ? { role_name: guild.roles.get(id)?.name ?? "" } : {}),
      },
    );
  }
}

/** CHANNEL_POSITION_UPDATE, which discord-api-types and discord.js 14.26 have no name for. */
export const CHANNEL_POSITION_UPDATE = 16 as AuditLogEvent;

// "Requests by the same user in quick succession update the data of the original entry, rather than
// always creating a new one. Only the reason of the first request in the batch is kept, and subsequent
// updates currently do not fire a Gateway event" (resources/audit-log#audit-log-entry-merging, with this
// list). How quick isn't documented: five minutes, and only for the same target and channel, is
// inferred, not checked.
const MERGED = new Set<AuditLogEvent>([
  AuditLogEvent.MessageDelete,
  AuditLogEvent.MessageBulkDelete,
  AuditLogEvent.MemberDisconnect,
  AuditLogEvent.MemberMove,
  CHANNEL_POSITION_UPDATE,
  AuditLogEvent.RolePositionUpdate,
]);
const MERGE_WINDOW_MS = 5 * 60_000;

export function recordAudit(
  mock: DiscordMock,
  guild: GuildRecord,
  entry: {
    action_type: AuditLogEvent;
    user_id: string | null;
    target_id: string | null;
    changes?: APIAuditLogChange[];
    options?: APIAuditLogEntry["options"] | undefined;
    reason?: string | undefined;
  },
) {
  const { state } = mock;
  const full = { id: snowflake(), ...entry } as APIAuditLogEntry;
  const log = state.auditLog.get(guild.id) ?? [];
  state.auditLog.set(guild.id, log);
  const merged = MERGED.has(entry.action_type)
    ? log.findLastIndex(
        (e) =>
          e.action_type === entry.action_type &&
          e.user_id === entry.user_id &&
          e.target_id === entry.target_id &&
          e.options?.channel_id === entry.options?.channel_id &&
          Date.now() - timeOf(e.id) < MERGE_WINDOW_MS,
      )
    : -1;
  if (merged !== -1) {
    const first = log[merged]!;
    const count = Number(first.options?.count) + Number(entry.options?.count);
    // A new object: the event already sent for the first one keeps its count.
    log[merged] = {
      ...first,
      options: { ...first.options!, count: String(count) },
    };
    return;
  }
  log.push(full);
  if (
    state.botIn(guild.id) &&
    computePermissions(state, guild, state.bot.id) & Permission.ViewAuditLog
  )
    mock.gateway.dispatch(
      GatewayDispatchEvents.GuildAuditLogEntryCreate,
      { ...full, guild_id: guild.id },
      GatewayIntentBits.GuildModeration,
    );
}

/**
 * A member deleting someone else's message is a MESSAGE_DELETE entry, its target the author. "Individual
 * messages deleted by the author or a bot are not logged" (docs.discord.food/resources/audit-log).
 */
export function auditDeletion(
  mock: DiscordMock,
  guild: GuildRecord,
  message: APIMessage,
  userId: string,
) {
  recordAudit(mock, guild, {
    action_type: AuditLogEvent.MessageDelete,
    user_id: userId,
    target_id: message.author.id,
    options: { channel_id: message.channel_id, count: "1" },
  });
}

export function registerAuditLogRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;

  // Get Guild Audit Log: VIEW_AUDIT_LOG; filters user_id and action_type; newest first, or oldest
  // first with `after`; limit 1-100, 50 by default.
  rest.route(
    "GET",
    "/guilds/:guildId/audit-logs",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      if (
        !(
          computePermissions(state, guild, state.bot.id) &
          Permission.ViewAuditLog
        )
      )
        return respond.missingPermissions();
      const q = (name: string) => req.query.get(name);
      const after = q("after");
      const limit = Math.min(100, Number(q("limit") ?? 50));
      const entries = (state.auditLog.get(guild.id) ?? [])
        .filter((e) => !q("user_id") || e.user_id === q("user_id"))
        .filter(
          (e) =>
            !q("action_type") || e.action_type === Number(q("action_type")),
        )
        .filter((e) => !q("before") || BigInt(e.id) < BigInt(q("before")!))
        .filter((e) => !after || BigInt(e.id) > BigInt(after));
      const ordered = after ? entries : [...entries].reverse();
      const page = ordered.slice(0, limit);
      const named = new Set(
        page.flatMap((e) => [e.user_id, e.target_id, e.options?.id]),
      );
      const userIds = new Set(
        [...named].filter((id) => id && state.users.has(id)),
      );
      return respond.json({
        application_commands: [],
        audit_log_entries: page,
        auto_moderation_rules: [],
        guild_scheduled_events: [],
        integrations: [],
        threads: [],
        users: [...userIds].map((id) => state.requireUser(id!)),
        webhooks: [],
      });
    }),
  );
}
