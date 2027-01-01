import {
  AuditLogEvent,
  ChannelFlags,
  ChannelType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  MessageFlags,
  MessageReferenceType,
  MessageType,
  type APIChannel,
  type APIThreadChannel,
  type APIMessage,
  type RESTPostAPIChannelMessagesThreadsJSONBody,
  type RESTPostAPIChannelThreadsJSONBody,
} from "discord-api-types/v10";
import {
  auditChange,
  channelFacts,
  reasonOf,
  type AuditedBy,
} from "./audit.js";
import {
  formError,
  idProblems,
  outOfRange,
  REQUIRED,
  threadDurationError,
  threadNameError,
  tooLong,
  notOneOf,
  limitProblems,
} from "./limits.js";
import { newMessage } from "./message-body.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import {
  respond,
  type RestHandler,
  type RestRequest,
  type RestResponse,
} from "./rest.js";
import type { MessageInput } from "./state.js";

// Thread Routes. Sources: discord-api-docs resources/channel (Start Thread from Message, Start
// Thread without Message, Modify Channel thread params, Add/Remove/Get Thread Member, List Thread
// Members), topics/threads, topics/permissions, and docs.discord.food/resources/channel. Which JSON
// code each refusal carries, and its HTTP status, isn't documented per route: the pairings below
// come from Discord's code table and are inferred, not checked, unless a date says otherwise.

const archivedThread = () => respond.error(400, 50083, "Thread is archived");

/**
 * The refusal for changing a message in an archived thread: the test guild gave it for an edit, a
 * reaction and a delete, to the bot that started the thread (2026-12-27).
 */
export const archivedAnswer = (channel: APIChannel) =>
  "thread_metadata" in channel && channel.thread_metadata?.archived
    ? archivedThread()
    : undefined;

/**
 * The refusal for writing in a locked thread without MANAGE_THREADS, as the test guild gave it. It let
 * the bot edit its own message there, against topics/threads (2026-12-27).
 */
export const lockedAnswer = (mock: DiscordMock, channel: APIChannel) =>
  "thread_metadata" in channel &&
  channel.thread_metadata?.locked &&
  mock.checkBotPerms(channel, Permission.ManageThreads)
    ? respond.missingAccess()
    : undefined;

/** Archives or reopens `channel`. "Archiving that thread will unset the flag" PINNED (topics/threads). */
export function setArchived(channel: APIChannel, archived: boolean) {
  const thread = channel as APIThreadChannel;
  const meta = thread.thread_metadata!;
  meta.archived = archived;
  meta.archive_timestamp = new Date().toISOString();
  if (archived) thread.flags = (thread.flags ?? 0) & ~ChannelFlags.Pinned;
}

/** Opens the archived thread `channel` again: THREAD_UPDATE. */
export function unarchive(mock: DiscordMock, channel: APIChannel) {
  setArchived(channel, false);
  mock.gateway.dispatch(
    GatewayDispatchEvents.ThreadUpdate,
    channel,
    GatewayIntentBits.Guilds,
  );
}

/**
 * A message Discord writes by itself in `channel`, in the name of who did what it tells: the bot, or `by`.
 * The types, fields and order are what the test guild sent on 2026-12-27.
 */
export function writeSystemMessage(
  mock: DiscordMock,
  channel: APIChannel,
  {
    member,
    by = mock.state.bot.id,
    ...message
  }: Pick<MessageInput, "type" | "content" | "about" | "id"> & {
    /** The user it names. */
    member?: string;
    by?: string;
  },
) {
  const written = mock.state.createMessage({
    channelId: channel.id,
    authorId: by,
    ...message,
  });
  if (member) written.mentions = [mock.state.requireUser(member)];
  mock.gateway.dispatchMessage("MESSAGE_CREATE", written);
  return written;
}
/**
 * The tags a post in `forum` gets from `applied_tags`, "limited to 5" (Modify Channel, thread): the
 * test guild left out a tag the forum doesn't have, and one sent twice (2026-12-29). A `moderated` tag
 * needs MANAGE_THREADS ("can only be added to or removed from threads by a member with the
 * MANAGE_THREADS permission"), which it refused a post's own creator with 50001 (2026-12-27).
 */
