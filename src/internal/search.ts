import {
  GatewayIntentBits,
  MessageType,
  type APIChannel,
  type APIMessage,
  type APIThreadChannel,
} from "discord-api-types/v10";
import {
  booleanProblems,
  formError,
  idProblems,
  notInEnum,
  outOfRange,
  type Problem,
  tooLong,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { Permission } from "./payloads.js";
import { respond, type RestHandler } from "./rest.js";
import { snowflake } from "./snowflake.js";

// Search Guild Messages (Discord's resources/message#search-guild-messages). What it finds for a text,
// the lists with several values and the shape of the answer are the test guild's of 2026-12-30.
// Discord fills its index a few seconds after a message is sent, and answers 202 until a server has
// one; here every message is found at once.

/**
 * What a word is searched by: its form without an English ending, so "running" finds "run" and
 * "walruses" finds "walrus". Discord's own rules aren't published: these agree with the 12 words
 * tried on the test guild, and longer endings ("-ation") are kept.
 */
function stem(word: string): string {
  let s = word.replace(/['’]s$/, "").replace(/['’]$/, "");
  if (/[^a-z]/.test(s) || s.length < 3) return s;
  if (/(?:ss|x|z|ch|sh|us)es$/.test(s)) s = s.slice(0, -2);
  else if (/ies$/.test(s)) s = `${s.slice(0, -3)}${s.length > 4 ? "y" : "ie"}`;
  else if (/[^us]s$/.test(s)) s = s.slice(0, -1);
  if (/ly$/.test(s) && s.length > 4) s = s.slice(0, -2);
  const root = /^(.*[aeiouy].*)(?:ing|(?<!e)ed)$/.exec(s)?.[1];
  if (root && root.length > 1)
    s = /([bdfgmnprt])\1$/.test(root) ? root.slice(0, -1) : root;
  return s.length > 3 ? s.replace(/e$/, "").replace(/y$/, "i") : s;
}

/** The words of `text`. One with a dot or an apostrophe inside, such as example.com, is a single word. */
const wordsOf = (text: string) =>
  (
    text
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}_]+(?:[.'’][\p{L}\p{M}\p{N}_]+)*/gu) ?? []
  )
    .map(stem)
    .filter(Boolean);

/**
 * Whether `words` has all of `wanted`, no more than `slop` moves from being one after the other: by
 * default "one four" is found in "one two three four" and "one five" isn't, as "two one" is and
 * "three one" isn't.
 */
function near(words: string[], wanted: string[], slop: number): boolean {
  const places = wanted.map((word, i) =>
    words.flatMap((w, at) => (w === word ? [at - i] : [])),
  );
  if (places.some((p) => !p.length)) return false;
  // Every match's lowest shift is one of the places: take the nearest at or above it for the others.
  return places.flat().some((low) => {
    const highest = Math.max(
      ...places.map((p) => Math.min(...p.filter((shift) => shift >= low))),
    );
    return highest - low <= slop;
  });
}

const LINK = /https?:\/\/([^\s/<>?#]+)[^\s<>]*/gi;
const linksIn = (message: APIMessage) =>
  [...message.content.matchAll(LINK)].map((link) => link[1]!.toLowerCase());

/** Each text of `message` search looks in; the parts of an embed after its description are inferred. */
const textsOf = (message: APIMessage) => [
  message.content,
  ...message.embeds.flatMap((embed) => [
    embed.title,
    embed.description,
    embed.author?.name,
    ...(embed.fields ?? []).flatMap((field) => [field.name, field.value]),
    embed.footer?.text,
  ]),
];

const attached = (message: APIMessage, kind: string) =>
  message.attachments.some((a) => a.content_type?.startsWith(`${kind}/`));

const HAS: Record<string, (message: APIMessage) => boolean> = {
  image: (m) =>
    attached(m, "image") || m.embeds.some((e) => e.image || e.thumbnail),
  sound: (m) => attached(m, "audio"),
  video: (m) => attached(m, "video") || m.embeds.some((e) => e.video),
  file: (m) => m.attachments.length > 0,
  sticker: (m) => (m.sticker_items ?? []).length > 0,
  embed: (m) => m.embeds.length > 0,
  link: (m) => linksIn(m).length > 0,
  poll: (m) => m.poll !== undefined,
  snapshot: (m) => (m.message_snapshots ?? []).length > 0,
};
const AUTHOR: Record<string, (message: APIMessage) => boolean> = {
  user: (m) => !m.author.bot && !m.webhook_id,
  bot: (m) => m.author.bot === true && !m.webhook_id,
  webhook: (m) => m.webhook_id !== undefined,
};

const LISTS = [
  "channel_id",
  "author_id",
  "mentions",
  "mentions_role_id",
  "replied_to_user_id",
  "replied_to_message_id",
];
const FLAGS = ["pinned", "mention_everyone", "include_nsfw"];

/** What Discord refuses in the query; the problems of a list name the place in it. */
function queryProblems(query: URLSearchParams): Problem[] {
  const oneOf = (field: string, allowed: string[]) =>
    query
      .getAll(field)
      .flatMap((value, i) =>
        allowed.includes(value.replace(/^-/, ""))
          ? []
          : [notInEnum([field, i], value)],
      );
  const sorting = (field: string, allowed: string[]) => {
    const value = query.get(field);
    return value === null || allowed.includes(value)
      ? []
      : [notInEnum(field, value)];
  };
  return [
    ...outOfRange(["limit"], query.get("limit"), 1, 25),
    ...outOfRange(["offset"], query.get("offset"), 0, 9975),
    ...outOfRange(["slop"], query.get("slop"), 0, 100),
    ...["max_id", "min_id"].flatMap((field) =>
      query.has(field) ? idProblems([field], query.get(field)) : [],
    ),
    ...tooLong(["content"], query.get("content"), 1024),
    ...LISTS.flatMap((field) =>
      query.getAll(field).flatMap((id, i) => idProblems([field, i], id)),
    ),
    ...oneOf("author_type", Object.keys(AUTHOR)),
    ...oneOf("has", Object.keys(HAS)),
    ...FLAGS.flatMap((field) => booleanProblems([field], query.get(field))),
    ...sorting("sort_by", ["timestamp", "relevance"]),
    ...sorting("sort_order", ["asc", "desc"]),
  ];
}

/** Any of the values asked for, and none of those with a `-` in front. */
function fits(
  message: APIMessage,
  values: string[],
  tests: Record<string, (message: APIMessage) => boolean>,
) {
  const holds = (value: string) => tests[value.replace(/^-/, "")]!(message);
  const wanted = values.filter((value) => !value.startsWith("-"));
  return (
    (!wanted.length || wanted.some(holds)) &&
    !values.some((value) => value.startsWith("-") && holds(value))
  );
}

function matching(query: URLSearchParams) {
  const wanted = wordsOf(query.get("content") ?? "");
  const nothingToFind = !wanted.length && (query.get("content") ?? "").trim();
  const slop = Number(query.get("slop") ?? 2);
  const min = query.get("min_id");
  const max = query.get("max_id");
  const flag = (field: string) => query.get(field)?.toLowerCase();
  const among = (field: string, ids: (string | undefined)[]) => {
    const asked = query.getAll(field);
    return !asked.length || asked.some((id) => ids.includes(id));
  };
  const text = (field: string, values: string[]) => {
    const asked = query.getAll(field).map((value) => value.toLowerCase());
    return !asked.length || asked.some((value) => values.includes(value));
  };
  return (m: APIMessage) =>
    !nothingToFind &&
    (!wanted.length ||
      textsOf(m).some((t) => t && near(wordsOf(t), wanted, slop))) &&
    (min === null || BigInt(m.id) > BigInt(min)) &&
    (max === null || BigInt(m.id) < BigInt(max)) &&
    among("author_id", [m.author.id]) &&
    among(
      "mentions",
      m.mentions.map((user) => user.id),
    ) &&
    among("mentions_role_id", m.mention_roles) &&
    among("replied_to_user_id", [m.referenced_message?.author.id]) &&
    among("replied_to_message_id", [
      m.type === MessageType.Reply
        ? m.message_reference?.message_id
        : undefined,
    ]) &&
    (!query.has("pinned") || String(m.pinned) === flag("pinned")) &&
    (!query.has("mention_everyone") ||
      String(m.mention_everyone) === flag("mention_everyone")) &&
    fits(m, query.getAll("author_type"), AUTHOR) &&
    fits(m, query.getAll("has"), HAS) &&
    text("link_hostname", linksIn(m)) &&
    text(
      "attachment_filename",
      m.attachments.map((a) => a.filename.toLowerCase()),
    ) &&
    text(
      "attachment_extension",
      m.attachments.map((a) => a.filename.toLowerCase().split(".").at(-1)!),
    );
}

export function registerSearchRoute(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  const readable = (channel: APIChannel) =>
    !mock.checkBotPerms(channel, Permission.ReadMessageHistory);
  rest.route(
    "GET",
    "/guilds/:guildId/messages/search",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const { query } = req;
      const malformed = formError(queryProblems(query));
      if (malformed) return malformed;
      // "Restricted according to whether the MESSAGE_CONTENT Privileged Intent is enabled": 50001 to the
      // test guild's bot without it, after its bad fields.
      if (!(mock.privilegedIntents & GatewayIntentBits.MessageContent))
        return respond.missingAccess();
      for (const field of ["embed_type", "embed_provider"])
        if (query.has(field)) return rest.gap(`a message search by ${field}`);
      const asked = query.getAll("channel_id");
      const known = asked.map((id) => state.channels.get(id));
      // 50001 for an id nothing has; for a channel the bot can't read it's inferred.
      if (known.some((c) => !c || !guildHas(c, guild.id) || !readable(c)))
        return respond.missingAccess();
      const within = [...state.channels.values()].filter(
        (channel) =>
          guildHas(channel, guild.id) &&
          readable(channel) &&
          (query.get("include_nsfw")?.toLowerCase() === "true" ||
            !("nsfw" in channel && channel.nsfw)) &&
          // A channel's threads are searched with it.
          (!asked.length ||
            asked.includes(channel.id) ||
            ("parent_id" in channel &&
              "thread_metadata" in channel &&
              asked.includes(channel.parent_id!))),
      );
      const found = within
        .flatMap((channel) => mock.historyIn(channel))
        .filter(matching(query))
        .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1));
      if (query.get("sort_by") === "relevance" && found.length > 1)
        return rest.gap("a message search sorted by relevance");
      if (query.get("sort_order") === "asc") found.reverse();
      const offset = Number(query.get("offset") ?? 0);
      const page = found.slice(
        offset,
        offset + Number(query.get("limit") ?? 25),
      );
      const threads = within.filter(
        (channel): channel is APIThreadChannel =>
          "thread_metadata" in channel &&
          page.some((m) => m.channel_id === channel.id),
      );
      const members = threads.flatMap(
        (thread) => state.threadMember(thread.id, state.bot.id) ?? [],
      );
      return respond.json({
        analytics_id: BigInt(snowflake()).toString(16).padStart(32, "0"),
        messages: page.map((m) => {
          // "A list of messages without the reactions key".
          const { reactions: _, ...message } = mock.readable(m);
          return [{ ...message, hit: true }];
        }),
        doing_deep_historical_index: false,
        total_results: found.length,
        ...(threads.length ? { threads } : {}),
        ...(members.length ? { members } : {}),
      });
    }),
  );
}

const guildHas = (channel: APIChannel, guildId: string) =>
  "guild_id" in channel && channel.guild_id === guildId;
