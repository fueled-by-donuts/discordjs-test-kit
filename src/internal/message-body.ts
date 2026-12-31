import {
  AllowedMentionsTypes,
  AttachmentFlags,
  ComponentType,
  MessageFlags,
  type APIAllowedMentions,
  type APIChannel,
  type APIEmbed,
  type APIMessage,
  type RESTPostAPIChannelMessageJSONBody,
  type RESTPostAPIWebhookWithTokenJSONBody,
} from "discord-api-types/v10";
import {
  fileAt,
  mediaIn,
  messageFile,
  type AttachmentEntry,
  type MessageFile,
} from "./attachments.js";
import { componentTexts } from "./component-rules.js";
import {
  formError,
  idListProblems,
  tooLong,
  type Problem,
  lengthOf,
  usernameProblems,
} from "./limits.js";
import {
  messageProblems,
  nullProblems,
  typeProblems,
} from "./message-rules.js";
import type { DiscordMock } from "./mock.js";
import { premiumProblems } from "./monetization.js";
import { computePermissions, Permission } from "./payloads.js";
import { pingsOf, textDisplaysIn } from "./pings.js";
import { pollFrom } from "./polls.js";
import { referenceOf } from "./references.js";
import { respond, type RestResponse, type Upload } from "./rest.js";
import { standardStickerItem } from "./standard-stickers.js";
import type { MessageInput } from "./state.js";
import { addMentionedToPrivateThread } from "./threads.js";

// The body of every request that writes a message, read in one place: each field is modelled, left out
// where Discord leaves it out, or a Gap. A field dropped in silence lets a test pass on a message
// Discord would never have sent.
// The fields, limits and defaults are Discord's docs' (resources/message, resources/webhook,
// interactions/receiving-and-responding). Which fields it leaves out, and its error codes and
// messages, are what the test guild answered on 2026-12-26, unless marked inferred. It can't be sent
// an interaction, so what the docs don't say about those is taken from webhooks (inferred).

/** What a message is written through. An interaction's reply, follow-ups and edits are one. */
export type MessageRoute = "channel" | "forum" | "webhook" | "interaction";

type Fields = RESTPostAPIChannelMessageJSONBody &
  Pick<RESTPostAPIWebhookWithTokenJSONBody, "username" | "avatar_url">;
/** A JSON body can send null for any field. */
type Body = { [K in keyof Fields]?: Fields[K] | null };
type Field = keyof Body;

interface Reading {
  /** Beyond `EVERYWHERE`. */
  reads: Field[];
  /** What Discord accepts there and leaves out of the message. */
  ignores: Field[];
}

const EVERYWHERE: Field[] = [
  "content",
  "embeds",
  "components",
  "attachments",
  "allowed_mentions",
  "flags",
];
const NEW: Record<MessageRoute, Reading> = {
  channel: {
    reads: [
      "tts",
      "nonce",
      "enforce_nonce",
      "message_reference",
      "sticker_ids",
      "poll",
    ],
    ignores: [],
  },
  forum: {
    reads: ["sticker_ids"],
    ignores: ["tts", "nonce", "enforce_nonce"],
  },
  webhook: {
    reads: ["tts", "poll", "username", "avatar_url"],
    ignores: ["nonce", "enforce_nonce", "message_reference", "sticker_ids"],
  },
  interaction: {
    reads: ["tts", "poll"],
    ignores: [
      "nonce",
      "enforce_nonce",
      "message_reference",
      "sticker_ids",
      "username",
      "avatar_url",
    ],
  },
};
const WEBHOOK_EDIT: Reading = {
  reads: ["poll"],
  ignores: [
    "tts",
    "nonce",
    "enforce_nonce",
    "message_reference",
    "sticker_ids",
    "username",
    "avatar_url",
  ],
};
const EDIT = {
  channel: {
    reads: ["poll", "sticker_ids"],
    ignores: ["tts", "nonce", "enforce_nonce"],
  },
  webhook: WEBHOOK_EDIT,
  interaction: WEBHOOK_EDIT,
} satisfies Partial<Record<MessageRoute, Reading>>;

