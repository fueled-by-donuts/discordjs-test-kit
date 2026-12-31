import { componentMeaning, componentShape } from "./component-rules.js";
import { isUnicodeEmoji } from "./emojis.js";
import {
  badLength,
  lengthOf,
  listOf,
  notOneOf,
  outOfRange,
  type Problem,
  REQUIRED,
  tooLong,
} from "./limits.js";
import { urlProblem, WEB } from "./urls.js";

// What Discord refuses in a message's body: resources/message (Create Message params; "Embed Limits":
// inclusive, whitespace trimmed, 6000 combined) and resources/poll, answered field by field by the
// test guild on 2026-12-29. Its components are in component-rules.ts.

interface MessageBody {
  flags?: unknown;
  content?: string | null;
  embeds?: Embed[] | null;
  components?: unknown;
  poll?: {
    question?: { text?: unknown };
    answers?: Answer[];
    duration?: unknown;
    layout_type?: unknown;
  } | null;
}
interface Embed {
  title?: string;
  description?: string;
  color?: unknown;
  timestamp?: unknown;
  fields?: { name?: string; value?: string }[];
  footer?: { text?: string; icon_url?: string };
  author?: { name?: string; url?: string; icon_url?: string };
  url?: string;
  image?: { url?: string };
  thumbnail?: { url?: string };
}
interface Answer {
  poll_media?: {
    text?: unknown;
    emoji?: { id?: string | null; name?: string | null };
  };
}

/** Each null in a list somewhere in `value`, as discord.js sends an `undefined` one. */
const nullsIn = (
  value: unknown,
  problem: Omit<Problem, "path">,
  path: Problem["path"] = [],
): Problem[] =>
  Object.entries((typeof value === "object" && value) || {}).flatMap(
    ([key, item]) =>
      item === null && Array.isArray(value)
        ? [{ path: [...path, key], ...problem }]
        : nullsIn(item, problem, [...path, key]),
  );

/**
 * The nulls in a message body's lists. Discord's names for them are what the test guild answered on
 * 2026-12-26; for one in a poll, or further inside an embed, they're inferred.
 */
export const nullProblems = (
  body: Partial<
    Record<
      "embeds" | "attachments" | "poll" | "components" | "sticker_ids",
      unknown
    >
  >,
): Problem[] => {
  const { embeds, attachments, poll, components, sticker_ids } = body;
  return [
    ...nullsIn(
      { embeds, attachments, poll },
      {
        code: "LIST_ITEM_VALUE_REQUIRED",
        message: "List item values of ModelType are required",
      },
    ),
    ...nullsIn({ components, sticker_ids }, REQUIRED),
  ];
};

/** A `content`, `embeds` or `components` of another type than Discord reads there. */
export function typeProblems(
  body: Partial<Record<"content" | "embeds" | "components", unknown>>,
): Problem[] {
  const problems: Problem[] = [];
  const { content } = body;
  if (
    (typeof content === "object" && content) ||
    (typeof content === "number" && !Number.isInteger(content))
  )
    problems.push({
      path: ["content"],
      code: "STRING_TYPE_CONVERT",
      message: `Could not interpret "${JSON.stringify(content).replaceAll('":', '": ').replaceAll('"', "'")}" as string.`,
    });
  listOf(["embeds"], body.embeds, problems);
  listOf(["components"], body.components, problems);
  return problems;
}

/** An embed's text, color, date and links, field by field as the test guild answered on 2026-12-29. */
function embedProblems(embed: Embed, at: Problem["path"]): Problem[] {
  const { author, footer, fields: list, timestamp } = embed;
  const problems: Problem[] = [];
  const text = (key: string, value: unknown, max: number) =>
    problems.push(...tooLong([...at, ...key.split(".")], value, max));
  const link = (key: string, url: unknown, picture = false) => {
    if (url && !(picture && String(url).startsWith("attachment://")))
      problems.push(
        ...urlProblem([...at, ...key.split(".")], url, picture ? [] : WEB),
      );
  };
  text("title", embed.title, 256);
  text("description", embed.description, 4096);
  text("footer.text", footer?.text, 2048);
  text("author.name", author?.name, 256);
  link("url", embed.url);
  link("author.url", author?.url);
  link("author.icon_url", author?.icon_url, true);
  link("footer.icon_url", footer?.icon_url, true);
  link("image.url", embed.image?.url, true);
  link("thumbnail.url", embed.thumbnail?.url, true);
  problems.push(...outOfRange([...at, "color"], embed.color, 0, 0xffffff));
  if (timestamp != null && !isIsoDate(timestamp))
    problems.push({
      path: [...at, "timestamp"],
      code: "DATE_TIME_TYPE_PARSE",
      message: `Could not parse ${timestamp}. Should be ISO8601.`,
    });
  const fields = listOf([...at, "fields"], list, problems, { max: 25 });
  fields.forEach((field, i) => {
    for (const [key, max] of [
      ["name", 256],
      ["value", 1024],
    ] as const)
      problems.push(
        ...(field[key] == null
          ? [{ path: [...at, "fields", i, key], ...REQUIRED }]
          : tooLong([...at, "fields", i, key], field[key], max)),
      );
  });
  return problems;
}

