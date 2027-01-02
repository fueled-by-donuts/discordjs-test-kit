import {
  AuditLogEvent,
  ChannelType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  GuildFeature,
  GuildMemberFlags,
  type APIAuditLogEntry,
  type APIBan,
  type APIGuildMember,
  type APIRole,
  type APIUser,
  type RESTPutAPIGuildBanJSONBody,
} from "discord-api-types/v10";
import { change, reasonOf, recordAudit } from "./audit.js";
import { watchProfile } from "./automod.js";
import { emojiNamed } from "./emojis.js";
import { pictureFrom } from "./images.js";
import {
  badLength,
  dateProblems,
  formError,
  idProblems,
  limitProblems,
  outOfRange,
  REQUIRED,
  requiredText,
  tooLong,
} from "./limits.js";
import { registerMemberSearch } from "./member-search.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, featuresOf, Permission } from "./payloads.js";
import {
  respond,
  type RestHandler,
  type RestRequest,
  type RestResponse,
} from "./rest.js";
import {
  canHandOut,
  canReach,
  compareRoles,
  editRole,
  highestRole,
  orderRoles,
  outranks,
  rankedRoles,
  roleDiff,
  setMemberRole,
  addRole,
  deleteRole,
} from "./roles.js";
import { snowflake } from "./snowflake.js";
import type { GuildRecord } from "./state.js";
import { sendVoiceServer, setVoiceState, voiceStateOf } from "./voice.js";

// Guild member, ban and role Routes. Sources: discord-api-docs resources/guild (Get/Modify Guild
// Member, Add/Remove Guild Member Role, Remove Guild Member, Create/Remove/Get Guild Ban, Get Guild
// Bans, Create/Modify/Delete Guild Role),
// topics/permissions#permission-hierarchy, and docs.discord.food/resources/guild. Which JSON code
// each refusal carries, and that a bad field is refused before a missing permission, are what the test
// guild answered on 2026-12-29 (contract runs 52614108191 and 52616741236), unless marked inferred.

/** What the test guild refused in a role. */
const roleProblems = ({
  name,
  color,
  permissions,
}: Record<string, unknown>) => [
  ...(name == null ? [] : badLength(["name"], name, 1, 100)),
  ...outOfRange(["color"], color, 0, 0xffffff),
  ...outOfRange(["permissions"], permissions, 0, Infinity),
];

/**
 * An icon takes a server with ROLE_ICONS, which Boost level 2 gives, and a second or third color one with
 * ENHANCED_ROLE_COLORS (discord-api-docs topics/permissions#role-object-role-colors-object).
 */
const roleExtras = (
  mock: DiscordMock,
  guild: GuildRecord,
  { icon, unicode_emoji, colors }: Record<string, unknown>,
) => {
  const shows = featuresOf(guild).includes(GuildFeature.RoleIcons);
  if (shows && icon && !pictureFrom(icon).hash)
    return mock.rest.gap("a role icon without a picture in it");
  if (
    shows &&
    unicode_emoji &&
    emojiNamed(mock.state, String(unicode_emoji))?.id !== null
  )
    return mock.rest.gap("a role icon that isn't a standard emoji");
  if ((icon || unicode_emoji) && !shows)
    return respond.error(
      403,
      50101,
      "This server needs more boosts to perform this action",
    );
  const { primary_color, secondary_color, tertiary_color } = (colors ??
    {}) as Partial<APIRole["colors"]>;
  if (secondary_color == null && tertiary_color == null) return undefined;
  if (!guild.gradientRoles)
    return respond.error(403, 670006, "Missing guild feature");
  // "When sending `tertiary_color` the API enforces the role color to be a holographic style with
  // values of" these three. What it does with others wasn't checked.
  const holographic =
    primary_color === 11127295 &&
    secondary_color === 16759788 &&
    tertiary_color === 16761760;
  return tertiary_color == null || holographic
    ? undefined
    : mock.rest.gap(
        "a role with three colors other than Discord's holographic ones (11127295, 16759788 and 16761760)",
      );
};

const nickProblems = (nick: unknown) => tooLong(["nick"], nick, 32);
/** "up to 28 days in the future" (Modify Guild Member, communication_disabled_until), and not in the past. */
const timeoutProblems = (until: unknown) => {
  if (typeof until !== "string") return [];
  const unread = dateProblems(["communication_disabled_until"], until);
  if (unread.length) return unread;
  const ahead = Date.parse(until) - Date.now();
  return ahead > MAX_TIMEOUT_MS || ahead < 0
    ? [
        {
          path: ["communication_disabled_until"],
          code: "INVALID_COMMUNICATION_DISABLED_TIMESTAMP",
          message: "Invalid communication disabled timestamp",
        },
      ]
    : [];
};

const unknownRole = () => respond.error(404, 10011, "Unknown Role");
const unknownBan = () => respond.error(404, 10026, "Unknown Ban");
const unknownGuild = () => respond.error(404, 10004, "Unknown Guild");
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;