/** Whether `value` asks for anything. discord.js sends `tts: false` with every message. */
const isSet = (value: unknown) =>
  value != null &&
  value !== false &&
  value !== "" &&
  !(Array.isArray(value) && value.length === 0);

/**
 * `raw` with what Discord ignores taken out, and its embeds' text trimmed. `refused` is the Gap when it
 * asks for something not modelled, unless it's `denied` anyway, or the error for a null in a list.
 */
function read(
  { rest }: DiscordMock,
  raw: unknown,
  { reads, ignores }: Reading,
  denied?: RestResponse,
): { body: Body; refused?: RestResponse } {
  const body = Object.fromEntries(
    Object.entries(raw ?? {}).filter(
      ([field]) => !ignores.includes(field as Field),
    ),
  ) as Body;
  const other = Object.entries(body).find(
    ([field, value]) =>
      isSet(value) && ![...EVERYWHERE, ...reads].includes(field as Field),
  );
  if (other)
    return { body, refused: denied ?? rest.gap(`a message's ${other[0]}`) };
  const refused =
    formError(nullProblems(body)) ?? formError(typeProblems(body));
  if (refused) return { body, refused };
  if (
    (body.flags ?? 0) & MessageFlags.IsVoiceMessage ||
    body.attachments?.some((a) => a.waveform || a.duration_secs)
  )
    return { body, refused: denied ?? rest.gap("a voice message") };
  // An empty object is an empty list to Discord.
  for (const field of ["embeds", "components"] as const)
    if (body[field] && !Array.isArray(body[field])) body[field] = [];
  if (body.embeds) body.embeds = body.embeds.map(trimmed);
  if (body.components) body.components = componentTexts(body.components);
  // Discord reads a number as its text.
  if (body.content != null) body.content = String(body.content);
  // An empty nonce is no nonce (test guild, 2026-12-29).
  if (body.nonce === "") delete body.nonce;
  return { body };
}

/** `embed` as Discord keeps it, without the spaces around its text. */
function trimmed(embed: APIEmbed): APIEmbed {
  const copy = structuredClone(embed);
  const trim = <K extends string>(
    part: { [key in K]?: string | null } | null | undefined,
    ...keys: K[]
  ) => {
    for (const key of keys)
      if (part?.[key] != null) part[key] = String(part[key]).trim();
  };
  trim(copy, "title", "description");
  trim(copy.footer, "text");
  trim(copy.author, "name");
  for (const field of Array.isArray(copy.fields) ? copy.fields : [])
    trim(field, "name", "value");
  return copy;
}

/** `embed` without a footer or an author that has no text, which Discord drops (test guild, 2026-12-29). */
const withoutBlanks = ({ footer, author, ...embed }: APIEmbed): APIEmbed => ({
  ...embed,
  ...(footer?.text ? { footer } : {}),
  ...(author?.name ? { author } : {}),
});

/** A new message a request asks for. */
interface Posting {
  route: MessageRoute;
  channel: APIChannel;
  /** Whose permissions count: the bot, or whoever made the webhook. */
  senderId: string;
  body: unknown;
  files: Upload[];
  /** Why the caller refuses the message. Only a bad field comes before it. */
  denied?: RestResponse;
}

type Posted =
  /** The refusal, the Gap, or the message an enforced nonce already sent. */
  | { answer: RestResponse; post?: undefined; nonce?: undefined }
  | {
      answer?: undefined;
      /** Creates the message and sends the bot MESSAGE_CREATE. */
      post: (extra?: Partial<MessageInput>) => APIMessage;
      /** Discord repeats it in the answer and in MESSAGE_CREATE, and forgets it after. */
      nonce: { nonce?: string | number };
    };