function appliedTags(
  forum: APIChannel,
  sent: unknown,
  before: string[],
  canManage: boolean,
): { refused: RestResponse } | { tags: string[] } {
  if (!Array.isArray(sent)) return { refused: respond.invalidFormBody() };
  const tooMany = formError(tooLong(["applied_tags"], sent, 5));
  if (tooMany) return { refused: tooMany };
  const available =
    "available_tags" in forum ? (forum.available_tags ?? []) : [];
  const tags = [...new Set<string>(sent)].filter((id) =>
    available.some((t) => t.id === id),
  );
  const changed = [
    ...tags.filter((id) => !before.includes(id)),
    ...before.filter((id) => !tags.includes(id)),
  ];
  if (
    !canManage &&
    changed.some((id) => available.find((t) => t.id === id)?.moderated)
  )
    return { refused: respond.missingAccess() };
  return { tags };
}

/** What's wrong with a new thread's fields. The test guild said so before a missing permission (2026-12-29). */
const newThreadError = (body: Record<string, unknown>) =>
  (body.name == null
    ? formError([{ path: ["name"], ...REQUIRED }])
    : threadNameError(body.name)) ??
  threadDurationError(body.auto_archive_duration) ??
  formError(slowmodeProblems(body));

const slowmodeProblems = (body: Record<string, unknown>) =>
  outOfRange(
    ["rate_limit_per_user"],
    body.rate_limit_per_user,
    0,
    21_600,
    "int32",
  );

