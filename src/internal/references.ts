import {
  MessageFlags,
  MessageReferenceType,
  MessageType,
  type APIChannel,
  type APIMessage,
  type APIMessageSnapshot,
  type RESTAPIMessageReference,
} from "discord-api-types/v10";
import { copiesOf } from "./attachments.js";
import { formError, idProblems, notInEnum } from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { Permission } from "./payloads.js";
import { respond, type RestResponse } from "./rest.js";

// A new message's `message_reference`: the message it replies to, or the one it forwards
// (resources/message#message-reference-types). The refusals, and what a forward's copy holds, are what
// the test guild answered on 2026-12-26, unless marked inferred.

/**
 * The types a reply or a forward can point at, and that can be edited and pinned: discord.js's
 * NonSystemMessageTypes. The test guild refused THREAD_CREATED for a reply and a forward, and
 * CHANNEL_NAME_CHANGE, CHANNEL_PINNED_MESSAGE, THREAD_STARTER_MESSAGE or POLL_RESULT for the others
 * (2026-12-29); refusing the rest is inferred.
 */
export const ORDINARY = [
  MessageType.Default,
  MessageType.Reply,
  MessageType.ChatInputCommand,
  MessageType.ContextMenuCommand,
];

const refused = (code: string, message: string) => ({
  answer: formError([{ path: ["message_reference"], code, message }]),
});
const unknown = () =>
  refused("MESSAGE_REFERENCE_UNKNOWN_MESSAGE", "Unknown message");

export interface Referenced {
  /** Discord's refusal. */
  answer?: RestResponse;
  repliedTo?: APIMessage;
  /** A reply to a message that's gone, with `fail_if_not_exists: false`: a reply all the same. */
  type?: MessageType;
  forward?: Pick<APIMessage, "message_reference" | "message_snapshots">;
}

/** What `reference` points at, for a message in `channel`. `alone` when it has nothing else to say. */
export function referenceOf(
  mock: DiscordMock,
  channel: APIChannel,
  reference: RESTAPIMessageReference | null | undefined,
  alone: boolean,
): Referenced {
  if (!reference) return {};
  const id = reference.message_id;
  const malformed = formError(
    // 0 is a reply and 1 a forward.
    [undefined, null, 0, 1].includes(reference.type)
      ? idProblems(["message_reference", "message_id"], id)
      : [notInEnum(["message_reference", "type"], reference.type)],
  );
  if (malformed) return { answer: malformed };
  if (reference.type === MessageReferenceType.Forward) {
    if (!alone)
      return {
        answer: respond.error(
          400,
          160011,
          "Forward messages cannot have additional content",
        ),
      };
    return forwardOf(mock, channel, reference);
  }
  if (mock.checkBotPerms(channel, Permission.ReadMessageHistory))
    return {
      answer: respond.error(
        403,
        160002,
        "Cannot reply without permission to read message history",
      ),
    };
  if (reference.channel_id && reference.channel_id !== channel.id)
    return refused(
      "REPLIES_CANNOT_REFERENCE_OTHER_CHANNEL",
      "Cannot reply to a message in a different channel",
    );
  const repliedTo = mock.historyIn(channel).find((m) => m.id === id);
  if (!repliedTo)
    return reference.fail_if_not_exists === false
      ? { type: MessageType.Reply }
      : unknown();
  // The results of a poll can be answered (test guild, 2026-12-29).
  if (![...ORDINARY, MessageType.PollResult].includes(repliedTo.type))
    return refused(
      "REPLIES_CANNOT_REPLY_TO_SYSTEM_MESSAGE",
      "Cannot reply to a system message",
    );
  return { repliedTo };
}

function forwardOf(
  mock: DiscordMock,
  channel: APIChannel,
  reference: RESTAPIMessageReference,
): Referenced {
  const from = mock.state.channels.get(reference.channel_id ?? "");
  if (!from)
    return {
      answer: respond.error(404, 160008, "Message could not be found"),
    };
  if (mock.checkBotPerms(from, Permission.ReadMessageHistory))
    return {
      answer: respond.error(
        403,
        160009,
        "Cannot reference a message without permission to read message history",
      ),
    };
  const source = mock
    .historyIn(from)
    .find((m) => m.id === reference.message_id);
  // With nothing to forward the message is empty, which is what the caller refuses it for.
  if (!source) return reference.fail_if_not_exists === false ? {} : unknown();
  const adult = (c: APIChannel) =>
    !!(mock.state.permissionChannel(c) as { nsfw?: boolean }).nsfw;
  if (adult(from) && !adult(channel))
    return {
      answer: respond.error(
        403,
        160010,
        "NSFW channel message reference not allowed",
      ),
    };
  if (!ORDINARY.includes(source.type))
    return refused(
      "FORWARD_CANNOT_BE_USED",
      "Cannot forward this message type",
    );
  if (source.poll)
    return {
      answer: formError([
        {
          path: [],
          code: "FORWARD_CONTAINS_UNSUPPORTED_CONTENT",
          message: "Forward contains unsupported content",
        },
      ]),
    };
  if (mock.readable(source) !== source)
    return {
      answer: respond.error(
        403,
        160014,
        "You cannot forward a message whose content you cannot read",
      ),
    };
  return {
    forward: {
      message_reference: {
        type: MessageReferenceType.Forward,
        channel_id: from.id,
        message_id: source.id,
        ...("guild_id" in from && from.guild_id
          ? { guild_id: from.guild_id }
          : {}),
      },
      message_snapshots: [snapshotOf(mock, source, channel.id)],
    },
  };
}

/**
 * The copy of `source` a forward carries: its files served again from the new channel, and nothing on it
 * that can be pressed. A forward of a forward carries the first one's copy.
 */
function snapshotOf(
  { state }: DiscordMock,
  source: APIMessage,
  channelId: string,
): APIMessageSnapshot {
  const from = source.message_snapshots?.[0]?.message ?? source;
  const files = from.attachments.flatMap((a) => state.files.get(a.id) ?? []);
  return {
    message: {
      type: from.type,
      content: from.content,
      mentions: from.mentions,
      mention_roles: from.mention_roles,
      attachments: copiesOf(files).map(
        (file) => state.serveFile(channelId, file).attachment,
      ),
      embeds: from.embeds,
      timestamp: from.timestamp,
      edited_timestamp: from.edited_timestamp,
      flags: from.flags ?? (0 as MessageFlags),
      components: disabled(from.components ?? []),
      ...(from.sticker_items ? { sticker_items: from.sticker_items } : {}),
    },
  };
}

/** `components` with every one that sends an interaction disabled. */
function disabled<T>(components: T[]): T[] {
  type Node = {
    custom_id?: string;
    disabled?: boolean;
    components?: Node[];
    accessory?: Node;
  };
  const copy = structuredClone(components) as Node[];
  const walk = (c: Node) => {
    if (c.custom_id !== undefined) c.disabled = true;
    c.components?.forEach(walk);
    if (c.accessory) walk(c.accessory);
  };
  copy.forEach(walk);
  return copy as T[];
}