/** Checks a new message as Discord does. Nothing is sent before `post`. */
export function newMessage(
  mock: DiscordMock,
  { route, channel, senderId, files: uploads, denied, ...request }: Posting,
): Posted {
  const { state } = mock;
  const { body, refused } = read(mock, request.body, NEW[route], denied);
  if (refused) return { answer: refused };
  const unembedded =
    (route === "channel" || route === "forum") &&
    !mayEmbed(mock, channel) &&
    isSet(body.embeds);
  if (unembedded) body.embeds = [];
  const content = (body.content ?? "").trim();
  const embeds = body.embeds ?? [];
  const components = body.components ?? [];
  const flags =
    (body.flags ?? 0) &
    (MessageFlags.SuppressEmbeds |
      MessageFlags.SuppressNotifications |
      MessageFlags.IsComponentsV2 |
      (route === "interaction" ? MessageFlags.Ephemeral : 0));
  const v2 = (flags & MessageFlags.IsComponentsV2) !== 0;
  if (uploads.some(tooLarge)) return { answer: denied ?? requestTooLarge() };
  const { files, problems } = filesOf(uploads, body.attachments ?? []);

  const stickerIds = [...new Set<string>(body.sticker_ids ?? [])];
  const wrong = messageProblems(body, v2);
  const invalid =
    formError([
      ...wrong,
      ...mentionProblems(body.allowed_mentions),
      ...nonceProblems(body.nonce),
      ...tooLong(["sticker_ids"], body.sticker_ids ?? [], 3),
      ...authorProblems(body),
      ...problems,
      ...(wrong.length ? [] : mediaProblems(components, files)),
      ...premiumProblems(mock.state, components),
      ...(v2 && !wrong.length
        ? legacyProblems({ ...body, content, embeds })
        : []),
    ]) ?? contentError(body);
  if (invalid) return { answer: invalid };
  if (denied) return { answer: denied };
  // Attach Files isn't checked on a webhook. On an interaction, the docs name no permission.
  if (route === "channel" || route === "forum") {
    const missing = mock.checkBotPerms(
      channel,
      (files.length ? Permission.AttachFiles : 0n) |
        (body.poll ? Permission.SendPolls : 0n),
    );
    if (missing) return { answer: missing };
  }

  const { answer, repliedTo, type, forward } = referenceOf(
    mock,
    channel,
    body.message_reference,
    !content &&
      !embeds.length &&
      !components.length &&
      !files.length &&
      !stickerIds.length &&
      !body.poll,
  );
  if (answer) return { answer };

  // The server's own stickers and Discord's standard ones. Another server's is refused (inferred).
  const guild =
    "guild_id" in channel && channel.guild_id
      ? state.requireGuild(channel.guild_id)
      : undefined;
  const stickers = stickerIds.flatMap((id) => {
    const own = guild?.stickers.get(id);
    return own
      ? [{ id, name: own.name, format_type: own.format_type }]
      : (standardStickerItem(id) ?? []);
  });
  if (stickers.length < stickerIds.length)
    return { answer: respond.error(400, 50081, "Cannot use this sticker") };

  const says = {
    content,
    embeds: embeds.map(withoutBlanks),
    components,
    files,
    stickers,
  };
  if (!forward && isEmpty({ ...says, poll: body.poll }, v2))
    return {
      answer: unembedded ? respond.missingPermissions() : emptyMessage(v2),
    };

  const sent =
    body.enforce_nonce && body.nonce != null
      ? sentWith(mock, channel, body.nonce)
      : undefined;
  if (sent) return { answer: sent };

  const nonce = body.nonce == null ? {} : { nonce: body.nonce };
  return {
    nonce,
    post: (extra) => {
      const message = state.createMessage({
        channelId: channel.id,
        authorId: state.bot.id,
        ...says,
        flags,
        type,
        forward,
        replyTo: repliedTo?.id,
        poll: pollFrom(body.poll),
        // Without Send TTS Messages it's sent without being read out.
        tts:
          !!body.tts &&
          (!guild ||
            (computePermissions(state, guild, senderId, channel) &
              Permission.SendTTSMessages) !==
              0n),
        pings: pingsOf(state, {
          channel,
          authorId: senderId,
          texts: textsOf(content, components),
          allowed: body.allowed_mentions,
          byDefault: pingedByDefault(route),
          repliedTo: repliedTo?.author,
        }),
        ...extra,
      });
      if (body.nonce != null)
        state.nonces.set(String(body.nonce), {
          channelId: message.channel_id,
          messageId: message.id,
          nonce: body.nonce,
          at: Date.now(),
        });
      mock.gateway.dispatchMessage("MESSAGE_CREATE", message, nonce);
      addMentionedToPrivateThread(mock, message);
      return message;
    },
  };
}

