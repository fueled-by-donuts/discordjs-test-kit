import {
  ChannelFlags,
  ChannelType,
  type APIChannel,
  type APIGuildForumTag,
} from "discord-api-types/v10";
import { emojiNamed } from "./emojis.js";
import { formError, notInEnum, type Problem, lengthOf } from "./limits.js";
import { respond, type RestResponse } from "./rest.js";
import { snowflake } from "./snowflake.js";
import type { DiscordState } from "./state.js";

// A forum's own settings, on Create Guild Channel and Modify Channel. Sources: Discord's docs,
// resources/channel (forum-tag-object, default-reaction-object, modify-channel). The limits, codes and
// what comes back are what the test guild answered on 2026-12-27.

export const FORUM_FIELDS = [
  "available_tags",
  "default_reaction_emoji",
  "default_sort_order",
  "default_forum_layout",
  "default_thread_rate_limit_per_user",
  "default_auto_archive_duration",
  "flags",
];

interface EmojiInput {
  emoji_id?: string | null;
  emoji_name?: string | null;
}
type TagInput = Partial<APIGuildForumTag> & EmojiInput;

/** What's wrong with the emoji of a tag or of the default reaction, on `guildId`'s forum. */
function emojiProblem(
  state: DiscordState,
  guildId: string,
  { emoji_id: id, emoji_name: name }: EmojiInput,
  path: Problem["path"],
): Problem | undefined {
  if (id && name)
    return {
      path,
      code: "CANNOT_SET_EMOJI_ID_AND_NAME",
      message: "Only one of emoji_id and emoji_name can be set at once",
    };
  if (id && !state.requireGuild(guildId).emojis.has(id))
    return { path, code: "UNKNOWN_EMOJI", message: "Unknown emoji" };
  if (name && emojiNamed(state, name)?.id !== null)
    return {
      path,
      code: "INVALID_EMOJI",
      message: "Invalid emoji id or name",
    };
  return undefined;
}

/**
 * What `body` sets on a forum in `guildId`, or the refusal. `forum` is the one it edits: a tag sent
 * with an id it has keeps it, any other gets a new one.
 */
export function forumFields(
  state: DiscordState,
  guildId: string,
  body: Record<string, unknown>,
  forum?: APIChannel,
): { refused: RestResponse } | { fields: Record<string, unknown> } {
  const problems: (Problem | undefined)[] = [];
  const tags = body.available_tags as TagInput[] | null | undefined;
  if (tags != null && !Array.isArray(tags))
    return {
      refused: formError([
        {
          path: ["available_tags"],
          code: "LIST_TYPE_CONVERT",
          message: "Only iterables may be used in a ListType",
        },
      ]),
    };
  if (tags && tags.length > 20)
    problems.push({
      path: ["available_tags"],
      message: "Must be 20 or fewer in length.",
    });
  for (const [i, tag] of (tags ?? []).entries()) {
    const path = ["available_tags", i];
    if (typeof tag?.name !== "string")
      problems.push({
        path: [...path, "name"],
        code: "BASE_TYPE_REQUIRED",
        message: "This field is required",
      });
    else if (lengthOf(tag.name) > 50)
      problems.push({
        path: [...path, "name"],
        message: "Must be 50 or fewer in length.",
      });
    problems.push(emojiProblem(state, guildId, tag ?? {}, [...path, "emoji"]));
  }
  const reaction = body.default_reaction_emoji as EmojiInput | null | undefined;
  if (reaction)
    problems.push(
      emojiProblem(state, guildId, reaction, [
        "default_reaction_emoji",
        "emoji",
      ]),
    );
  for (const [field, values] of [
    ["default_sort_order", [0, 1]],
    ["default_forum_layout", [0, 1, 2]],
  ] as const)
    if (body[field] != null && !values.includes(body[field] as never))
      problems.push(notInEnum(field, body[field]));
  const slowmode = body.default_thread_rate_limit_per_user;
  const refused = formError(
    problems.filter((problem) => problem !== undefined),
  );
  if (refused) return { refused };
  if (tags && new Set(tags.map(({ name }) => name)).size < tags.length)
    return {
      refused: respond.error(400, 40061, "Tag names must be unique"),
    };

  const before =
    forum?.type === ChannelType.GuildForum ? forum.available_tags : [];
  const fields: Record<string, unknown> = {};
  if (tags)
    fields.available_tags = tags.map((tag) => ({
      id: before.some(({ id }) => id === tag.id) ? tag.id : snowflake(),
      name: tag.name,
      moderated: tag.moderated ?? false,
      emoji_id: tag.emoji_id ?? null,
      emoji_name: tag.emoji_name ?? null,
    }));
  if (reaction !== undefined)
    fields.default_reaction_emoji = reaction && {
      emoji_id: reaction.emoji_id ?? null,
      emoji_name: reaction.emoji_name ?? null,
    };
  if (body.default_sort_order !== undefined)
    fields.default_sort_order = body.default_sort_order;
  if (body.default_forum_layout != null)
    fields.default_forum_layout = body.default_forum_layout;
  if (slowmode != null) fields.default_thread_rate_limit_per_user = slowmode;
  if (body.default_auto_archive_duration != null)
    fields.default_auto_archive_duration = body.default_auto_archive_duration;
  // A new forum's flags are left out, and an edit takes REQUIRE_TAG alone: 2 came back as 0.
  if (forum && body.flags != null)
    fields.flags = Number(body.flags) & ChannelFlags.RequireTag;
  return { fields };
}
