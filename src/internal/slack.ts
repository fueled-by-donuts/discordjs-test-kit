import { formError, REQUIRED, tooLong, type Problem } from "./limits.js";
import type { RestResponse } from "./rest.js";

// What Execute Slack-Compatible Webhook makes of a Slack message. Discord's resources/webhook only names
// what it doesn't support, so every rule here is what the test guild did (2026-12-31).

interface Attachment {
  color?: string;
  pretext?: string;
  text?: string;
  title?: string;
  title_link?: string;
  author_name?: string;
  author_link?: string;
  author_icon?: string;
  image_url?: string;
  thumb_url?: string;
  footer?: string;
  footer_icon?: string;
  ts?: number | string;
  fields?: { title?: string; value?: string; short?: boolean }[];
}

interface SlackMessage {
  text?: string;
  username?: string;
  icon_url?: string;
  attachments?: Attachment[];
}

const COLORS: Record<string, string> = {
  good: "#36a64f",
  warning: "#daa038",
  danger: "#d00000",
};
const NO_COLOR = 0x7289da;

/** Links and pings are translated; bold, `&lt;`, `<#id|name>` and `<mailto:…>` stay as Slack writes them. */
const translate = (text: string) =>
  text
    .replace(
      /<(https?:\/\/[^|>]+)(?:\|([^>]*))?>/g,
      (_, url: string, label?: string) => `[${label ?? url}](${url})`,
    )
    .replaceAll("<!here>", "@here")
    .replace(/<!(?:channel|everyone)>/g, "@everyone");

function colorOf(color: string | undefined): number | undefined {
  if (!color) return NO_COLOR;
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(COLORS[color] ?? color)?.[1];
  if (!hex) return undefined;
  return parseInt(hex.length === 3 ? hex.replace(/./g, "$&$&") : hex, 16);
}

/** The webhook message `sent` becomes, or Discord's refusal of it. */
export function fromSlack(sent: unknown): {
  refused?: RestResponse | undefined;
  body?: Record<string, unknown>;
} {
  const message = (sent ?? {}) as SlackMessage;
  const attachments = message.attachments ?? [];
  const problems: Problem[] = [
    ...tooLong(["text"], message.text ?? "", 2000),
    ...((message.username?.length ?? 0) > 80
      ? [
          {
            path: ["webhook", "username"],
            code: "BASE_TYPE_BAD_LENGTH",
            message: "Must be between 1 and 80 in length.",
          },
        ]
      : []),
    ...attachments.flatMap(({ color }, i) =>
      colorOf(color) === undefined
        ? [
            {
              path: ["attachments", i, "color"],
              code: "HEX_COLOR_TYPE_INVALID_COLOR",
              message: "Not a well formed color.",
            },
          ]
        : [],
    ),
  ];
  const embeds = attachments.map((one) => ({
    title: one.title,
    url: one.title_link,
    description:
      [one.pretext, one.text]
        .filter((text) => text)
        .map((text) => translate(text!))
        .join("\n") || undefined,
    color: colorOf(one.color),
    timestamp: one.ts
      ? new Date(Number(one.ts) * 1000).toISOString()
      : undefined,
    author: one.author_name
      ? {
          name: one.author_name,
          url: one.author_link,
          icon_url: one.author_icon,
        }
      : undefined,
    footer: one.footer
      ? { text: one.footer, icon_url: one.footer_icon }
      : undefined,
    image: one.image_url ? { url: one.image_url } : undefined,
    thumbnail: one.thumb_url ? { url: one.thumb_url } : undefined,
    fields: one.fields?.map(({ title, value, short }) => ({
      name: title,
      value,
      inline: !!short,
    })),
  }));
  // The refusal names no attachment. It came for one with only a `fallback`; a title, fields or a picture
  // was enough. That an author or a footer alone isn't is inferred.
  if (
    embeds.some(
      (e) =>
        !e.description &&
        !e.title &&
        !e.fields?.length &&
        !e.image &&
        !e.thumbnail,
    )
  )
    problems.push({ path: ["description"], ...REQUIRED });
  const refused = formError(problems);
  if (refused) return { refused };
  const body = {
    ...(message.text ? { content: translate(message.text) } : {}),
    ...(message.username ? { username: message.username } : {}),
    ...(message.icon_url ? { avatar_url: message.icon_url } : {}),
    ...(embeds.length ? { embeds } : {}),
  };
  // As JSON would carry it: without what the attachment left out.
  return { body: JSON.parse(JSON.stringify(body)) as Record<string, unknown> };
}