export function registerThreadRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state, gateway } = mock;
  const bot = state.bot.id;

  const botPerms = (channel: APIChannel) =>
    "guild_id" in channel && channel.guild_id
      ? computePermissions(
          state,
          state.requireGuild(channel.guild_id),
          bot,
          channel,
        )
      : 0n;
  /** 50001 without VIEW_CHANNEL, 50013 without any of `anyOf`. */
  const refuse = (channel: APIChannel, needed: bigint) =>
    mock.checkBotPerms(channel, needed);
  const threadOf = (req: RestRequest) => {
    const channel = state.channels.get(req.params.channelId!);
    return channel && "thread_metadata" in channel
      ? (channel as APIThreadChannel)
      : undefined;
  };

  // docs: "The id of the created thread will be the same as the id of the source message".
  // A GUILD_TEXT parent makes a PUBLIC_THREAD, a GUILD_ANNOUNCEMENT one an ANNOUNCEMENT_THREAD.
  // Fires THREAD_CREATE and MESSAGE_UPDATE. Without CREATE_PUBLIC_THREADS the test guild
  // answered 50001, here and on the Route below; a message that isn't there was a 400 (2026-12-29).
  // discord.js checks the HAS_THREAD flag before asking again (Message.startThread), so the flag is set.
  rest.route(
    "POST",
    "/channels/:channelId/messages/:messageId/threads",
    authed((req) => {
      const parent = state.channels.get(req.params.channelId!);
      if (!parent) return respond.unknownChannel();
      const message = state.messages
        .get(parent.id)
        ?.find((m) => m.id === req.params.messageId);
      if (!message) return respond.error(400, 10008, "Unknown Message");
      const type =
        parent.type === ChannelType.GuildText
          ? ChannelType.PublicThread
          : parent.type === ChannelType.GuildAnnouncement
            ? ChannelType.AnnouncementThread
            : undefined;
      if (type === undefined) return respond.wrongChannelType();
      const body = req.body as
        | RESTPostAPIChannelMessagesThreadsJSONBody
        | undefined;
      const badField = newThreadError({ ...body });
      if (refuse(parent, 0n)) return respond.missingAccess();
      if (badField) return badField;
      if (refuse(parent, Permission.CreatePublicThreads))
        return respond.missingAccess();
      if (state.channels.has(message.id))
        return respond.error(
          400,
          160004,
          "A thread has already been created for this message",
        );
      const thread = openThread(mock, {
        type,
        parent,
        message,
        name: body!.name,
        ownerId: bot,
        autoArchiveDuration: body?.auto_archive_duration,
        rateLimitPerUser: body?.rate_limit_per_user ?? undefined,
        reason: reasonOf(req),
      });
      return respond.json(withBotMember(thread), 201);
    }),
  );

  // docs: `type` "currently defaults to PRIVATE_THREAD"; private threads "can only be created in
  // GUILD_TEXT channels"; food: "Requires the CREATE_PUBLIC_THREADS or CREATE_PRIVATE_THREADS
  // permission, depending on the type of thread being created".
  rest.route(
    "POST",
    "/channels/:channelId/threads",
    authed((req) => {
      const parent = state.channels.get(req.params.channelId!);
      if (!parent) return respond.unknownChannel();
      if (parent.type === ChannelType.GuildForum)
        return startForumPost(req, parent);
      const body = req.body as RESTPostAPIChannelThreadsJSONBody | undefined;
      const type = body?.type ?? ChannelType.PrivateThread;
      const allowed =
        parent.type === ChannelType.GuildText
          ? [ChannelType.PublicThread, ChannelType.PrivateThread]
          : parent.type === ChannelType.GuildAnnouncement
            ? [ChannelType.AnnouncementThread]
            : [];
      if (refuse(parent, 0n)) return respond.missingAccess();
      if (Number(type) < 10)
        return formError([
          notOneOf(["type"], [10, 11, 12, 19]),
          ...outOfRange(["type"], type, 10, Infinity, "int32"),
        ]);
      const badField = newThreadError({ ...body });
      if (badField) return badField;
      if (!allowed.includes(type)) return respond.wrongChannelType();
      const needed =
        type === ChannelType.PrivateThread
          ? Permission.CreatePrivateThreads
          : Permission.CreatePublicThreads;
      if (refuse(parent, needed)) return respond.missingAccess();
      const thread = openThread(mock, {
        type,
        parent,
        name: body!.name,
        ownerId: bot,
        autoArchiveDuration: body?.auto_archive_duration,
        rateLimitPerUser: body?.rate_limit_per_user ?? undefined,
        invitable: body?.invitable,
        reason: reasonOf(req),
      });
      return respond.json(withBotMember(thread), 201);
    }),
  );

  // docs (Modify Channel, thread): name/archived/auto_archive_duration need MANAGE_THREADS or being
  // the creator; rate_limit_per_user needs MANAGE_THREADS; "Requires the thread to have
  // archived set to false or be set to false in the request"; a locked thread only unarchives with
  // MANAGE_THREADS (topics/threads). Fires THREAD_UPDATE. An empty or blank name leaves the thread the one
  // it has, unlike for a new thread (test guild, 2026-12-29).
  rest.route(
    "PATCH",
    "/channels/:channelId",
    authed((req) => {
      const channel = state.channels.get(req.params.channelId!);
      if (!channel) return respond.unknownChannel();
      const thread = threadOf(req);
      if (!thread) return rest.gap(`PATCH a channel of type ${channel.type}`);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const known = [
        "name",
        "archived",
        "auto_archive_duration",
        "locked",
        "applied_tags",
        "rate_limit_per_user",
        "invitable",
        "flags",
        // Taken, and nothing changes (test guild, 2026-12-29).
        "topic",
      ];
      const other = Object.keys(body).find((key) => !known.includes(key));
      if (other) return rest.gap(`PATCH thread ${other}`);
      const meta = thread.thread_metadata!;
      if (meta.archived && body.archived !== false) return archivedThread();
      const forum = state.requireChannel(thread.parent_id!);
      const blank = typeof body.name === "string" && !body.name.trim();
      const name = blank ? undefined : body.name;
      const badField =
        formError(tooLong(["name"], name, 100)) ??
        threadDurationError(body.auto_archive_duration) ??
        formError(slowmodeProblems(body));
      if (badField) return badField;
      const slowmode = body.rate_limit_per_user ?? 0;
      // "only available on private threads"; "PINNED can only be set for threads in forum and media
      // channels". The test guild refused both this way, before looking at permissions (2026-12-27).
      if ("invitable" in body && thread.type !== ChannelType.PrivateThread)
        return respond.wrongChannelType();
      const flags = Number(body.flags ?? thread.flags ?? 0);
      if (flags & ~ChannelFlags.Pinned) return rest.gap("PATCH thread flags");
      if (flags && forum.type !== ChannelType.GuildForum)
        return respond.wrongChannelType();
      const denied = refuse(thread, Permission.SendMessagesInThreads);
      if (denied) return denied;
      // Only what changes counts: the test guild let the bot send a thread's own settings back without
      // MANAGE_THREADS, and refused new ones with 50001. It let the thread's creator lock it, against
      // the docs, and then refused them every change to it, unlocking included (2026-12-27).
      const moderates =
        ("rate_limit_per_user" in body &&
          slowmode !== (thread.rate_limit_per_user ?? 0)) ||
        flags !== (thread.flags ?? 0);
      const edits =
        (name !== undefined && name !== thread.name) ||
        (body.archived === true && !meta.archived) ||
        ("auto_archive_duration" in body &&
          body.auto_archive_duration !== meta.auto_archive_duration) ||
        ("invitable" in body && body.invitable !== meta.invitable) ||
        ("locked" in body && body.locked !== meta.locked) ||
        ("applied_tags" in body &&
          JSON.stringify(body.applied_tags) !==
            JSON.stringify(thread.applied_tags ?? []));
      if (!(botPerms(thread) & Permission.ManageThreads)) {
        // Reopening a locked one had an answer of its own.
        if (meta.locked && meta.archived)
          return respond.error(403, 160005, "Thread is locked");
        // So did it a thread someone else started, though it let the bot reopen that one.
        if (moderates || (edits && (meta.locked || thread.owner_id !== bot)))
          return respond.missingAccess();
      }
      // One pinned post a forum: the code is Discord's table's, the limit of one the app's (inferred, not checked).
      const pinned =
        flags & ~(thread.flags ?? 0) & ChannelFlags.Pinned &&
        [...state.channels.values()].some(
          (post) =>
            "thread_metadata" in post &&
            post.parent_id === forum.id &&
            ((post.flags ?? 0) & ChannelFlags.Pinned) !== 0,
        );
      if (pinned)
        return respond.error(
          400,
          30047,
          "Maximum number of pinned threads in a forum channel has been reached",
        );
      const before = channelFacts(thread);
      if ("applied_tags" in body) {
        if (forum.type !== ChannelType.GuildForum)
          return respond.wrongChannelType();
        const applied = appliedTags(
          forum,
          body.applied_tags,
          thread.applied_tags ?? [],
          (botPerms(thread) & Permission.ManageThreads) !== 0n,
        );
        if ("refused" in applied) return applied.refused;
        thread.applied_tags = applied.tags;
      }
      const renamed = typeof name === "string" && name !== thread.name;
      if (renamed) {
        thread.name = name;
        writeSystemMessage(mock, thread, {
          type: MessageType.ChannelNameChange,
          content: name,
        });
      }
      if ("rate_limit_per_user" in body)
        thread.rate_limit_per_user = Number(slowmode);
      if (typeof body.invitable === "boolean") meta.invitable = body.invitable;
      if ("flags" in body) thread.flags = flags;
      if (typeof body.archived === "boolean")
        setArchived(thread, body.archived);
      if (typeof body.locked === "boolean") meta.locked = body.locked;
      if (typeof body.auto_archive_duration === "number")
        meta.auto_archive_duration = body.auto_archive_duration as never;
      gateway.dispatch(
        GatewayDispatchEvents.ThreadUpdate,
        thread,
        GatewayIntentBits.Guilds,
      );
      auditChange(
        mock,
        state.requireGuild(thread.guild_id!),
        AuditLogEvent.ThreadUpdate,
        thread.id,
        { before, after: channelFacts(thread) },
        { id: bot, reason: reasonOf(req) },
      );
      // Its own message moves the bot's place in the thread: the test guild sent this after a rename.
      if (renamed && state.threadMember(thread.id, bot))
        announceOwn(mock, thread);
      return respond.json(withBotMember(thread));
    }),
  );

  /**
   * The thread and the user the thread-members Routes name. The test guild answered 50024 for a channel
   * that isn't a thread, and 10013 for a user nobody has (2026-12-29).
   */
  const membership = (req: RestRequest) => {
    if (!state.channels.has(req.params.channelId!))
      return { refused: respond.unknownChannel() };
    const thread = threadOf(req);
    if (!thread) return { refused: respond.wrongChannelType() };
    const userId = req.params.userId === "@me" ? bot : req.params.userId;
    if (userId && !state.users.has(userId))
      return { refused: respond.unknownUser() };
    return { thread, userId: userId! };
  };

  // Add Thread Member: 204 "if the member is successfully added or was already a member"; needs "the
  // ability to send messages in the thread". @me joins. The docs want an unarchived thread for this and
  // for leaving; the test guild took both in an archived one, and refused someone who isn't in the server
  // with 50001 (2026-12-29).
  rest.route(
    "PUT",
    "/channels/:channelId/thread-members/:userId",
    authed((req) => {
      const { refused, thread, userId } = membership(req);
      if (refused) return refused;
      const denied = refuse(
        thread,
        userId === bot ? 0n : Permission.SendMessagesInThreads,
      );
      if (denied) return denied;
      const guild = state.requireGuild(thread.guild_id!);
      if (!guild.members.has(userId)) return respond.missingAccess();
      if (state.addThreadMember(thread.id, userId)) {
        announceMembers(mock, thread, { added: userId });
        if (userId !== bot)
          writeSystemMessage(mock, thread, {
            type: MessageType.RecipientAdd,
            content: "",
            member: userId,
          });
      }
      return respond.noContent();
    }),
  );

  // Remove Thread Member: needs "MANAGE_THREADS ... or the creator of the thread if it is a
  // PRIVATE_THREAD"; leaving (@me) needs nothing.
  rest.route(
    "DELETE",
    "/channels/:channelId/thread-members/:userId",
    authed((req) => {
      const { refused, thread, userId } = membership(req);
      if (refused) return refused;
      if (!state.requireGuild(thread.guild_id!).members.has(userId))
        return respond.missingAccess();
      const allowed =
        userId === bot ||
        !!(botPerms(thread) & Permission.ManageThreads) ||
        (thread.type === ChannelType.PrivateThread && thread.owner_id === bot);
      if (!allowed) return respond.missingPermissions();
      if (state.removeThreadMember(thread.id, userId)) {
        announceMembers(mock, thread, { removed: userId });
        if (userId !== bot)
          writeSystemMessage(mock, thread, {
            type: MessageType.RecipientRemove,
            content: "",
            member: userId,
          });
      }
      return respond.noContent();
    }),
  );

  /** A thread member, with the server's member when `with_member` asks for it. */
  const threadMember = (
    req: RestRequest,
    thread: APIThreadChannel,
    member: { user_id?: string },
  ) =>
    req.query.get("with_member") === "true"
      ? {
          ...member,
          member: state
            .requireGuild(thread.guild_id!)
            .members.get(member.user_id!),
        }
      : member;

  // Get Thread Member: "returns a 404 response otherwise", 10007. It takes no `@me` (test guild, 2026-12-29).
  rest.route(
    "GET",
    "/channels/:channelId/thread-members/:userId",
    authed((req) => {
      const malformed = formError(idProblems(["user_id"], req.params.userId));
      if (malformed) return malformed;
      const { refused, thread, userId } = membership(req);
      if (refused) return refused;
      const member = state.threadMember(thread.id, userId);
      return member
        ? respond.json(threadMember(req, thread, member))
        : respond.error(404, 10007, "Unknown Member");
    }),
  );

  rest.route(
    "GET",
    "/channels/:channelId/thread-members",
    authed((req) => {
      const { refused, thread } = membership(req);
      if (refused) return refused;
      const members = state.threadMembers(thread.id);
      if (req.query.get("with_member") !== "true") return respond.json(members);
      // List Thread Members: "When `with_member` is set to `true`, the results will be paginated", after a user
      // id, 100 by default.
      const invalid = formError(limitProblems(req.query, 100));
      if (invalid) return invalid;
      const after = BigInt(req.query.get("after") ?? 0);
      return respond.json(
        members
          .map((member) => ({ member, id: BigInt(member.user_id!) }))
          .filter(({ id }) => id > after)
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, Number(req.query.get("limit") ?? 100))
          .map(({ member }) => threadMember(req, thread, member)),
      );
    }),
  );

  // gateway-events#thread-create: "When a thread is created, includes an additional newly_created
  // boolean field". GUILDS intent.
  // Discord's response carries the bot's thread member as `member` (contract run 8).
  // Start Thread in Forum or Media Channel: "The current user must have the SEND_MESSAGES
  // permission (CREATE_PUBLIC_THREADS is ignored)"; a PUBLIC_THREAD whose first message is
  // `message`, answered with the thread and that message nested. Fires THREAD_CREATE and the
  // message's MESSAGE_CREATE. The 201, and the 40067 where the forum requires a tag, are what the
  // test guild answered on 2026-12-26; so is the 50001 without SEND_MESSAGES, on 2026-12-29. It left out
  // the message's `message_reference` and a poll, and looked for the tag before the text (2026-12-29).
  function startForumPost(req: RestRequest, forum: APIChannel) {
    if (refuse(forum, Permission.SendMessages)) return respond.missingAccess();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const badField =
      newThreadError(body) ??
      (body.message == null
        ? formError([{ path: ["message"], ...REQUIRED }])
        : undefined);
    if (badField) return badField;
    const {
      message_reference: _reference,
      poll,
      ...message
    } = body.message as Record<string, unknown>;
    const applied = appliedTags(
      forum,
      body.applied_tags ?? [],
      [],
      (botPerms(forum) & Permission.ManageThreads) !== 0n,
    );
    const tags = "refused" in applied ? [] : applied.tags;
    const untagged =
      ((forum.flags ?? 0) & ChannelFlags.RequireTag) !== 0 && !tags.length
        ? respond.error(
            400,
            40067,
            "A tag is required to create a forum post in this channel",
          )
        : undefined;
    const { answer, post } = newMessage(mock, {
      route: "forum",
      channel: forum,
      senderId: bot,
      body: message,
      files: req.files,
      denied: "refused" in applied ? applied.refused : untagged,
    });
    if (answer) return answer;
    // On its own it's an empty message. With a text, what Discord does isn't checked.
    if (poll) return rest.gap("a poll in a forum post");
    const thread = openPost(mock, {
      forum,
      name: body.name as string,
      ownerId: bot,
      autoArchiveDuration: body.auto_archive_duration as number | undefined,
      rateLimitPerUser:
        (body.rate_limit_per_user as number | null | undefined) ?? undefined,
      appliedTags: tags,
      reason: reasonOf(req),
    });
    const starter = post({ id: thread.id, channelId: thread.id });
    return respond.json({ ...withBotMember(thread), message: starter }, 201);
  }

  const withBotMember = (thread: APIChannel) => ({
    ...thread,
    member: state.threadMember(thread.id, bot),
  });
}