export function registerMemberRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  const bot = state.bot.id;

  const guildOf = (req: RestRequest) => state.guilds.get(req.params.guildId!);
  const userOf = (req: RestRequest) =>
    req.params.userId === "@me" ? bot : req.params.userId!;
  /** 10013 for an id that names no user, 10007 for a user who isn't in the server. */
  const unknownMember = (userId: string) =>
    state.users.has(userId)
      ? respond.error(404, 10007, "Unknown Member")
      : respond.unknownUser();
  const botHas = (guild: GuildRecord, needed: bigint) =>
    (computePermissions(state, guild, bot) & needed) === needed;
  // "A bot can only kick, ban, and edit nicknames for users whose highest role is lower than the
  // bot's highest role."
  const above = (guild: GuildRecord, targetId: string) =>
    outranks(guild, bot, targetId);

  /** The bot's member as editing itself answers it, with its bio and permissions (contract run). */
  const ownMember = (guild: GuildRecord) => ({
    ...guild.members.get(bot)!,
    bio: guild.botBio,
    permissions: String(computePermissions(state, guild, bot)),
  });

  // docs.discord.food/resources/guild#leave-guild: 204. An owner can't leave without handing the
  // guild over; what Discord answers then is unchecked, so it's a Gap.
  rest.route(
    "DELETE",
    "/users/@me/guilds/:guildId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (guild.ownerId === bot)
        return rest.gap("the bot leaving a guild it owns");
      mock.removeBot(guild);
      return respond.noContent();
    }),
  );

  // List Guild Members (docs.discord.food/resources/guild#list-guild-members): ascending by user id,
  // `limit` 1-1000 (default 1), `after` a user id. "Restricted according to whether the
  // GUILD_MEMBERS Privileged Intent is enabled": what Discord answers without it is unchecked, so
  // it's a Gap.
  const limitOf = (req: RestRequest) => Number(req.query.get("limit") ?? 1);
  const byId = (a: APIGuildMember, b: APIGuildMember) =>
    BigInt(a.user.id) < BigInt(b.user.id) ? -1 : 1;
  rest.route(
    "GET",
    "/guilds/:guildId/members",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (!(mock.privilegedIntents & GatewayIntentBits.GuildMembers))
        return rest.gap("listing members without the GUILD_MEMBERS intent");
      const malformed = formError(limitProblems(req.query, 1000));
      if (malformed) return malformed;
      const after = BigInt(req.query.get("after") ?? 0);
      const members = [...guild.members.values()]
        .filter((m) => BigInt(m.user.id) > after)
        .sort(byId);
      return respond.json(members.slice(0, limitOf(req)));
    }),
  );

  // Query Guild Members (#query-guild-members): `query` against username and nickname, `limit`
  // 1-1000 (default 1). docs.discord.food says "contains" but also "functionally identical" to
  // gateway op 8, which matches a prefix; discord.js documents a prefix. The test guild matched the start
  // of the username in either case, never its middle (2026-12-29); a nickname is taken to be the same.
  // Registered before /members/:userId, which would otherwise answer "search" as a user id.
  registerMemberSearch(mock, authed);

  rest.route(
    "GET",
    "/guilds/:guildId/members/search",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const query = req.query.get("query");
      const malformed = formError([
        ...requiredText(["query"], query, 1, 100),
        ...limitProblems(req.query, 1000),
      ]);
      if (malformed) return malformed;
      const prefix = query!.toLowerCase();
      const matches = (name: string | null | undefined) =>
        !!name && name.toLowerCase().startsWith(prefix);
      return respond.json(
        [...guild.members.values()]
          .filter((m) => matches(m.user.username) || matches(m.nick))
          .sort(byId)
          .slice(0, limitOf(req)),
      );
    }),
  );

  rest.route(
    "GET",
    "/guilds/:guildId/members/:userId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const member = guild.members.get(userOf(req));
      return member ? respond.json(member) : unknownMember(userOf(req));
    }),
  );

  rest.route(
    "PATCH",
    "/guilds/:guildId/members/:userId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const userId = userOf(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      // By name, because discord.js's timeouts carry a `communicationDisabledUntil` Discord ignores.
      const self = userId === bot;
      const own = req.params.userId === "@me";
      const other = (own ? ["flags"] : ["avatar", "banner", "bio"]).find(
        (k) => k in body,
      );
      if (other) return rest.gap(`PATCH member ${other}`);
      // The bot's profile in the guild (Modify Current Member): a bio of up to 300 characters, though
      // docs.discord.food says 190, read as text whatever its type (test guild, 2026-12-29), and an avatar
      // and a banner, read as its account's are.
      // All before the permissions: the test guild refused a too-long nickname and timeout this way for the
      // owner, whom no bot may change (2026-12-29).
      const malformed = formError([
        ...nickProblems(body.nick),
        ...timeoutProblems(body.communication_disabled_until),
        ...tooLong(["bio"], body.bio, 300),
      ]);
      if (malformed) return malformed;
      const member = guild.members.get(userId);
      if (!member) return unknownMember(userId);

      if ("flags" in body) {
        // resources/guild#modify-guild-member: flags need "MANAGE_GUILD or MANAGE_ROLES or (MODERATE_MEMBERS
        // and KICK_MEMBERS and BAN_MEMBERS)". The test guild refused its bot, which has none of those, with
        // 50013 (2026-12-31); that any of them is enough, whoever the member is, is inferred, not checked.
        const allowed =
          botHas(guild, Permission.ManageGuild) ||
          botHas(guild, Permission.ManageRoles) ||
          botHas(
            guild,
            Permission.ModerateMembers |
              Permission.KickMembers |
              Permission.BanMembers,
          );
        if (!allowed) return respond.missingPermissions();
        // resources/guild#guild-member-object-guild-member-flags: the only editable one. What Discord makes
        // of a change to the others isn't documented.
        if (
          (Number(body.flags ?? 0) ^ member.flags) &
          ~GuildMemberFlags.BypassesVerification
        )
          return rest.gap("PATCH member flags other than BypassesVerification");
      }
      if ("nick" in body) {
        // Your own nickname through @me needs CHANGE_NICKNAME; through an id, even the bot's own,
        // MANAGE_NICKNAMES (contract run 45915019593 got 403 50013 with Change Nickname alone),
        // and the hierarchy for anyone else. The bot's own id with MANAGE_NICKNAMES is inferred.
        const allowed = own
          ? botHas(guild, Permission.ChangeNickname)
          : botHas(guild, Permission.ManageNicknames) &&
            (self || above(guild, userId));
        if (!allowed) return respond.missingPermissions();
      }
      if ("roles" in body) {
        const roles = (body.roles as string[] | null) ?? [];
        // "A bot can grant roles to other users that are of a lower position than its own highest role."
        const changed = [
          ...roles.filter((id) => !member.roles.includes(id)),
          ...member.roles.filter((id) => !roles.includes(id)),
        ];
        if (
          !botHas(guild, Permission.ManageRoles) ||
          changed.some((id) => {
            const role = guild.roles.get(id);
            return role && !canHandOut(guild, bot, role);
          })
        )
          return respond.missingPermissions();
        if (roles.some((id) => !guild.roles.has(id))) return unknownRole();
      }
      if ("communication_disabled_until" in body) {
        // "Will throw a 403 error if the user has the ADMINISTRATOR permission or is the owner."
        const isAdmin =
          (computePermissions(state, guild, userId) &
            Permission.Administrator) !==
          0n;
        if (
          !botHas(guild, Permission.ModerateMembers) ||
          !above(guild, userId) ||
          isAdmin
        )
          return respond.missingPermissions();
      }

      // Voice: mute needs MUTE_MEMBERS, deaf DEAFEN_MEMBERS, channel_id MOVE_MEMBERS plus CONNECT
      // to the target (null disconnects). Each "will throw a 400 error if the user is not in a
      // voice channel": the test guild gave 40032, before looking at the permissions or the channel,
      // and 10003 for an unknown channel and 50024 for a text one, all as 400. Disconnecting someone
      // who isn't in voice is 200 (2026-12-29).
      const voiceFields = {
        mute: Permission.MuteMembers,
        deaf: Permission.DeafenMembers,
        channel_id: Permission.MoveMembers,
      };
      const voiceChange = Object.entries(voiceFields).filter(
        ([key]) => key in body,
      );
      if (
        voiceChange.some(
          ([key]) => key !== "channel_id" || body[key] !== null,
        ) &&
        !voiceStateOf(mock, guild, userId)
      )
        return respond.error(
          400,
          40032,
          "Target user is not connected to voice.",
        );
      if (voiceChange.some(([, needed]) => !botHas(guild, needed)))
        return respond.missingPermissions();
      const target = body.channel_id as string | null | undefined;
      if (target) {
        const channel = state.channels.get(target);
        if (!channel) return respond.error(400, 10003, "Unknown Channel");
        if (!("guild_id" in channel) || channel.guild_id !== guild.id)
          return rest.gap("moving a member to another guild's channel");
        if (
          channel.type !== ChannelType.GuildVoice &&
          channel.type !== ChannelType.GuildStageVoice
        )
          return respond.wrongChannelType();
        const denied = mock.checkBotPerms(channel, Permission.Connect, {
          unconnected: true,
        });
        if (denied) return denied;
      }

      const memberChanges = (
        [
          "nick",
          "communication_disabled_until",
          "mute",
          "deaf",
          "flags",
        ] as const
      )
        .filter((key) => key in body && body[key] !== (member[key] ?? null))
        .map((key) => change(key, member[key] ?? null, body[key] ?? null));
      const roleChanges =
        "roles" in body
          ? roleDiff(guild, member.roles, (body.roles as string[] | null) ?? [])
          : [];
      const reason = reasonOf(req);

      if ("nick" in body) {
        member.nick = (body.nick as string | null) || null;
        watchProfile(mock, guild, member);
      }
      if ("flags" in body) member.flags = Number(body.flags ?? 0);
      if ("bio" in body) guild.botBio = String(body.bio ?? "");
      const pictures = member as {
        avatar?: string | null;
        banner?: string | null;
      };
      for (const key of ["avatar", "banner"] as const) {
        const { hash } = pictureFrom(body[key]);
        if (hash !== undefined) pictures[key] = hash;
      }
      if ("roles" in body)
        member.roles = [...((body.roles as string[] | null) ?? [])];
      if ("communication_disabled_until" in body)
        member.communication_disabled_until =
          (body.communication_disabled_until as string | null) ?? null;
      // Moving someone where they already are answers 200 and tells nobody (test guild, 2026-12-29).
      const moves =
        target !== undefined &&
        target !== (voiceStateOf(mock, guild, userId)?.channel_id ?? null);
      if (moves || "mute" in body || "deaf" in body)
        setVoiceState(mock, guild, userId, {
          channelId: target,
          mute: body.mute as boolean | undefined,
          deaf: body.deaf as boolean | undefined,
        });
      if (moves && self && target)
        void sendVoiceServer(mock, guild).catch((error: Error) =>
          mock.rest.gap(error.message),
        );
      // Neither names who was moved. The bot moving itself isn't logged (inferred, not checked).
      if (moves && userId !== bot)
        recordAudit(mock, guild, {
          action_type: target
            ? AuditLogEvent.MemberMove
            : AuditLogEvent.MemberDisconnect,
          user_id: bot,
          target_id: null,
          options: {
            count: "1",
            ...(target ? { channel_id: target } : {}),
          } as APIAuditLogEntry["options"],
          reason,
        });
      if (memberChanges.length > 0)
        recordAudit(mock, guild, {
          action_type: AuditLogEvent.MemberUpdate,
          user_id: bot,
          target_id: userId,
          changes: memberChanges,
          reason,
        });
      if (roleChanges.length > 0)
        recordAudit(mock, guild, {
          action_type: AuditLogEvent.MemberRoleUpdate,
          user_id: bot,
          target_id: userId,
          changes: roleChanges,
          reason,
        });
      // The test guild sent no GUILD_MEMBER_UPDATE for a new bio, nor for a move or a mute, which
      // VOICE_STATE_UPDATE tells (2026-12-29); deaf like mute is inferred.
      const silent = ["bio", ...Object.keys(voiceFields)];
      if (Object.keys(body).some((key) => !silent.includes(key)))
        mock.announceMember(guild, member);
      return respond.json(own ? ownMember(guild) : member);
    }),
  );

  // Add Guild Member (docs.discord.food/resources/guild) needs an OAuth2 access token with the
  // guilds.join scope. The World issues no OAuth2 tokens, so every token is refused with 50025:
  // the contract run got 403 50025 for a made-up token, even for a user already in the guild.
  // "The bot must be a member of the guild with the CREATE_INSTANT_INVITE permission"; 50013
  // without it, and checking it before the token, are inferred, not checked.
  rest.route(
    "PUT",
    "/guilds/:guildId/members/:userId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const body = (req.body ?? {}) as { access_token?: unknown };
      if (typeof body.access_token !== "string")
        return rest.gap("Add Guild Member without an access token");
      if (!botHas(guild, Permission.CreateInstantInvite))
        return respond.missingPermissions();
      return respond.error(403, 50025, "Invalid OAuth2 access token");
    }),
  );

  // Modify Current Guild Member Nick (docs.discord.food/resources/guild): deprecated, "see Modify
  // Current Guild Member". The contract run got 200 and the member object, as through @me, with
  // Change Nickname.
  rest.route(
    "PATCH",
    "/guilds/:guildId/members/@me/nick",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const member = guild.members.get(bot)!;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const other = Object.keys(body).find((key) => key !== "nick");
      if (other) return rest.gap(`PATCH members/@me/nick ${other}`);
      const malformed = formError(nickProblems(body.nick));
      if (malformed) return malformed;
      if (!botHas(guild, Permission.ChangeNickname))
        return respond.missingPermissions();
      const nick = (body.nick as string | null | undefined) || null;
      if (nick !== (member.nick ?? null))
        recordAudit(mock, guild, {
          action_type: AuditLogEvent.MemberUpdate,
          user_id: bot,
          target_id: bot,
          changes: [change("nick", member.nick ?? null, nick)],
          reason: reasonOf(req),
        });
      member.nick = nick;
      watchProfile(mock, guild, member);
      mock.announceMember(guild, member);
      return respond.json(ownMember(guild));
    }),
  );

  const memberRole = (add: boolean) =>
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const userId = req.params.userId!;
      if (!state.users.has(userId)) return respond.unknownUser();
      const role = guild.roles.get(req.params.roleId!);
      // Nobody holds or loses @everyone.
      if (!role || role.id === guild.id) return unknownRole();
      const member = guild.members.get(userId);
      if (!member) return unknownMember(userId);
      if (
        !botHas(guild, Permission.ManageRoles) ||
        !canHandOut(guild, bot, role)
      )
        return respond.missingPermissions();
      setMemberRole(mock, guild, member, role, add, {
        id: bot,
        reason: reasonOf(req),
      });
      return respond.noContent();
    });
  rest.route(
    "PUT",
    "/guilds/:guildId/members/:userId/roles/:roleId",
    memberRole(true),
  );
  rest.route(
    "DELETE",
    "/guilds/:guildId/members/:userId/roles/:roleId",
    memberRole(false),
  );

  rest.route(
    "DELETE",
    "/guilds/:guildId/members/:userId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const userId = req.params.userId!;
      if (!state.users.has(userId)) return respond.unknownUser();
      const isMember = guild.members.has(userId);
      if (
        !botHas(guild, Permission.KickMembers) ||
        (isMember && !above(guild, userId))
      )
        return respond.missingPermissions();
      // Kicking someone who isn't there is a success, and does nothing.
      if (isMember)
        kickMember(mock, guild, state.requireUser(userId), bot, reasonOf(req));
      return respond.noContent();
    }),
  );

  rest.route(
    "PUT",
    "/guilds/:guildId/bans/:userId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const userId = req.params.userId!;
      // docs.discord.food Create Guild Ban: `delete_message_seconds` "0-604800, default 0" deletes
      // "previous messages sent by the banned user".
      const body = (req.body ?? {}) as RESTPutAPIGuildBanJSONBody;
      const malformed = formError([
        ...outOfRange(
          ["delete_message_seconds"],
          body.delete_message_seconds,
          0,
          604_800,
        ),
        ...outOfRange(["delete_message_days"], body.delete_message_days, 0, 7),
      ]);
      if (malformed) return malformed;
      const user = state.users.get(userId);
      if (!user) return respond.unknownUser();
      if (
        !botHas(guild, Permission.BanMembers) ||
        (guild.members.has(userId) && !above(guild, userId))
      )
        return respond.missingPermissions();
      const seconds = Number(body.delete_message_seconds ?? 0);
      banUser(mock, guild, user, bot, reasonOf(req), seconds);
      return respond.noContent();
    }),
  );

  rest.route(
    "DELETE",
    "/guilds/:guildId/bans/:userId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (!botHas(guild, Permission.BanMembers))
        return respond.missingPermissions();
      const ban = guild.bans.get(req.params.userId!);
      if (!ban)
        return state.users.has(req.params.userId!)
          ? unknownBan()
          : unknownMember(req.params.userId!);
      guild.bans.delete(req.params.userId!);
      announceBan(mock, guild, GatewayDispatchEvents.GuildBanRemove, ban);
      recordAudit(mock, guild, {
        action_type: AuditLogEvent.MemberBanRemove,
        user_id: bot,
        target_id: ban.user.id,
        reason: reasonOf(req),
      });
      return respond.noContent();
    }),
  );

  // Bulk Guild Ban (#bulk-guild-ban, deprecated for /bulk-ban/v2, which discord.js 14 doesn't
  // call): BAN_MEMBERS and MANAGE_GUILD, at most 200 ids. A ban fails "if the user is already
  // banned, the user has a higher role than the current user, the user is the owner of the
  // guild, or the user is the current user"; none banned, or none asked for, is 500000 (test
  // guild, 2026-12-29).
  rest.route(
    "POST",
    "/guilds/:guildId/bulk-ban",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const body = (req.body ?? {}) as {
        user_ids?: string[];
        delete_message_seconds?: number;
      };
      const ids = body.user_ids;
      const malformed = formError([
        ...(ids == null
          ? [{ path: ["user_ids"], ...REQUIRED }]
          : tooLong(["user_ids"], ids, 200)),
        ...outOfRange(
          ["delete_message_seconds"],
          body.delete_message_seconds,
          0,
          604_800,
        ),
      ]);
      if (malformed) return malformed;
      if (!botHas(guild, Permission.BanMembers | Permission.ManageGuild))
        return respond.missingPermissions();
      if ((body.delete_message_seconds ?? 0) > 0)
        return rest.gap("bulk ban with delete_message_seconds");
      const banned: string[] = [];
      const failed: string[] = [];
      for (const id of ids!) {
        const user = state.users.get(id);
        if (
          !user ||
          id === bot ||
          guild.bans.has(id) ||
          (guild.members.has(id) && !above(guild, id))
        )
          failed.push(id);
        else {
          banUser(mock, guild, user, bot, reasonOf(req));
          banned.push(id);
        }
      }
      if (!banned.length)
        return respond.error(400, 500000, "Failed to ban users");
      return respond.json({ banned_users: banned, failed_users: failed });
    }),
  );

  const canReadBans = (guild: GuildRecord) =>
    botHas(guild, Permission.BanMembers) ||
    botHas(guild, Permission.ViewAuditLog);

  rest.route(
    "GET",
    "/guilds/:guildId/bans/:userId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (!canReadBans(guild)) return respond.missingPermissions();
      const ban = guild.bans.get(req.params.userId!);
      return ban ? respond.json(ban) : unknownBan();
    }),
  );

  rest.route(
    "GET",
    "/guilds/:guildId/bans",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const malformed = formError(limitProblems(req.query, 1000));
      if (malformed) return malformed;
      if (!canReadBans(guild)) return respond.missingPermissions();
      // "Users will always be returned in ascending order by user.id. If both before and after are
      // provided, only before is respected."
      const limit = Number(req.query.get("limit") ?? 1000);
      const before = req.query.get("before");
      const after = before ? null : req.query.get("after");
      const ids = [...guild.bans.keys()]
        .sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1))
        .filter((id) => !before || BigInt(id) < BigInt(before))
        .filter((id) => !after || BigInt(id) > BigInt(after));
      const page = before ? ids.slice(-limit) : ids.slice(0, limit);
      return respond.json(page.map((id) => guild.bans.get(id)!));
    }),
  );

  // topics/permissions#permission-hierarchy: "A bot can edit roles of a lower position than its
  // highest role, but it can only grant permissions it has to those roles."
  const grantable = (guild: GuildRecord, permissions: unknown) =>
    permissions == null ||
    botHas(guild, BigInt(permissions as string | number));
  const ROLE_FIELDS = [
    "name",
    "permissions",
    "color",
    "colors",
    "hoist",
    "mentionable",
    "icon",
    "unicode_emoji",
  ];
  /** A null in an edit puts the default back. That `mentionable` goes as `hoist` does is inferred. */
  const roleDefaults = {
    name: "new role",
    hoist: false,
    mentionable: false,
  };
  const roleSettings = (body: Record<string, unknown>) => ({
    ...Object.fromEntries(
      Object.entries(roleDefaults).flatMap(([key, unset]) =>
        body[key] === undefined ? [] : [[key, body[key] ?? unset]],
      ),
    ),
    ...(body.icon === undefined ? {} : { icon: pictureFrom(body.icon).hash }),
    ...(body.unicode_emoji === undefined
      ? {}
      : { unicode_emoji: (body.unicode_emoji as string | null) || null }),
  });
  // Either names both on the role, on create and on edit (test guild, 2026-12-26). `colors` winning
  // over `color` is inferred. A null `color` takes the color away (2026-12-29).
  const roleColors = ({ color, colors }: Record<string, unknown>) => {
    const given = (colors ??
      (color === undefined ? undefined : { primary_color: color ?? 0 })) as
      | Partial<APIRole["colors"]>
      | undefined;
    if (!given) return {};
    const { primary_color = 0 } = given;
    return {
      color: primary_color,
      colors: {
        secondary_color: null,
        tertiary_color: null,
        ...given,
        primary_color,
      },
    };
  };

  // docs.discord.food/resources/guild#list-guild-roles: every role. "User must be a member of the guild."
  rest.route(
    "GET",
    "/guilds/:guildId/roles",
    authed((req) => {
      const guild = guildOf(req);
      return guild ? respond.json([...guild.roles.values()]) : unknownGuild();
    }),
  );

  // Get Guild Role Member Counts (#get-guild-role-member-counts): role id to member count. The
  // example leaves out @everyone, and discord.js says so (RoleManager#fetchMemberCounts: "This
  // does not include the @everyone role"). Registered before /roles/:roleId,
  // which would otherwise answer "member-counts" as an unknown role.
  rest.route(
    "GET",
    "/guilds/:guildId/roles/member-counts",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const members = [...guild.members.values()];
      return respond.json(
        Object.fromEntries(
          [...guild.roles.keys()]
            .filter((id) => id !== guild.id)
            .map((id) => [
              id,
              members.filter((m) => m.roles.includes(id)).length,
            ]),
        ),
      );
    }),
  );

  // Get Guild Role (#get-guild-role): the role, else 10011 Unknown Role.
  rest.route(
    "GET",
    "/guilds/:guildId/roles/:roleId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const role = guild.roles.get(req.params.roleId!);
      return role ? respond.json(role) : unknownRole();
    }),
  );

  // Modify Guild Role Positions (#modify-guild-role-positions): an array of { id, position },
  // MANAGE_ROLES, answers every role. The test guild, on 2026-12-26, sorted the roles by the position
  // asked for, or the one they had, with the newest lowest on a tie, and numbered them from 1. "A bot
  // can only sort roles lower than its highest role" (Permission Hierarchy): what counts is the order
  // that comes out. A role put above the bot's is refused, with 50013 as a 400, while the bot's own
  // may be asked anywhere that leaves it where it ranks: discord.js's setPosition sends every role.
  // Roles above the bot's being held to the same is inferred.
  rest.route(
    "PATCH",
    "/guilds/:guildId/roles",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (!Array.isArray(req.body)) return respond.invalidFormBody();
      if (!botHas(guild, Permission.ManageRoles))
        return respond.missingPermissions();
      const moves = new Map<string, number>();
      for (const entry of req.body as {
        id?: string;
        position?: number | null;
      }[]) {
        // A role that isn't there is left out, not refused (test guild, 2026-12-29).
        if (!entry.id || !guild.roles.has(entry.id)) continue;
        if (entry.position != null) moves.set(entry.id, entry.position);
      }
      const wanted = ({ id, position }: APIRole) => ({
        id,
        position: moves.get(id) ?? position,
      });
      const before = rankedRoles(guild);
      const after = before.toSorted((a, b) =>
        compareRoles(wanted(a), wanted(b)),
      );
      const top = highestRole(guild, bot);
      const outOfReach = (roles: APIRole[]) =>
        roles.slice(Math.max(0, roles.indexOf(top))).map((role) => role.id);
      if (
        guild.ownerId !== bot &&
        outOfReach(before).join() !== outOfReach(after).join()
      )
        return respond.error(400, 50013, "Missing Permissions");
      const asked = after.filter(
        (role) => wanted(role).position !== role.position,
      );
      orderRoles(mock, guild, after, asked, {
        id: bot,
        reason: reasonOf(req),
      });
      return respond.json([...guild.roles.values()]);
    }),
  );

  // Create Guild Role: "All JSON params are optional"; name defaults to "new role", permissions to
  // @everyone's. Fires GUILD_ROLE_CREATE. The new role gets position 1 and the others keep theirs, so
  // roles share a position until someone sorts them (test guild, 2026-12-26).
  rest.route(
    "POST",
    "/guilds/:guildId/roles",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const other = Object.keys(body).find((key) => !ROLE_FIELDS.includes(key));
      if (other) return rest.gap(`create role with ${other}`);
      const invalid = formError(roleProblems(body));
      if (invalid) return invalid;
      if (
        !botHas(guild, Permission.ManageRoles) ||
        !grantable(guild, body.permissions)
      )
        return respond.missingPermissions();
      const extras = roleExtras(mock, guild, body);
      if (extras) return extras;
      const everyone = guild.roles.get(guild.id)!;
      const role: APIRole = {
        ...everyone,
        name: roleDefaults.name,
        ...roleSettings(body),
        ...roleColors(body),
        id: snowflake(),
        permissions: String(body.permissions ?? everyone.permissions),
        position: 1,
      };
      addRole(mock, guild, role, { id: bot, reason: reasonOf(req) });
      return respond.json(role);
    }),
  );

  // Modify Guild Role: "All parameters to this endpoint are optional and nullable." Fires
  // GUILD_ROLE_UPDATE.
  rest.route(
    "PATCH",
    "/guilds/:guildId/roles/:roleId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const role = guild.roles.get(req.params.roleId!);
      if (!role) return unknownRole();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const other = Object.keys(body).find((key) => !ROLE_FIELDS.includes(key));
      if (other) return rest.gap(`modify role ${other}`);
      const invalid = formError(roleProblems(body));
      if (invalid) return invalid;
      if (
        !botHas(guild, Permission.ManageRoles) ||
        !canReach(guild, bot, role) ||
        !grantable(guild, body.permissions)
      )
        return respond.missingPermissions();
      const extras = roleExtras(mock, guild, body);
      if (extras) return extras;
      const { permissions } = body;
      editRole(
        mock,
        guild,
        role,
        {
          ...roleSettings(body),
          ...roleColors(body),
          ...(permissions == null ? {} : { permissions: String(permissions) }),
        },
        { id: bot, reason: reasonOf(req) },
      );
      return respond.json(role);
    }),
  );

  // Delete Guild Role: 204, fires GUILD_ROLE_DELETE. @everyone can't be deleted:
  // 50028 Invalid Role.
  rest.route(
    "DELETE",
    "/guilds/:guildId/roles/:roleId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      const role = guild.roles.get(req.params.roleId!);
      if (!role) return unknownRole();
      if (role.id === guild.id)
        return respond.error(400, 50028, "Invalid Role");
      if (!botHas(guild, Permission.ManageRoles) || !canReach(guild, bot, role))
        return respond.missingPermissions();
      if (role.managed) return rest.gap("deleting another bot's role");
      deleteRole(mock, guild, role, { id: bot, reason: reasonOf(req) });
      return respond.noContent();
    }),
  );

  // Prune (resources/guild#get-guild-prune-count, #begin-guild-prune): Manage Server and Kick
  // Members; `days` 1-30, 7 by default; members with no roles, or only roles in `include_roles`,
  // who haven't been seen for `days`. Begin Prune fires GUILD_MEMBER_REMOVE for each, and `pruned`
  // is null when compute_prune_count is false. Inferred, not checked: "seen" is the member's
  // `inactiveDays` from the World (everyone else was seen just now),
  // and one MEMBER_PRUNE audit log entry. The PRUNE_REQUIRES_ADMIN feature isn't modelled, and a
  // role at or above the bot's in `include_roles` is a Gap.
  const prunable = (guild: GuildRecord, days: number, include: string[]) => {
    const since = Date.now() - days * 86_400_000;
    return [...guild.members.values()].filter(
      (m) =>
        m.roles.every((id) => include.includes(id)) &&
        (guild.lastSeen.get(m.user.id) ?? Date.now()) <= since,
    );
  };
  const pruneRequest = (
    req: RestRequest,
    days: unknown,
    include: string[],
    run: (guild: GuildRecord, days: number, include: string[]) => RestResponse,
  ) => {
    const guild = guildOf(req);
    if (!guild) return unknownGuild();
    const malformed = formError([
      ...outOfRange(["days"], days, 1, 30),
      ...include.flatMap((id, i) => idProblems(["include_roles", i], id)),
    ]);
    if (malformed) return malformed;
    if (!botHas(guild, Permission.ManageGuild | Permission.KickMembers))
      return respond.missingPermissions();
    const n = Number(days ?? 7);
    if (
      include.some((id) => {
        const role = guild.roles.get(id);
        return role && !canReach(guild, bot, role);
      })
    )
      return rest.gap("pruning a role at or above the bot's");
    return run(guild, n, include);
  };
  rest.route(
    "GET",
    "/guilds/:guildId/prune",
    authed((req) =>
      pruneRequest(
        req,
        req.query.get("days") ?? undefined,
        req.query.get("include_roles")?.split(",").filter(Boolean) ?? [],
        (guild, days, include) =>
          respond.json({ pruned: prunable(guild, days, include).length }),
      ),
    ),
  );
  rest.route(
    "POST",
    "/guilds/:guildId/prune",
    authed((req) => {
      const body = (req.body ?? {}) as {
        days?: unknown;
        include_roles?: string[];
        compute_prune_count?: boolean;
      };
      return pruneRequest(
        req,
        body.days,
        body.include_roles ?? [],
        (guild, days, include) => {
          const pruned = prunable(guild, days, include);
          for (const m of pruned) mock.removeMember(guild, m.user);
          recordAudit(mock, guild, {
            action_type: AuditLogEvent.MemberPrune,
            user_id: bot,
            target_id: null,
            options: {
              delete_member_days: String(days),
              members_removed: String(pruned.length),
            },
            reason: reasonOf(req),
          });
          return respond.json({
            pruned: body.compute_prune_count === false ? null : pruned.length,
          });
        },
      );
    }),
  );
}

