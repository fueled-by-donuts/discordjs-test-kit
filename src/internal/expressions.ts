import {
  AuditLogEvent,
  GatewayDispatchEvents,
  GatewayIntentBits,
  StickerFormatType,
  StickerType,
  type APIEmoji,
  type APIUser,
} from "discord-api-types/v10";
import { reasonOf, recordAudit } from "./audit.js";
import { isAnimated, pictureFrom } from "./images.js";
import {
  badLength,
  formError,
  type Problem,
  REQUIRED,
  requiredText,
  tooLong,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import { respond, type RestHandler, type RestResponse } from "./rest.js";
import { snowflake } from "./snowflake.js";
import { STANDARD_STICKERS, STICKER_PACKS } from "./standard-stickers.js";
import type { GuildRecord } from "./state.js";

// Custom emojis and guild stickers ("expressions"). Sources: discord-api-docs resources/emoji
// (the emoji object, List, Get, Create, Modify, Delete Guild Emoji), resources/sticker (the
// sticker object, List and Get Guild Stickers), events/gateway-events (Guild Emojis Update and
// Guild Stickers Update carry the guild's whole list), events/gateway (GUILD_EXPRESSIONS),
// resources/audit-log (EMOJI_CREATE 60 to 62, STICKER_CREATE 90 to 92), opcodes-and-status-codes
// (30008, 30039), docs.discord.food/resources/emoji (names 2-32 characters, 50 emojis without
// boosts, `user` only from List and Get), docs.discord.food/resources/sticker (the bot's Create,
// Modify and Delete Guild Sticker).

export type ExpressionKind = "emoji" | "sticker";

// docs.discord.food: "The default emoji limit is 50", for normal and animated each; discord-api-docs
// resources/sticker: "five free sticker slots by default". Boosts aren't modelled.
const EMOJI_LIMIT = 50;
const STICKER_LIMIT = 5;

const NAME_LENGTH = { emoji: [2, 32], sticker: [2, 30] } as const;

const store = (guild: GuildRecord, kind: ExpressionKind) =>
  kind === "emoji" ? guild.emojis : guild.stickers;

function badName(kind: ExpressionKind, name: string) {
  const [min, max] = NAME_LENGTH[kind];
  return badLength(["name"], name, min, max).length > 0;
}

const isDataUri = (image: unknown) =>
  typeof image === "string" && image.startsWith("data:");

const isAvif = (image: unknown) =>
  /^.{4}ftypavi[fs]/s.test(
    Buffer.from(String(image).split(",")[1] ?? "", "base64").toString("latin1"),
  );

function emojiName(name: unknown): Problem[] {
  if (name == null) return [{ path: ["name"], ...REQUIRED }];
  const length = badLength(["name"], name, ...NAME_LENGTH.emoji);
  return length.length || /^\w+$/.test(String(name).trim())
    ? length
    : [
        {
          path: ["name"],
          code: "STRING_TYPE_REGEX",
          message: "String value did not match validation regex.",
        },
      ];
}

/**
 * What the test guild refused in a new emoji, a server's or the application's (2026-12-29). Both go up
 * to 2 MiB, though the docs say 256 KiB.
 */
function refusedEmoji({
  name,
  image,
}: Record<string, unknown>): RestResponse | undefined {
  const problems = emojiName(name);
  const picture = (code: string, message: string) =>
    problems.push({ path: ["image"], code, message });
  if (image == null) problems.push({ path: ["image"], ...REQUIRED });
  else if (!isDataUri(image))
    picture(
      "BINARY_TYPE_INVALID_DATA_URI",
      "Only data uri strings can be used.",
    );
  else {
    const data = String(image).slice(String(image).indexOf(",") + 1);
    if (Buffer.from(data, "base64").length > 2048 * 1024)
      picture("BINARY_TYPE_MAX_SIZE", "File cannot be larger than 2048.0 kb.");
  }
  return (
    formError(problems) ??
    // "Emoji can be uploaded as JPEG, PNG, GIF, WebP, and AVIF formats" (resources/emoji).
    (pictureFrom(image).broken && !isAvif(image)
      ? respond.error(400, 50046, "Invalid Asset")
      : undefined)
  );
}

/** CREATE_GUILD_EXPRESSIONS creates, and edits or deletes one's own; MANAGE_GUILD_EXPRESSIONS any. */
function mayChange(
  mock: DiscordMock,
  guild: GuildRecord,
  userId: string,
  creatorId: string | undefined,
) {
  const perms = computePermissions(mock.state, guild, userId);
  if (perms & Permission.ManageGuildExpressions) return true;
  return (
    (creatorId === undefined || creatorId === userId) &&
    (perms & Permission.CreateGuildExpressions) !== 0n
  );
}

/** GUILD_EMOJIS_UPDATE or GUILD_STICKERS_UPDATE with the guild's whole list, without `user`. */
function announce(mock: DiscordMock, guild: GuildRecord, kind: ExpressionKind) {
  if (kind === "emoji")
    mock.gateway.dispatch(
      GatewayDispatchEvents.GuildEmojisUpdate,
      {
        guild_id: guild.id,
        emojis: [...guild.emojis.values()].map(({ user: _, ...e }) => e),
      },
      GatewayIntentBits.GuildExpressions,
    );
  else
    mock.gateway.dispatch(
      GatewayDispatchEvents.GuildStickersUpdate,
      {
        guild_id: guild.id,
        stickers: [...guild.stickers.values()].map(({ user: _, ...s }) => s),
      },
      GatewayIntentBits.GuildExpressions,
    );
}

const AUDIT = {
  emoji: [
    AuditLogEvent.EmojiCreate,
    AuditLogEvent.EmojiUpdate,
    AuditLogEvent.EmojiDelete,
  ],
  sticker: [
    AuditLogEvent.StickerCreate,
    AuditLogEvent.StickerUpdate,
    AuditLogEvent.StickerDelete,
  ],
} as const;

/** Whether `guild` is at its limit for this kind (and, for emojis, animated or not). */
function full(guild: GuildRecord, kind: ExpressionKind, animated: boolean) {
  if (kind === "sticker") return guild.stickers.size >= STICKER_LIMIT;
  return (
    [...guild.emojis.values()].filter((e) => !!e.animated === animated)
      .length >= EMOJI_LIMIT
  );
}

function add(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  kind: ExpressionKind,
  name: string,
  opts: {
    animated?: boolean;
    roles?: string[];
    reason?: string;
    description?: string | null;
    tags?: string;
    formatType?: StickerFormatType;
  } = {},
) {
  const id = snowflake();
  if (kind === "emoji")
    guild.emojis.set(id, {
      id,
      name,
      roles: opts.roles ?? [],
      user,
      require_colons: true,
      managed: false,
      animated: opts.animated ?? false,
      available: true,
    });
  else
    guild.stickers.set(id, {
      id,
      name,
      description: opts.description ?? null,
      tags: opts.tags ?? name,
      type: StickerType.Guild,
      format_type: opts.formatType ?? StickerFormatType.PNG,
      available: true,
      guild_id: guild.id,
      user,
    });
  announce(mock, guild, kind);
  recordAudit(mock, guild, {
    action_type: AUDIT[kind][0],
    user_id: user.id,
    target_id: id,
    changes: [{ key: "name", new_value: name }],
    reason: opts.reason,
  });
  return id;
}

function rename(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  kind: ExpressionKind,
  id: string,
  name: string,
  reason?: string,
) {
  const expression = store(guild, kind).get(id)!;
  const before = expression.name;
  expression.name = name;
  announce(mock, guild, kind);
  recordAudit(mock, guild, {
    action_type: AUDIT[kind][1],
    user_id: user.id,
    target_id: id,
    changes: [{ key: "name", old_value: before ?? undefined, new_value: name }],
    reason,
  });
}

function remove(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  kind: ExpressionKind,
  id: string,
  reason?: string,
) {
  const expression = store(guild, kind).get(id)!;
  store(guild, kind).delete(id);
  announce(mock, guild, kind);
  recordAudit(mock, guild, {
    action_type: AUDIT[kind][2],
    user_id: user.id,
    target_id: id,
    changes: [{ key: "name", old_value: expression.name ?? undefined }],
    reason,
  });
}

function requireChange(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  kind: ExpressionKind,
  id: string,
) {
  const expression = store(guild, kind).get(id);
  if (!expression)
    throw new Error(`discordjs-test-kit: that ${kind} was deleted`);
  if (!mayChange(mock, guild, user.id, expression.user.id))
    throw new Error(
      `discordjs-test-kit: ${user.username} can't change someone else's ${kind} without Manage Expressions, or their own without Create Expressions`,
    );
}

/** `user` uploads an emoji or sticker from the Discord app; returns its id. */
export function uploadExpression(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  kind: ExpressionKind,
  name: string,
) {
  if (badName(kind, name))
    throw new Error(
      `discordjs-test-kit: a ${kind} name is ${NAME_LENGTH[kind].join("-")} characters`,
    );
  if (!mayChange(mock, guild, user.id, undefined))
    throw new Error(
      `discordjs-test-kit: ${user.username} can't upload a ${kind} without Create Expressions`,
    );
  if (full(guild, kind, false))
    throw new Error(
      `discordjs-test-kit: ${guild.name} has no ${kind} slots left`,
    );
  return add(mock, guild, user, kind, name);
}

/** `user` renames an emoji or sticker from the Discord app. */
export function renameExpression(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  kind: ExpressionKind,
  id: string,
  name: string,
) {
  requireChange(mock, guild, user, kind, id);
  if (badName(kind, name))
    throw new Error(
      `discordjs-test-kit: a ${kind} name is ${NAME_LENGTH[kind].join("-")} characters`,
    );
  rename(mock, guild, user, kind, id, name);
}

/** `user` deletes an emoji or sticker from the Discord app. */
export function deleteExpression(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  kind: ExpressionKind,
  id: string,
) {
  requireChange(mock, guild, user, kind, id);
  remove(mock, guild, user, kind, id);
}

export function registerExpressionRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  const bot = () => state.bot;
  const can = (guild: GuildRecord, flag: bigint) =>
    (computePermissions(state, guild, state.bot.id) & flag) !== 0n;
  const unknownEmoji = () => respond.error(404, 10014, "Unknown Emoji");
  const unknownSticker = () => respond.error(404, 10060, "Unknown sticker");
  const guildOf = (id: string) => state.guilds.get(id);
  const unknownGuild = () => respond.error(404, 10004, "Unknown Guild");
  const shown = <T extends { user: APIUser }>(item: T, withUser: boolean) => {
    if (withUser) return item;
    const { user: _, ...withoutUser } = item;
    return withoutUser;
  };
  const either = (guild: GuildRecord) =>
    can(guild, Permission.CreateGuildExpressions) ||
    can(guild, Permission.ManageGuildExpressions);

  // List Guild Emojis / Stickers: `user` with CREATE or MANAGE_GUILD_EXPRESSIONS.
  rest.route(
    "GET",
    "/guilds/:guildId/emojis",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      return respond.json(
        [...guild.emojis.values()].map((e) => shown(e, either(guild))),
      );
    }),
  );
  rest.route(
    "GET",
    "/guilds/:guildId/stickers",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      return respond.json(
        [...guild.stickers.values()].map((s) => shown(s, either(guild))),
      );
    }),
  );

  // Get Guild Emoji: `user` with MANAGE_GUILD_EXPRESSIONS, or CREATE_GUILD_EXPRESSIONS on the
  // bot's own. Get Guild Sticker: with either.
  rest.route(
    "GET",
    "/guilds/:guildId/emojis/:emojiId",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      const emoji = guild.emojis.get(req.params.emojiId!);
      if (!emoji) return unknownEmoji();
      const withUser =
        can(guild, Permission.ManageGuildExpressions) ||
        (emoji.user.id === state.bot.id &&
          can(guild, Permission.CreateGuildExpressions));
      return respond.json(shown(emoji, withUser));
    }),
  );
  rest.route(
    "GET",
    "/guilds/:guildId/stickers/:stickerId",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      const sticker = guild.stickers.get(req.params.stickerId!);
      if (!sticker) return unknownSticker();
      return respond.json(shown(sticker, either(guild)));
    }),
  );

  // Get Sticker (docs.discord.food/resources/sticker): any sticker by id, for client.fetchSticker()
  // and sticker.fetch(). `user` is documented only for List and Get Guild Sticker, so it's left out.
  // A standard sticker is a Gap: the kit knows its name and format, not its pack, description or tags.
  // So is a sticker from a guild the bot isn't in: the page doesn't say whether Discord serves it.
  rest.route(
    "GET",
    "/stickers/:stickerId",
    authed((req) => {
      for (const guild of state.guilds.values()) {
        const sticker = guild.stickers.get(req.params.stickerId!);
        if (!sticker) continue;
        if (!state.botIn(guild.id))
          return rest.gap("a sticker from a guild the bot isn't in");
        return respond.json(shown(sticker, false));
      }
      const standard = STANDARD_STICKERS.get(req.params.stickerId!);
      return standard ? respond.json(standard) : unknownSticker();
    }),
  );

  // List Sticker Packs and Get Sticker Pack, with the test guild's 404 and 50035 (2026-12-31).
  rest.route(
    "GET",
    "/sticker-packs",
    authed(() => respond.json({ sticker_packs: STICKER_PACKS })),
  );
  rest.route(
    "GET",
    "/sticker-packs/:packId",
    authed((req) => {
      const pack = STICKER_PACKS.find(({ id }) => id === req.params.packId);
      return pack
        ? respond.json(pack)
        : respond.error(404, 10061, "Unknown sticker pack");
    }),
  );

  const rolesOf = (guild: GuildRecord, ids: unknown) =>
    ((ids ?? []) as string[]).filter((id) => guild.roles.has(id));

  // Create Guild Emoji: CREATE_GUILD_EXPRESSIONS; `image` is image data (reference#image-data, a
  // data URI). `roles` the guild doesn't have are left out, here and in an edit (test guild, 2026-12-29).
  rest.route(
    "POST",
    "/guilds/:guildId/emojis",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      if (!can(guild, Permission.CreateGuildExpressions))
        return respond.missingPermissions();
      const body = (req.body ?? {}) as Record<string, unknown>;
      // An image that isn't a data URI counts as none here, unlike in an application emoji.
      const refused = refusedEmoji({
        name: body.name,
        image: isDataUri(body.image) ? body.image : null,
      });
      if (refused) return refused;
      const animated = isAnimated(body.image);
      if (full(guild, "emoji", animated))
        return guild.boostLevel
          ? rest.gap("more emojis than a server without boosts has")
          : respond.error(
              400,
              30008,
              `Maximum number of emojis reached (${EMOJI_LIMIT})`,
            );
      const id = add(mock, guild, bot(), "emoji", body.name as string, {
        animated,
        roles: rolesOf(guild, body.roles),
        reason: reasonOf(req),
      });
      // 201 without `user`, as the contract run got from the test guild.
      return respond.json(shown(guild.emojis.get(id)!, false), 201);
    }),
  );

  // Modify Guild Emoji: `name` and `roles`.
  rest.route(
    "PATCH",
    "/guilds/:guildId/emojis/:emojiId",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      const body = (req.body ?? {}) as Record<string, unknown>;
      // The name before the emoji: a bad one for an emoji that isn't there is 50035 (test guild, 2026-12-29).
      const misnamed = "name" in body && formError(emojiName(body.name));
      if (misnamed) return misnamed;
      const emoji = guild.emojis.get(req.params.emojiId!);
      if (!emoji) return unknownEmoji();
      if (!mayChange(mock, guild, state.bot.id, emoji.user.id))
        return respond.missingPermissions();
      const other = Object.keys(body).find(
        (k) => k !== "name" && k !== "roles",
      );
      if (other) return rest.gap(`PATCH emoji ${other}`);
      if ("roles" in body) emoji.roles = rolesOf(guild, body.roles);
      if ("name" in body && body.name !== emoji.name)
        rename(
          mock,
          guild,
          bot(),
          "emoji",
          emoji.id,
          body.name as string,
          reasonOf(req),
        );
      else announce(mock, guild, "emoji");
      // Without `user`, like the upload (contract run 45912869868).
      return respond.json(shown(emoji, false));
    }),
  );

  rest.route(
    "DELETE",
    "/guilds/:guildId/emojis/:emojiId",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      const emoji = guild.emojis.get(req.params.emojiId!);
      if (!emoji) return unknownEmoji();
      if (!mayChange(mock, guild, state.bot.id, emoji.user.id))
        return respond.missingPermissions();
      remove(mock, guild, bot(), "emoji", emoji.id, reasonOf(req));
      return respond.noContent();
    }),
  );

  // Create Guild Sticker: multipart, CREATE_EXPRESSIONS; name 2-30, description up to 100, tags
  // 1-200 characters, and a PNG, APNG, GIF or Lottie JSON `file`. An APNG can't be told from a PNG
  // by its type, so it's stored as PNG (inferred). Lottie needs the VERIFIED or PARTNERED
  // feature, which the World doesn't give, and a file over 500 KiB "will fail with a 400 bad
  // request" with no JSON code: both are a Gap. No file, or a text one, is 50046 (test guild, 2026-12-29).
  const STICKER_FORMATS: Record<string, StickerFormatType> = {
    "image/png": StickerFormatType.PNG,
    "image/gif": StickerFormatType.GIF,
  };
  const stickerError = (body: Record<string, unknown>, creating: boolean) =>
    formError([
      ...(["name", "tags"] as const).flatMap((field) => {
        if (!creating && !(field in body)) return [];
        const [min, max] = field === "name" ? NAME_LENGTH.sticker : [1, 200];
        return requiredText([field], body[field], min, max);
      }),
      ...tooLong(["description"], body.description, 100),
    ]);
  const invalidAsset = () => respond.error(400, 50046, "Invalid Asset");
  rest.route(
    "POST",
    "/guilds/:guildId/stickers",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      if (!can(guild, Permission.CreateGuildExpressions))
        return respond.missingPermissions();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const file = req.files[0];
      const malformed = stickerError(body, true);
      if (malformed) return malformed;
      if (!file) return invalidAsset();
      if (file.contentType === "application/json")
        return rest.gap("a Lottie sticker");
      const formatType = STICKER_FORMATS[file.contentType];
      if (formatType === undefined) return invalidAsset();
      if (file.data.byteLength > 500 * 1024)
        return rest.gap("a sticker over 500 KiB");
      if (full(guild, "sticker", false))
        return guild.boostLevel
          ? rest.gap("more stickers than a server without boosts has")
          : respond.error(
              400,
              30039,
              `Maximum number of stickers reached (${STICKER_LIMIT})`,
            );
      const id = add(mock, guild, bot(), "sticker", body.name as string, {
        description: (body.description as string) || null,
        tags: body.tags as string,
        formatType,
        reason: reasonOf(req),
      });
      // 201 without `user`, as contract runs 45914682250 and 45915019593 got from Discord.
      return respond.json(shown(guild.stickers.get(id)!, false), 201);
    }),
  );

  // Modify Guild Sticker: name, description and tags. Like emojis, the bot's own sticker needs
  // CREATE or MANAGE_EXPRESSIONS, someone else's MANAGE_EXPRESSIONS.
  rest.route(
    "PATCH",
    "/guilds/:guildId/stickers/:stickerId",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      const sticker = guild.stickers.get(req.params.stickerId!);
      if (!sticker) return unknownSticker();
      if (!mayChange(mock, guild, state.bot.id, sticker.user.id))
        return respond.missingPermissions();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const other = Object.keys(body).find(
        (k) => !["name", "description", "tags"].includes(k),
      );
      if (other) return rest.gap(`PATCH sticker ${other}`);
      const malformed = stickerError(body, false);
      if (malformed) return malformed;
      if ("description" in body)
        sticker.description = (body.description as string | null) || null;
      if ("tags" in body) sticker.tags = body.tags as string;
      if ("name" in body && body.name !== sticker.name)
        rename(
          mock,
          guild,
          bot(),
          "sticker",
          sticker.id,
          body.name as string,
          reasonOf(req),
        );
      else announce(mock, guild, "sticker");
      // Without `user`, like the upload (contract run 45915019593).
      return respond.json(shown(sticker, false));
    }),
  );

  rest.route(
    "DELETE",
    "/guilds/:guildId/stickers/:stickerId",
    authed((req) => {
      const guild = guildOf(req.params.guildId!);
      if (!guild) return unknownGuild();
      const sticker = guild.stickers.get(req.params.stickerId!);
      if (!sticker) return unknownSticker();
      if (!mayChange(mock, guild, state.bot.id, sticker.user.id))
        return respond.missingPermissions();
      remove(mock, guild, bot(), "sticker", sticker.id, reasonOf(req));
      return respond.noContent();
    }),
  );

  // Application emojis (docs.discord.food/resources/emoji#list-application-emojis and the routes
  // after it): up to 2,000, names 2-32 characters and unique, never role-locked, `user` always
  // included (the bot, inferred). The 2,000 limit has no documented error, so it's a Gap.
  // Named by the test guild on 2026-12-29.
  const nameTaken = (name: unknown, exceptId?: string) =>
    formError(
      [...state.applicationEmojis.values()]
        .filter((e) => e.name === name && e.id !== exceptId)
        .map(() => ({
          path: ["name"],
          code: "APPLICATION_EMOJI_NAME_ALREADY_TAKEN",
          message: `An emoji named ${name} already exists for this application. Applications can not have duplicate emoji names.`,
        })),
    );
  rest.route(
    "GET",
    "/applications/:appId/emojis",
    authed(() =>
      respond.json({ items: [...state.applicationEmojis.values()] }),
    ),
  );
  rest.route(
    "GET",
    "/applications/:appId/emojis/:emojiId",
    authed((req) => {
      const emoji = state.applicationEmojis.get(req.params.emojiId!);
      return emoji ? respond.json(emoji) : unknownEmoji();
    }),
  );
  rest.route(
    "POST",
    "/applications/:appId/emojis",
    authed((req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const invalid = refusedEmoji(body) ?? nameTaken(body.name);
      if (invalid) return invalid;
      if (state.applicationEmojis.size >= 2000)
        return rest.gap("more than 2,000 application emojis");
      const emoji: APIEmoji = {
        id: snowflake(),
        name: body.name as string,
        roles: [],
        user: state.bot,
        require_colons: true,
        managed: false,
        animated: isAnimated(body.image),
        available: true,
      };
      state.applicationEmojis.set(emoji.id!, emoji);
      // 201 without `user`, as contract runs 45912556990 and 45912869868 got from Discord.
      const { user: _, ...created } = emoji;
      return respond.json(created, 201);
    }),
  );
  rest.route(
    "PATCH",
    "/applications/:appId/emojis/:emojiId",
    authed((req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const misnamed = "name" in body && formError(emojiName(body.name));
      if (misnamed) return misnamed;
      const emoji = state.applicationEmojis.get(req.params.emojiId!);
      if (!emoji) return unknownEmoji();
      const other = Object.keys(body).find((k) => k !== "name");
      if (other) return rest.gap(`PATCH application emoji ${other}`);
      if ("name" in body) {
        const taken = nameTaken(body.name, emoji.id!);
        if (taken) return taken;
        emoji.name = body.name as string;
      }
      // Without `user`, like the upload (contract run 45912869868).
      const { user: _, ...modified } = emoji;
      return respond.json(modified);
    }),
  );
  rest.route(
    "DELETE",
    "/applications/:appId/emojis/:emojiId",
    authed((req) => {
      return state.applicationEmojis.delete(req.params.emojiId!)
        ? respond.noContent()
        : unknownEmoji();
    }),
  );
}