const isIsoDate = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}/.test(value) &&
  !Number.isNaN(Date.parse(value));

/** resources/poll, with the test guild's answers of 2026-12-29. */
function pollProblems(poll: NonNullable<MessageBody["poll"]>): Problem[] {
  const problems: Problem[] = [];
  const at = ["poll", "answers"];
  const question = poll.question?.text;
  problems.push(
    ...(question == null
      ? [
          {
            path: ["poll", "question", ...(poll.question ? ["text"] : [])],
            ...REQUIRED,
          },
        ]
      : badLength(["poll", "question", "text"], question, 1, 300)),
  );
  if (poll.answers == null) problems.push({ path: at, ...REQUIRED });
  const answers = listOf(at, poll.answers, problems, {
    min: 1,
    max: 10,
  }) as Answer[];
  answers.forEach(({ poll_media: media }, i) => {
    if (media?.text != null)
      problems.push(
        ...badLength([...at, i, "poll_media", "text"], media.text, 1, 300),
      );
  });
  problems.push(
    ...outOfRange(["poll", "duration"], poll.duration, 1, 32 * 24, "int32"),
    ...(poll.layout_type == null || Number(poll.layout_type) === 1
      ? []
      : [
          notOneOf(["poll", "layout_type"], [1]),
          ...outOfRange(
            ["poll", "layout_type"],
            poll.layout_type,
            1,
            1,
            "int32",
          ),
        ]),
  );
  if (problems.length) return problems;
  if (answers.some(({ poll_media: media }) => media?.text == null))
    return [
      {
        path: ["poll"],
        code: "POLL_TYPE_REQUIRES_ANSWER_TEXT",
        message: "This poll type requires text for each answer",
      },
    ];
  const tooLongAnswers = answers.flatMap(({ poll_media: media }, i) =>
    lengthOf(media!.text) > 55
      ? [
          {
            path: ["proto_data", ...at, i],
            code: "POLL_ANSWER_TEXT_INVALID_LENGTH",
            message: "Poll answer text cannot exceed 55 characters",
          },
        ]
      : [],
  );
  if (tooLongAnswers.length) return tooLongAnswers;
  return answers.flatMap(({ poll_media: media }, i) =>
    media?.emoji?.name && !media.emoji.id && !isUnicodeEmoji(media.emoji.name)
      ? [
          {
            path: [...at, i, "poll_media", "emoji"],
            code: "INVALID_EMOJI_UNICODE",
            message: "Invalid emoji unicode",
          },
        ]
      : [],
  );
}

const lengthsOf = (...texts: unknown[]) =>
  texts.reduce<number>((n, text) => n + lengthOf(text), 0);
/** The text an embed shows besides its fields. */
const ownText = ({ title, description, footer, author }: Embed) =>
  lengthsOf(title, description, footer?.text, author?.name);
const fieldsOf = ({ fields }: Embed) => (Array.isArray(fields) ? fields : []);

/** Embeds over 6000 characters in all. The test guild then named nothing else in them (2026-12-29). */
const tooMuchText = (embeds: Embed[]): Problem[] =>
  embeds.reduce(
    (n, embed) =>
      n +
      ownText(embed) +
      lengthsOf(...fieldsOf(embed).flatMap((f) => [f?.name, f?.value])),
    0,
  ) > 6000
    ? [
        {
          path: ["embeds"],
          code: "MAX_EMBED_SIZE_EXCEEDED",
          message: "Embed size exceeds maximum size of 6000",
        },
      ]
    : [];

/**
 * What Discord refuses in a message body; `v2` when the message has, or gets, IS_COMPONENTS_V2.
 * It names what's wrong with each field first, and only then what's wrong with the whole.
 */
export function messageProblems(body: MessageBody, v2: boolean): Problem[] {
  const problems: Problem[] = [];
  const embeds: Embed[] = listOf(["embeds"], body.embeds, problems, {
    max: 10,
  });
  const oversized = tooMuchText(embeds);
  problems.push(
    ...(oversized.length
      ? oversized
      : embeds.flatMap((embed, i) => embedProblems(embed, ["embeds", i]))),
    ...(body.poll ? pollProblems(body.poll) : []),
    ...componentShape(body.components, v2),
    // Which flags a bot can set is checked elsewhere: here, only that it's a number.
    ...outOfRange(["flags"], body.flags, -Infinity, Infinity, "long"),
  );
  if (problems.length) return problems;
  problems.push(...componentMeaning(body.components, v2));
  embeds.forEach((embed, i) => {
    // A color, a timestamp or a url alone shows nothing. A picture does, even one that names no file
    // (test guild, 2026-12-26).
    if (
      !ownText(embed) &&
      !fieldsOf(embed).length &&
      !embed.image?.url &&
      !embed.thumbnail?.url
    )
      problems.push({ path: ["embeds", i, "description"], ...REQUIRED });
  });
  return problems;
}
