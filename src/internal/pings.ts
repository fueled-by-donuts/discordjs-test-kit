import {
  AllowedMentionsTypes,
  ComponentType,
  type APIAllowedMentions,
  type APIChannel,
  type APIMessage,
  type APIUser,
} from "discord-api-types/v10";
import { childrenOf } from "./component-tree.js";
import { computePermissions, Permission } from "./payloads.js";
import type { DiscordState } from "./state.js";

// Who a message pings: `mention_everyone`, `mentions` and `mention_roles`. The rules are Discord's docs'
// (resources/message#allowed-mentions-object, topics/permissions MENTION_EVERYONE) and what the test
// guild answered on 2026-12-26, unless marked inferred.

export type Pings = Pick<
  APIMessage,
  "mention_everyone" | "mentions" | "mention_roles"
>;

const EVERYTHING = Object.values(AllowedMentionsTypes);

/**
 * Text in code pings nobody: a run of backticks up to the next run of the same length, on one line
 * or many. A backtick that's escaped, or never closed, opens nothing. The lookbehind tries a run once,
 * from its first backtick: trying each of 2,000 takes seconds.
 */
const withoutCode = (text: string) =>
  text.replaceAll(
    /\\[^]|(?<!(?<!\\)`)(`+)(?:[^]*?[^`])\1(?!`)/g,
    (match: string, ticks: string | undefined) => (ticks ? " " : match),
  );

const idsIn = (text: string, mention: RegExp) =>
  [...text.matchAll(mention)].map(([, id]) => id!);

/**
 * Who `texts` ping. Without `allowed_mentions`, or with null, everything in `byDefault` does and a
 * reply pings the author it answers; with one, only what it lists. @everyone, @here and a role that
 * isn't mentionable take Mention Everyone. A user outside the server, and an id nobody has, are left
 * out. Escaping stops @everyone and @here, not a user or a role.
 */
export function pingsOf(
  state: DiscordState,
  message: {
    channel: APIChannel;
    /** Whose Mention Everyone counts: the author, or the member who made the webhook. */
    authorId: string;
    texts: string[];
    allowed?: APIAllowedMentions | null | undefined;
    byDefault?: AllowedMentionsTypes[];
    /** The author of the message this one replies to. */
    repliedTo?: APIUser | undefined;
  },
): Pings {
  const { channel, authorId, repliedTo } = message;
  const text = message.texts.map(withoutCode).join("\n");
  const allowed = message.allowed ?? {
    parse: message.byDefault ?? EVERYTHING,
    replied_user: true,
  };
  const parses = (type: AllowedMentionsTypes) =>
    allowed.parse?.includes(type) ?? false;
  // A DM has no roles and nobody else to ping, so only users are looked up there (inferred).
  const guild =
    "guild_id" in channel && channel.guild_id
      ? state.requireGuild(channel.guild_id)
      : undefined;
  const anyone =
    !!guild &&
    (computePermissions(state, guild, authorId, channel) &
      Permission.MentionEveryone) !==
      0n;
  const users = idsIn(text, /<@!?(\d+)>/g)
    .filter(
      (id) =>
        (parses(AllowedMentionsTypes.User) || allowed.users?.includes(id)) &&
        (!guild || guild.members.has(id)),
    )
    .flatMap((id) => state.users.get(id) ?? []);
  const roles = idsIn(text, /<@&(\d+)>/g).filter((id) => {
    const role = guild?.roles.get(id);
    return (
      role &&
      (anyone || role.mentionable) &&
      (parses(AllowedMentionsTypes.Role) || allowed.roles?.includes(id))
    );
  });
  return {
    mention_everyone:
      anyone &&
      parses(AllowedMentionsTypes.Everyone) &&
      /(?<!\\)@(?:everyone|here)/.test(text),
    mentions: [
      ...new Set([
        ...(repliedTo && allowed.replied_user ? [repliedTo] : []),
        ...users,
      ]),
    ],
    mention_roles: [...new Set(roles)],
  };
}

type Component = { type: number; content?: string };

/** The text of each Components V2 Text Display, nested ones included: it pings as content does. */
export function textDisplaysIn(components: unknown[]): string[] {
  return (components as Component[]).flatMap((c) => [
    ...(c.type === ComponentType.TextDisplay ? [c.content ?? ""] : []),
    ...textDisplaysIn(childrenOf(c).map(({ child }) => child)),
  ]);
}