/** An edit a request asks for. */
interface Editing {
  route: keyof typeof EDIT;
  message: APIMessage;
  /** As for a new message. */
  senderId: string;
  body: unknown;
  files: Upload[];
}

type Edited =
  | { answer: RestResponse; apply?: undefined }
  | {
      answer?: undefined;
      /** Changes the message and sends the bot MESSAGE_UPDATE. */
      apply: () => APIMessage;
    };

/** Checks an edit as Discord does. Nothing changes before `apply`. */
export function messageEdit(
  mock: DiscordMock,
  { route, message, senderId, files: uploads, ...request }: Editing,
): Edited {
  const { state } = mock;
  const { body, refused } = read(mock, request.body, EDIT[route]);
  if (refused) return { answer: refused };
  if (message.message_snapshots)
    return {
      answer: respond.error(
        400,
        160013,
        "Forwarded messages are not allowed to be edited",
      ),
    };
  if (isSet(body.sticker_ids))
    return {
      answer: respond.error(
        403,
        50080,
        "Cannot edit stickers within a message",
      ),
    };
  // resources/poll: "Polls can only be added when editing a deferred interaction response". In any other
  // edit the test guild left a `poll` out, on a message with one and on a message without (2026-12-29).
  const loading = ((message.flags ?? 0) & MessageFlags.Loading) !== 0;
  if (!loading) delete body.poll;
  const channel = state.requireChannel(message.channel_id);
  // Without Embed Links the edit goes through and its embeds don't, as in a new message.
  if (route === "channel" && isSet(body.embeds) && !mayEmbed(mock, channel))
    delete body.embeds;
  /**
   * Whether it touches more than flags and pings: only that counts as an edit in the app. A null
   * `embeds` leaves them alone, and a null `components` too, though that one counts.
   */
  const rewrites =
    uploads.length > 0 ||
    body.embeds != null ||
    [body.content, body.components, body.attachments, body.poll].some(
      (value) => value !== undefined,
    );
  // "Other users can only edit `flags` and only if they have the `MANAGE_MESSAGES` permission"
  // (resources/message#edit-message).
  if (route === "channel" && message.author.id !== state.bot.id) {
    if (rewrites || body.flags == null)
      return {
        answer: respond.error(
          403,
          50005,
          "Cannot edit a message authored by another user",
        ),
      };
    const denied = mock.checkBotPerms(channel, Permission.ManageMessages);
    if (denied) return { answer: denied };
  }

  // SUPPRESS_EMBEDS "can be both set and unset, while the IS_COMPONENTS_V2 flag can only be set".
  // Every other flag stays as it was. The first edit of a deferred reply is what ends its loading.
  const before = (message.flags ?? 0) & ~MessageFlags.Loading;
  const { SuppressEmbeds, IsComponentsV2 } = MessageFlags;
  const flags =
    body.flags == null
      ? before
      : (before & ~SuppressEmbeds) |
        (body.flags & (SuppressEmbeds | IsComponentsV2));
  const v2 = (flags & IsComponentsV2) !== 0;

  if (uploads.some(tooLarge)) return { answer: requestTooLarge() };
  if (route === "channel" && uploads.length) {
    const denied = mock.checkBotPerms(channel, Permission.AttachFiles);
    if (denied) return { answer: denied };
  }
  // Files stay unless the edit says otherwise. With `attachments`, the ones it lists stay and the
  // uploads join them, and null lists none; without it, uploads take the place of what was there.
  const parts = state.parts.get(message.id)!;
  const { files, problems } =
    body.attachments !== undefined || uploads.length
      ? filesOf(
          uploads,
          body.attachments ?? [],
          body.attachments ? parts.files : [],
        )
      : { files: undefined, problems: [] };
  const now = {
    content:
      body.content === undefined
        ? message.content
        : (body.content ?? "").trim(),
    embeds: body.embeds?.map(withoutBlanks) ?? parts.embeds,
    components: body.components ?? message.components ?? [],
    files: files ?? parts.files,
    stickers: message.sticker_items ?? [],
    poll: body.poll ?? message.poll,
  };
  // An edit that sends flags without IS_COMPONENTS_V2 has its components read as the older kind's.
  const wrong = messageProblems(
    body,
    body.flags == null ? v2 : (body.flags & IsComponentsV2) !== 0,
  );
  const invalid =
    formError([
      ...wrong,
      ...mentionProblems(body.allowed_mentions),
      ...problems,
      ...(wrong.length ? [] : mediaProblems(body.components ?? [], now.files)),
      ...premiumProblems(mock.state, body.components ?? []),
      ...(!wrong.length &&
      body.flags != null &&
      before & ~body.flags & IsComponentsV2
        ? [
            {
              path: ["flags"],
              code: "MESSAGE_CANNOT_REMOVE_COMPONENTS_V2_FLAG",
              message:
                "The MessageFlags.IS_COMPONENTS_V2 flag cannot be removed from a message once it has been set.",
            },
          ]
        : []),
      ...(v2 && !wrong.length
        ? legacyProblems({ ...now, sticker_ids: now.stickers.map((s) => s.id) })
        : []),
    ]) ?? contentError(body);
  if (invalid) return { answer: invalid };
  if ((rewrites || loading) && isEmpty(now, v2))
    return { answer: emptyMessage(false) };

  return {
    apply: () => {
      const texts = textsOf(now.content, now.components);
      const wrote = textsOf(message.content, message.components ?? []);
      const rewritten = texts.join("\n") !== wrote.join("\n");
      const updated = state.updateMessage(channel.id, message.id, {
        flags,
        ...(body.content === undefined ? {} : { content: now.content }),
        ...(body.embeds ? { embeds: now.embeds } : {}),
        ...(body.components ? { components: now.components } : {}),
        ...(files ? { files } : {}),
        ...(body.poll ? { poll: pollFrom(body.poll) } : {}),
        // New text is read for pings again, by this edit's `allowed_mentions` or, without one, the
        // default. The same text again changes nothing, whatever `allowed_mentions` says.
        ...(rewritten
          ? pingsOf(state, {
              channel,
              authorId: senderId,
              texts,
              allowed: body.allowed_mentions,
              byDefault: pingedByDefault(route),
              repliedTo: message.referenced_message?.author,
            })
          : {}),
        ...(rewrites ? {} : { edited_timestamp: message.edited_timestamp }),
      });
      if (uploads.length || Object.keys(body).length)
        mock.gateway.dispatchMessage("MESSAGE_UPDATE", updated);
      if (rewritten) addMentionedToPrivateThread(mock, updated);
      return updated;
    },
  };
}