/** GUILD_BAN_ADD/REMOVE: GUILD_MODERATION, "only sent to bots with the BAN_MEMBERS or VIEW_AUDIT_LOG permission". */
function announceBan(
  mock: DiscordMock,
  guild: GuildRecord,
  t: string,
  ban: APIBan,
  extra: Record<string, unknown> = {},
) {
  const perms = computePermissions(mock.state, guild, mock.state.bot.id);
  if (perms & (Permission.BanMembers | Permission.ViewAuditLog))
    mock.gateway.dispatch(
      t,
      { guild_id: guild.id, user: ban.user, ...extra },
      GatewayIntentBits.GuildModeration,
    );
}

/**
 * Removes `user`'s messages in `guild` (threads included) posted within the last `seconds`. Guild
 * Ban Add carries `delete_message_secs` (docs.discord.food gateway-events). Neither page says the
 * deletion fires Message Delete events, so the mock sends none: a bot that needs them fails here
 * rather than passing where Discord might not send them. Inferred, not checked.
 */
function deleteRecentMessages(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  seconds: number,
) {
  const since = Date.now() - seconds * 1000;
  for (const channel of mock.state.channels.values()) {
    if (!("guild_id" in channel) || channel.guild_id !== guild.id) continue;
    for (const message of [...(mock.state.messages.get(channel.id) ?? [])])
      if (
        message.author.id === user.id &&
        Date.parse(message.timestamp) >= since
      )
        mock.state.deleteMessage(channel.id, message.id);
  }
}

