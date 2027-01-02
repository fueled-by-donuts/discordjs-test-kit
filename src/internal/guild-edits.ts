import { ChannelType, GuildFeature, Locale } from "discord-api-types/v10";
import { pictureFrom } from "./images.js";
import {
  badLength,
  formError,
  notInEnum,
  REQUIRED,
  tooLong,
  type Problem,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { featuresOf } from "./payloads.js";
import { respond, type RestResponse } from "./rest.js";
import type { GuildChanges, GuildRecord } from "./state.js";

// What a bot changes with Modify Guild (resources/guild#modify-guild), as the test guild answered
// each field on 2026-12-29. Null puts a setting back; a channel the guild doesn't have clears it.

/** The numbers each setting takes. */
const LEVELS = {
  verification_level: [0, 1, 2, 3, 4],
  default_message_notifications: [0, 1],
  explicit_content_filter: [0, 1, 2],
  afk_timeout: [60, 300, 900, 1800, 3600],
} as const;
/** The channels a setting names, and their type. */
const CHANNELS = {
  afk_channel_id: ChannelType.GuildVoice,
  system_channel_id: ChannelType.GuildText,
  rules_channel_id: ChannelType.GuildText,
  safety_alerts_channel_id: ChannelType.GuildText,
  public_updates_channel_id: ChannelType.GuildText,
} as const;
/** The system channel flags Discord has: it keeps those bits of what's sent. */
const SYSTEM_FLAGS = 5759;

export function guildEdit(
  mock: DiscordMock,
  guild: GuildRecord,
  body: Record<string, unknown>,
  isAdmin: boolean,
):
  | { answer: RestResponse; changes?: undefined }
  | { answer?: undefined; changes: GuildChanges } {
  const { rest, state } = mock;
  const problems: Problem[] = [];
  const changes: GuildChanges = {};

  if ("name" in body) {
    const name = String(body.name ?? "").trim();
    problems.push(
      ...(body.name === null
        ? [{ path: ["name"], ...REQUIRED }]
        : badLength(["name"], name, 2, 100)),
    );
    changes.name = name;
  }
  for (const [field, levels] of Object.entries(LEVELS)) {
    if (!(field in body)) continue;
    const key = field as keyof typeof LEVELS;
    const level = Number(body[field] ?? (key === "afk_timeout" ? 300 : 0));
    if (!(levels as readonly number[]).includes(level))
      problems.push(notInEnum(field, body[field]));
    changes[key] = level;
  }
  for (const [field, type] of Object.entries(CHANNELS)) {
    if (!(field in body)) continue;
    const id = String(body[field] ?? "");
    const channel = guild.channelIds.includes(id)
      ? state.requireChannel(id)
      : undefined;
    if (channel && channel.type !== type)
      problems.push({
        path: [field],
        code: "INVALID_CHANNEL",
        message: "Channel is invalid.",
      });
    changes[field as keyof typeof CHANNELS] = channel ? id : null;
  }
  if ("system_channel_flags" in body)
    changes.system_channel_flags =
      Number(body.system_channel_flags ?? 0) & SYSTEM_FLAGS;
  if ("preferred_locale" in body) {
    const locale = body.preferred_locale ?? Locale.EnglishUS;
    if (!Object.values<unknown>(Locale).includes(locale))
      problems.push(notInEnum("preferred_locale", locale));
    changes.preferred_locale = String(locale);
  }
  if ("description" in body) {
    problems.push(...tooLong(["description"], body.description, 300));
    changes.description = (body.description as string | null) || null;
  }
  if ("premium_progress_bar_enabled" in body)
    changes.premium_progress_bar_enabled = !!body.premium_progress_bar_enabled;
  if ("icon" in body) {
    const { hash, broken } = pictureFrom(body.icon);
    if (broken)
      return { answer: rest.gap("a server icon without a picture in it") };
    if (hash !== undefined) changes.icon = hash;
  }

  // A server without the boosts for one takes it and drops it, like any field Discord doesn't have.
  for (const [field, feature] of [
    ["banner", GuildFeature.Banner],
    ["splash", GuildFeature.InviteSplash],
  ] as const) {
    if (!(field in body) || !featuresOf(guild).includes(feature)) continue;
    const { hash, broken } = pictureFrom(body[field]);
    if (broken)
      return { answer: rest.gap(`a server ${field} without a picture in it`) };
    if (hash !== undefined) changes[field] = hash;
  }
  const { features } = body;
  if (features === null)
    return {
      answer: respond.error(500, 0, "500: Internal Server Error"),
    };
  if (features !== undefined && !Array.isArray(features))
    problems.push({
      path: ["features"],
      code: "SET_TYPE_CONVERT",
      message: "Only iterables may be used in a SetType",
    });

  const answer = formError(problems);
  if (answer) return { answer };
  // Refused to a bot with Manage Server; that Administrator is what it lacked is inferred.
  if ("public_updates_channel_id" in body && !isAdmin)
    return { answer: respond.missingPermissions() };
  if (Array.isArray(features)) {
    const refused = featureChanges(
      guild,
      features.map(String),
      changes,
      isAdmin,
    );
    if (refused)
      return {
        answer: typeof refused === "string" ? rest.gap(refused) : refused,
      };
  }
  if (body.owner_id && body.owner_id !== guild.ownerId)
    return { answer: rest.gap("giving the server to another owner") };
  return { changes };
}

/**
 * The features turned on or off, put in `changes`; what's returned refuses them, or names what isn't
 * modelled. resources/guild#guild-object-mutable-guild-features: COMMUNITY and DISCOVERABLE take
 * Administrator, INVITES_DISABLED Manage Guild. The test guild, which isn't a Community server, answered
 * 50001 to INVITES_DISABLED and DISCOVERABLE, and left out a feature a bot can't set or that doesn't
 * exist (2027-01-02); that Community is what INVITES_DISABLED takes is inferred, not checked. So is
 * that turning Community on takes both channels, as Discord's app asks for.
 */
function featureChanges(
  guild: GuildRecord,
  wanted: string[],
  changes: GuildChanges,
  isAdmin: boolean,
): RestResponse | string | undefined {
  const { invitesPaused, community } = guild;
  const on = (feature: GuildFeature) => wanted.includes(feature);
  if (on(GuildFeature.Community) !== community) {
    if (!isAdmin) return respond.missingAccess();
    if (community) return "turning Community off";
    const has = (key: "rules_channel_id" | "public_updates_channel_id") =>
      changes[key] === undefined ? guild.settings[key] : changes[key];
    if (!has("rules_channel_id") || !has("public_updates_channel_id"))
      return "turning Community on without a rules and a community updates channel";
    changes.community = true;
  }
  if (on(GuildFeature.Discoverable))
    return isAdmin && (changes.community ?? community)
      ? "listing a server in Server Discovery"
      : respond.missingAccess();
  if (on(GuildFeature.InvitesDisabled) !== invitesPaused) {
    if (!(changes.community ?? community)) return respond.missingAccess();
    changes.invitesPaused = !invitesPaused;
  }
  return undefined;
}
