import { ChannelType } from "discord-api-types/v10";

/**
 * The types whose names Discord rewrites. The test guild did for a text channel and a forum, and kept
 * a voice channel's, a category's and a thread's as given (2026-12-31); an announcement and a media
 * channel are inferred, not checked.
 */
const REWRITTEN: ReadonlySet<ChannelType> = new Set([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
  ChannelType.GuildMedia,
]);

/**
 * The name Discord gives a channel of `type` asked to be called `name`: "🎉 Alice's Room!" becomes
 * "🎉-alices-room" as a text channel. It lowers the case, drops ASCII punctuation, control characters,
 * zero-width spaces and soft hyphens, and joins the words with one dash. A name with nothing left is
 * "-". Other punctuation stays, such as “ ”, — and 【】 (test guild, 2026-12-31).
 */
export function channelName(name: unknown, type: ChannelType): string {
  // Discord trims every name: the contract run's "  contract-spaced  " came back without spaces.
  const given = String(name).trim();
  if (!given || !REWRITTEN.has(type)) return given;
  return (
    given
      .toLowerCase()
      .replace(/[!-,./:-@[-^`{-~\p{Cc}\u200b\u00ad]/gu, "")
      .replace(/[\p{Z}-]+/gu, "-")
      .replace(/^-|-$/g, "") || "-"
  );
}