/** `executorId` kicks `user`: GUILD_MEMBER_REMOVE, and a MEMBER_KICK audit log entry. */
export function kickMember(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  executorId: string,
  reason?: string,
) {
  mock.removeMember(guild, user);
  recordAudit(mock, guild, {
    action_type: AuditLogEvent.MemberKick,
    user_id: executorId,
    target_id: user.id,
    reason,
  });
}

/**
 * `executorId` bans `user`. docs.discord.food: "Fires a Guild Ban Add and optionally a Guild
 * Member Remove"; and a MEMBER_BAN_ADD audit log entry.
 */
export function banUser(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  executorId: string,
  reason?: string,
  deleteMessageSeconds = 0,
) {
  const ban: APIBan = { user, reason: reason ?? null };
  guild.bans.set(user.id, ban);
  if (guild.members.has(user.id)) mock.removeMember(guild, user);
  if (deleteMessageSeconds > 0)
    deleteRecentMessages(mock, guild, user, deleteMessageSeconds);
  announceBan(mock, guild, GatewayDispatchEvents.GuildBanAdd, ban, {
    delete_message_secs: deleteMessageSeconds,
  });
  recordAudit(mock, guild, {
    action_type: AuditLogEvent.MemberBanAdd,
    user_id: executorId,
    target_id: user.id,
    reason,
  });
}