/** THREAD_CREATE in the audit log. */
const auditThread = (
  mock: DiscordMock,
  thread: APIThreadChannel,
  by: AuditedBy,
) =>
  auditChange(
    mock,
    mock.state.requireGuild(thread.guild_id!),
    AuditLogEvent.ThreadCreate,
    thread.id,
    { after: channelFacts(thread) },
    by,
  );

/** Opens a post in `forum`: THREAD_CREATE. Its first message, with the thread's id, is for the caller to write. */
export function openPost(
  mock: DiscordMock,
  {
    forum,
    reason,
    ...input
  }: { forum: APIChannel; reason?: string | undefined } & Omit<
    Parameters<DiscordMock["state"]["createThread"]>[0],
    "parentId"
  >,
) {
  const thread = mock.state.createThread({ ...input, parentId: forum.id });
  announceCreate(mock, thread);
  auditThread(mock, thread as APIThreadChannel, { id: input.ownerId, reason });
  return thread;
}

/** `message` now has `thread`: MESSAGE_UPDATE, without an edit's `edited_timestamp`. */
function markThreaded(
  mock: DiscordMock,
  message: APIMessage,
  thread: APIChannel,
) {
  Object.assign(message, {
    flags: (message.flags ?? 0) | MessageFlags.HasThread,
    thread,
  });
  mock.state.emit("messageUpdate", message);
  // Discord's MESSAGE_UPDATE here leaves `thread` out, though the message has it over REST
  // (contract run 8).
  const { thread: _, ...dispatched } = message;
  mock.gateway.dispatchMessage("MESSAGE_UPDATE", dispatched as typeof message);
}