/**
 * Whether the bot has Embed Links in `channel`. Without it, the test guild left the embeds out of a
 * message with text, which it sent all the same, and out of an edit. A message with nothing else got
 * 50013 (2026-12-27).
 */
const mayEmbed = (mock: DiscordMock, channel: APIChannel) =>
  !mock.checkBotPerms(channel, Permission.EmbedLinks);

/** A text that's too long, which Discord names only when nothing else is wrong. */
const contentError = ({ content }: Body) =>
  formError(tooLong(["content"], content, 2000));

/** What a message's text pings from: Text Displays carry a Components V2 message's. */
const textsOf = (content: string, components: unknown[]) => [
  content,
  ...textDisplaysIn(components),
];

/**
 * resources/message#allowed-mentions-object: an interaction's reply "will only parse users by
 * default", anything else parses everything.
 */
const pingedByDefault = (route: MessageRoute) =>
  route === "interaction" ? [AllowedMentionsTypes.User] : undefined;

/** reference#uploading-files: 20 MiB a file, without a boost or a paid plan. */
const tooLarge = (file: Upload) => file.data.byteLength > 20 * 1024 * 1024;
const requestTooLarge = () =>
  respond.error(413, 40005, "Request entity too large");

/**
 * The files a request leaves on a message: those `entries` lists, uploaded with it or already in
 * `kept`, then the uploads it doesn't list.
 */
