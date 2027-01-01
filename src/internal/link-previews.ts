import {
  EmbedType,
  MessageFlags,
  type APIEmbed,
  type APIMessage,
} from "discord-api-types/v10";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import { wall } from "./runnable-clock.js";

// The preview Discord shows under a message for a link in its text. What's here is what the test guild
// did on 2027-01-01, unless marked inferred. The first message with a link goes out without the
// preview, and a MESSAGE_UPDATE that isn't an edit (`edited_timestamp` untouched) brings it; later messages
// with that link have it from the start. Edits follow the text: the preview leaves with the link, and
// `embeds: []` alone doesn't take it away. An embed of the message's own takes its place, and
// SUPPRESS_EMBEDS hides it until it's unset. A link in <angle brackets>, in ||spoilers|| or in an
// embed's text has none.
// The kit opens no link, so only the links a test described have one.

export interface LinkPreview {
  embed: APIEmbed;
  /** Whether Discord has read the page, so that the next message shows it at once. */
  read: boolean;
}

/**
 * How long Discord takes to read a page. It took under 6s on the test guild, after the answer to the
 * request; shorter than `waitForIdle`'s quiet spell, so that one still waits for it.
 */
const READING_MS = 50;

/** The links in `content` Discord shows a preview for, each once. That code has none is inferred. */
function linksIn(content: string): Set<string> {
  const text = content
    .replace(/```[\s\S]*?```|`[^`]*`/g, " ")
    .replace(/\|\|[\s\S]*?\|\|/g, " ")
    .replace(/<[^\s>]*>/g, " ");
  const links = (text.match(/https?:\/\/[^\s<>]+/g) ?? []).map((link) => {
    // Punctuation after a link isn't part of it, nor is the bracket of [text](link) (inferred).
    for (;;) {
      const shorter = link.replace(/[.,:;!?"'*_~\]]$/, "");
      const unopened =
        shorter.endsWith(")") &&
        shorter.split(")").length > shorter.split("(").length;
      const next = unopened ? shorter.slice(0, -1) : shorter;
      if (next === link) return link;
      link = next;
    }
  });
  return new Set(links);
}

/**
 * EMBED_LINKS: "Links sent by users with this permission will be auto-embedded" (topics/permissions).
 * That a webhook's and an interaction's links always are is inferred.
 */
function mayPreview({ state }: DiscordMock, message: APIMessage): boolean {
  const channel = state.requireChannel(message.channel_id);
  if (!("guild_id" in channel) || !channel.guild_id || message.webhook_id)
    return true;
  if (message.interaction_metadata) return true;
  const guild = state.requireGuild(channel.guild_id);
  // Whoever has left keeps the previews they had (inferred).
  if (!guild.members.has(message.author.id)) return true;
  return !!(
    computePermissions(state, guild, message.author.id, channel) &
    Permission.EmbedLinks
  );
}

/** Keeps every message's previews up to date, as it's sent and as it's edited. */
export function showLinkPreviews(mock: DiscordMock) {
  const { state, linkPreviews } = mock;
  const show = (message: APIMessage) => {
    if (!linkPreviews.size || state.parts.get(message.id)?.embeds.length)
      return;
    if ((message.flags ?? 0) & MessageFlags.SuppressEmbeds) return;
    const found = [...linksIn(message.content)].flatMap(
      (link) => linkPreviews.get(link) ?? [],
    );
    if (!found.length || !mayPreview(mock, message)) return;
    message.embeds = found
      .filter((preview) => preview.read)
      .map(({ embed }) => structuredClone(embed));
    const unread = found.filter((preview) => !preview.read);
    if (!unread.length) return;
    wall.setTimeout(() => {
      for (const preview of unread) preview.read = true;
      const now = state.messages
        .get(message.channel_id)
        ?.find((m) => m.id === message.id);
      if (!now) return;
      const before = now.embeds.length;
      const { edited_timestamp } = now;
      state.updateMessage(now.channel_id, now.id, { edited_timestamp });
      if (now.embeds.length > before)
        mock.gateway.dispatchMessage("MESSAGE_UPDATE", now);
    }, READING_MS);
  };
  state.on("messageCreate", show);
  state.on("messageUpdate", show);
}

/** What the test says Discord shows for `link`. */
export function addLinkPreview(
  mock: DiscordMock,
  link: string,
  embed: APIEmbed,
) {
  if (!linksIn(link).has(link))
    throw new Error(
      `discordjs-test-kit: linkPreview takes a whole link as the message has it, such as "https://example.com/post/1", not "${link}"`,
    );
  // `link` is what Discord called a page's preview with no more to it, and `rich` is an embed a bot made.
  mock.linkPreviews.set(link, {
    embed: { type: EmbedType.Link, url: link, ...structuredClone(embed) },
    read: false,
  });
}