// The creator also gets THREAD_MEMBER_UPDATE for its own membership: real Discord sent it in
// contract run 7 (gateway-events#thread-member-update: "the thread member object for the current
// user").
function announceCreate(mock: DiscordMock, thread: APIChannel) {
  mock.gateway.dispatch(
    GatewayDispatchEvents.ThreadCreate,
    { ...thread, newly_created: true },
    GatewayIntentBits.Guilds,
  );
  announceOwn(mock, thread);
}

/** The bot's place in `thread`, when it's in it. */
function announceOwn(mock: DiscordMock, thread: APIChannel) {
  const member = mock.state.threadMember(thread.id, mock.state.bot.id);
  if (member)
    mock.gateway.dispatch(
      GatewayDispatchEvents.ThreadMemberUpdate,
      { ...member, guild_id: (thread as APIThreadChannel).guild_id },
      GatewayIntentBits.Guilds,
    );
}

/**
 * Starts a thread in `parent`, from `message` or on its own, and tells the bot: the thread, and what
 * Discord writes about it. What the test guild sent is for a thread the bot started; that a member's
 * reads the same, with them as the author, is inferred.
 */
export function openThread(
  mock: DiscordMock,
  {
    parent,
    message,
    invitable = true,
    reason,
    ...input
  }: {
    type: ChannelType;
    parent: APIChannel;
    message?: APIMessage;
    name: string;
    ownerId: string;
    autoArchiveDuration?: number | undefined;
    rateLimitPerUser?: number | undefined;
    invitable?: boolean | undefined;
    reason?: string | undefined;
  },
): APIThreadChannel {
  const isPrivate = input.type === ChannelType.PrivateThread;
  const thread = mock.state.createThread({
    ...input,
    id: message?.id,
    parentId: parent.id,
    invitable: isPrivate ? invitable : undefined,
  }) as APIThreadChannel;
  const by = input.ownerId;
  const about = {
    type: MessageReferenceType.Default,
    guild_id: thread.guild_id!,
  };
  if (message) markThreaded(mock, message, thread);
  // The channel says a public thread started, in a message with the thread's id.
  else if (!isPrivate)
    markThreaded(
      mock,
      writeSystemMessage(mock, parent, {
        by,
        id: thread.id,
        type: MessageType.ThreadCreated,
        content: input.name,
        about: { ...about, channel_id: thread.id },
      }),
      thread,
    );
  announceCreate(mock, thread);
  auditThread(mock, thread, { id: by, reason });
  // The thread then opens on a message that points at the one it started from.
  if (message)
    writeSystemMessage(mock, thread, {
      by,
      type: MessageType.ThreadStarterMessage,
      about: { ...about, channel_id: parent.id, message_id: message.id },
    });
  return thread;
}