function filesOf(
  uploads: Upload[],
  entries: AttachmentEntry[],
  kept: MessageFile[] = [],
): { files: MessageFile[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const unlisted = new Set(uploads);
  // Without the upload's own type, which Discord doesn't go by.
  const stored = ({ name, data }: Upload, entry?: AttachmentEntry) =>
    messageFile({ name, data }, entry);
  const files = entries.flatMap((entry, i) => {
    const at = ["attachments", i];
    if (entry.id == null) {
      problems.push({
        path: [...at, "id"],
        code: "BASE_TYPE_REQUIRED",
        message: "This field is required",
      });
      return [];
    }
    if (lengthOf(entry.description) > 1024)
      problems.push({
        path: [...at, "description"],
        message: "Must be 1024 or fewer in length.",
      });
    const upload = uploads.find((u) => u.part === `files[${entry.id}]`);
    if (upload) {
      unlisted.delete(upload);
      return [stored(upload, entry)];
    }
    const file = kept.find((f) => f.attachment.id === String(entry.id));
    if (!file) {
      problems.push({
        path: at,
        code: "ATTACHMENT_NOT_FOUND",
        message: "Attachment data not found",
      });
      return [];
    }
    if (entry.filename && entry.filename !== file.attachment.filename)
      problems.push({
        path: at,
        code: "ATTACHMENT_CANNOT_CHANGE_FILENAME",
        message: "Attachment filenames cannot be changed",
      });
    return [redescribed(file, entry)];
  });
  for (const upload of unlisted) files.push(stored(upload));
  if (files.length > 10)
    problems.push({
      path: ["attachments"],
      message: "Must be 10 or fewer in length.",
    });
  return { files, problems };
}

/**
 * A file an edit keeps: "you can optionally update the `description` and `is_spoiler` fields of
 * existing attachments" (resources/message#attachment-object-attachment-request-structure).
 */
function redescribed(file: MessageFile, entry: AttachmentEntry): MessageFile {
  const { description, flags = 0, ...attachment } = file.attachment;
  const says =
    entry.description === undefined ? description : entry.description;
  const spoiler =
    entry.is_spoiler == null
      ? flags
      : entry.is_spoiler
        ? flags | AttachmentFlags.IsSpoiler
        : flags & ~AttachmentFlags.IsSpoiler;
  return {
    ...file,
    attachment: {
      ...attachment,
      ...(says ? { description: says } : {}),
      ...(spoiler ? { flags: spoiler } : {}),
    },
  };
}

/**
 * Components V2 media that can't be shown. A File shows an upload only, "using the
 * attachment://<filename> syntax" (components/reference#file).
 */
const mediaProblems = (components: unknown[], files: MessageFile[]) =>
  mediaIn(components).flatMap(({ url, path, type }): Problem[] => {
    if (!url.startsWith("attachment://"))
      return type === ComponentType.File
        ? [
            {
              path,
              code: "UNFURLED_MEDIA_ITEM_MUST_USE_ATTACHMENT_PROTOCOL",
              message:
                "This UnfurledMediaItem does not support arbitrary external urls. You must use the `attachment://` reference system.",
            },
          ]
        : [];
    return fileAt(url, files)
      ? []
      : [
          {
            path,
            code: "UNFURLED_MEDIA_ITEM_REFERENCED_ATTACHMENT_NOT_FOUND",
            message: `The referenced attachment ("${url}") was not found`,
          },
        ];
  });

/** The fields Components V2 replace. Discord names the first one still set. */
const LEGACY = ["content", "embeds", "sticker_ids", "poll"] as const;
const legacyProblems = (
  body: Partial<Record<(typeof LEGACY)[number], unknown>>,
): Problem[] =>
  LEGACY.filter((field) => isSet(body[field]))
    .slice(0, 1)
    .map((field) => ({
      path: [field],
      code: "MESSAGE_CANNOT_USE_LEGACY_FIELDS_WITH_COMPONENTS_V2",
      message: `The '${field}' field cannot be used when using MessageFlags.IS_COMPONENTS_V2`,
    }));

/** resources/message#allowed-mentions-object: up to 100 ids, and not with their type in `parse`. */
function mentionProblems(
  allowed: APIAllowedMentions | null | undefined,
): Problem[] {
  const parse = allowed?.parse ?? [];
  const known = Object.values(AllowedMentionsTypes);
  return [
    ...parse.flatMap((type, i) =>
      known.includes(type)
        ? []
        : [
            {
              path: ["allowed_mentions", "parse", i],
              code: "ENUM_TYPE_COERCE",
              message: `Value "${type}" is not a valid enum value.`,
            },
          ],
    ),
    ...(
      [AllowedMentionsTypes.User, AllowedMentionsTypes.Role] as const
    ).flatMap((type) => {
      const ids = allowed?.[type] ?? [];
      return [
        ...idListProblems(["allowed_mentions", type], ids),
        ...(ids.length > 100
          ? [
              {
                path: ["allowed_mentions", type],
                message: "Must be 100 or fewer in length.",
              },
            ]
          : []),
        ...(ids.length && parse.includes(type)
          ? [
              {
                path: ["allowed_mentions"],
                code: "MESSAGE_ALLOWED_MENTIONS_PARSE_EXCLUSIVE",
                message: `parse:["${type}"] and ${type}: [ids...] are mutually exclusive.`,
              },
            ]
          : []),
      ];
    }),
  ];
}

function nonceProblems(nonce: unknown): Problem[] {
  if (nonce == null) return [];
  if (typeof nonce !== "string" && !Number.isInteger(nonce))
    return [
      {
        path: ["nonce"],
        code: "NONCE_TYPE_INVALID_TYPE",
        message: "This field must be a string or integer.",
      },
    ];
  return lengthOf(nonce) > 25
    ? [
        {
          path: ["nonce"],
          code: "NONCE_TYPE_TOO_LONG",
          message: "Must be 25 or fewer characters long.",
        },
      ]
    : [];
}

/** The name and picture a webhook's message gives its author. An empty picture is no picture. */
function authorProblems({ username, avatar_url: avatar }: Body): Problem[] {
  const picture = (code: string, message: string) => ({
    path: ["avatar_url"],
    code,
    message,
  });
  return [
    ...(username == null ? [] : usernameProblems(["username"], username)),
    ...(avatar && !/^https?:\/\//.test(avatar)
      ? [
          picture(
            "URL_TYPE_INVALID_SCHEME",
            `Scheme "${avatar.split(":")[0]}" is not supported. Scheme must be one of ('http', 'https').`,
          ),
          picture("URL_TYPE_INVALID_URL", "Not a well formed URL."),
        ]
      : []),
  ];
}

/** Whether a message shows nothing. A Components V2 one shows its components and nothing else. */
const isEmpty = (
  {
    components,
    ...rest
  }: {
    content: string;
    embeds: unknown[];
    components: unknown[];
    files: unknown[];
    stickers: unknown[];
    poll: unknown;
  },
  v2: boolean,
) => !components.length && (v2 || !Object.values(rest).some(isSet));

/** 50006, which a new Components V2 message gets inside a form error, as a pair and not an object. */
function emptyMessage(v2: boolean): RestResponse {
  const text = "Cannot send an empty message";
  if (!v2) return respond.error(400, 50006, text);
  const errors = { components: { _errors: [[text, 50006]] } };
  return {
    status: 400,
    body: { message: "Invalid Form Body", code: 50035, errors },
  };
}

/**
 * What an enforced nonce gets when the bot already used it: the last message it sent with it, as long
 * as that's there and in the same channel. The test guild still knew one after 5 minutes, not after 6.
 */
function sentWith(
  { state }: DiscordMock,
  channel: APIChannel,
  nonce: string | number,
): RestResponse | undefined {
  const last = state.nonces.get(String(nonce));
  if (!last || Date.now() - last.at > 5 * 60_000) return undefined;
  const message =
    last.channelId === channel.id &&
    state.messages.get(channel.id)?.find((m) => m.id === last.messageId);
  return message
    ? respond.json({ ...message, nonce: last.nonce })
    : respond.unknownMessage();
}