// gateway-events#thread-members-update: "If the current user does not have the GUILD_MEMBERS
// Gateway Intent, then this event will only be sent if the current user was added to or removed
// from the thread." member_count is capped at 50.
export function announceMembers(
  mock: DiscordMock,
  thread: APIThreadChannel,
  change: { added?: string; removed?: string },
) {
  const { state, gateway } = mock;
  const bot = state.bot.id;
  const userId = change.added ?? change.removed!;
  const guild = state.requireGuild(thread.guild_id!);
  const member = guild.members.get(userId);
  // gateway-events#thread-create: "When being added to an existing private thread, includes a thread
  // member object". It's how the bot learns of a thread it couldn't see.
  const announceJoined = () =>
    gateway.dispatch(
      GatewayDispatchEvents.ThreadCreate,
      { ...thread, member: state.threadMember(thread.id, bot) },
      GatewayIntentBits.Guilds,
    );
  const isPrivate = thread.type === ChannelType.PrivateThread;
  if (change.added === bot && isPrivate) announceJoined();
  gateway.dispatch(
    GatewayDispatchEvents.ThreadMembersUpdate,
    {
      id: thread.id,
      guild_id: thread.guild_id,
      member_count: Math.min(50, state.threadMembers(thread.id).length),
      ...(change.added
        ? {
            added_members: [
              {
                ...state.threadMember(thread.id, userId),
                member,
                presence: null,
              },
            ],
          }
        : { removed_member_ids: [userId] }),
    },
    userId === bot ? GatewayIntentBits.Guilds : GatewayIntentBits.GuildMembers,
  );
  // The test guild sent one for a public thread too, after the update (2027-01-01).
  if (change.added === bot && !isPrivate) announceJoined();
}

/**
 * Discord's docs don't say it, but a message in a private thread adds the members it mentions, and so
 * does an edit. The test guild did both on 2026-12-26 for a bot's messages, and added nobody for a
 * mention `allowed_mentions` silenced. Without it, a bot that opens a private thread and greets the
 * user by mention would fail a test it passes on Discord. That a member's message and an interaction's
 * answer add them too, and one only a member can see doesn't, is inferred.
 */
export function addMentionedToPrivateThread(
  mock: DiscordMock,
  { channel_id, mentions, flags }: APIMessage,
) {
  const thread = mock.state.requireChannel(channel_id);
  if (thread.type !== ChannelType.PrivateThread) return;
  if ((flags ?? 0) & MessageFlags.Ephemeral) return;
  const guild = mock.state.requireGuild((thread as APIThreadChannel).guild_id!);
  for (const { id: userId } of mentions)
    if (
      guild.members.has(userId) &&
      mock.state.addThreadMember(thread.id, userId)
    )
      announceMembers(mock, thread as APIThreadChannel, { added: userId });
}
