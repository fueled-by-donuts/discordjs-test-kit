import { createHash, randomBytes } from "node:crypto";
import {
  AuditLogEvent,
  ChannelType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  MessageFlags,
  type APIChannel,
  type APIUser,
} from "discord-api-types/v10";
import { copiesOf } from "./attachments.js";
import {
  auditChange,
  reasonOf,
  webhookFacts,
  type AuditedBy,
} from "./audit.js";
import { isForum } from "./forums.js";
import { pictureFrom } from "./images.js";
import {
  formError,
  idProblems,
  REQUIRED,
  threadNameError,
  usernameProblems,
} from "./limits.js";
import { messageEdit, newMessage } from "./message-body.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import { respond, type RestHandler, type RestRequest } from "./rest.js";
import { fromSlack } from "./slack.js";
import { snowflake } from "./snowflake.js";
import type { WebhookRecord } from "./state.js";
import { openPost, unarchive } from "./threads.js";

// Channel webhooks the bot creates and executes. Sources: discord-api-docs resources/webhook
// (the webhook object, Create, Get Channel/Guild Webhooks, Get, Modify and Delete Webhook with and
// without token, Execute Webhook), events/gateway-events#webhooks-update, events/gateway
// (GUILD_WEBHOOKS). `/webhooks/:id/:token` is also where interaction followups go: these Routes
// pass a request for the application's own id on to them.

/**
 * "Does not contain the substrings clyde or discord (case-insensitive)", 1 to 80 characters, and not
 * "everyone". The test guild said so before looking at permissions (2026-12-29).
 */
const nameError = (name: unknown) =>
  formError(
    name == null
      ? [{ path: ["name"], ...REQUIRED }]
      : usernameProblems(["name"], name),
  );

/** Where a webhook can post: a category or a thread is an unknown channel (test guild, 2026-12-29). */
const takesWebhooks = (channel: APIChannel) =>
  channel.type !== ChannelType.GuildCategory && !("thread_metadata" in channel);

const announceWebhook = (mock: DiscordMock, webhook: WebhookRecord) =>
  mock.gateway.dispatch(
    GatewayDispatchEvents.WebhooksUpdate,
    { guild_id: webhook.guildId, channel_id: webhook.channelId },
    GatewayIntentBits.GuildWebhooks,
  );

/** A webhook's token: 68 characters, the length discord.js wants in its url (Util.js, parseWebhookURL). */
const newToken = () => randomBytes(51).toString("base64url");

function addWebhook(mock: DiscordMock, webhook: WebhookRecord, by: AuditedBy) {
  mock.state.webhooks.set(webhook.id, webhook);
  announceWebhook(mock, webhook);
  auditChange(
    mock,
    mock.state.requireGuild(webhook.guildId),
    AuditLogEvent.WebhookCreate,
    webhook.id,
    { after: webhookFacts(webhook) },
    by,
  );
}

/** `user` makes a webhook in `channel` from the Discord app, which needs Manage Webhooks there. */
export function userCreatesWebhook(
  mock: DiscordMock,
  user: APIUser,
  channel: APIChannel,
  name: string,
) {
  mock.requireMembership(
    user,
    channel,
    Permission.ManageWebhooks,
    "create a webhook",
  );
  if (nameError(name))
    throw new Error(
      `discordjs-test-kit: Discord takes no webhook named ${JSON.stringify(name)}: 1 to 80 characters, without "discord" or "clyde"`,
    );
  if (!takesWebhooks(channel) || !("guild_id" in channel))
    throw new Error(
      `discordjs-test-kit: ${channel.name} can't have a webhook: a category, a thread and a DM take none`,
    );
  addWebhook(
    mock,
    {
      id: snowflake(),
      guildId: channel.guild_id!,
      channelId: channel.id,
      creatorId: user.id,
      name,
      avatar: null,
      token: newToken(),
    },
    user,
  );
}

export function registerWebhookRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state, gateway } = mock;
  const bot = state.bot.id;

  // A channel follower webhook (type 2) carries source_guild and source_channel and no token
  // (resources/webhook#webhook-object).
  const payload = (webhook: WebhookRecord, withUser = true) => {
    const source = webhook.sourceChannelId
      ? state.requireChannel(webhook.sourceChannelId)
      : undefined;
    const sourceGuild =
      source && "guild_id" in source
        ? state.requireGuild(source.guild_id!)
        : undefined;
    return {
      id: webhook.id,
      type: source ? 2 : 1,
      guild_id: webhook.guildId,
      channel_id: webhook.channelId,
      ...(withUser ? { user: state.requireUser(webhook.creatorId) } : {}),
      name: webhook.name,
      avatar: webhook.avatar ?? null,
      // Discord answers an incoming webhook's url with its token (contract run 48617148198).
      ...(webhook.token
        ? {
            token: webhook.token,
            url: `https://discord.com/api/webhooks/${webhook.id}/${webhook.token}`,
          }
        : {}),
      application_id: webhook.creatorId === bot ? state.applicationId : null,
      ...(source && sourceGuild
        ? {
            source_guild: {
              id: sourceGuild.id,
              name: sourceGuild.name,
              icon: null,
            },
            source_channel: { id: source.id, name: source.name },
          }
        : {}),
    };
  };
  const announce = (webhook: WebhookRecord) => announceWebhook(mock, webhook);
  // With the webhook's token nobody is logged in, so the entry names nobody (inferred, not checked).
  const audit = (
    req: RestRequest,
    action: AuditLogEvent,
    webhook: WebhookRecord,
    facts: Parameters<typeof auditChange>[4],
  ) =>
    auditChange(
      mock,
      state.requireGuild(webhook.guildId),
      action,
      webhook.id,
      facts,
      { id: req.params.token ? null : bot, reason: reasonOf(req) },
    );
  const canManage = (channel: APIChannel) =>
    mock.checkBotPerms(channel, Permission.ManageWebhooks);
  /** The webhook a `/webhooks/:webhookId[/:token]` Route names, or the refusal. */
  const named = (req: RestRequest) => {
    const webhook = state.webhooks.get(req.params.webhookId!);
    if (!webhook) return { refused: respond.unknownWebhook() };
    // 401 from the test guild, for a read, a message and a delete (2026-12-29).
    if (req.params.token && req.params.token !== webhook.token)
      return { refused: respond.invalidWebhookToken() };
    return { webhook };
  };
  const isApp = (req: RestRequest) =>
    req.params.webhookId === state.applicationId;

  rest.route(
    "POST",
    "/channels/:channelId/webhooks",
    authed((req) => {
      const channel = state.channels.get(req.params.channelId!);
      if (!channel) return respond.unknownChannel();
      if (!("guild_id" in channel) || !channel.guild_id)
        return rest.gap("a webhook in a DM channel");
      if (!takesWebhooks(channel)) return respond.unknownChannel();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const hidden = mock.checkBotPerms(channel, 0n);
      const denied = hidden ?? nameError(body.name) ?? canManage(channel);
      if (denied) return denied;
      const webhook: WebhookRecord = {
        id: snowflake(),
        guildId: channel.guild_id,
        channelId: channel.id,
        creatorId: bot,
        name: body.name as string,
        avatar: pictureFrom(body.avatar).hash,
        token: newToken(),
      };
      addWebhook(mock, webhook, { id: bot, reason: reasonOf(req) });
      return respond.json(payload(webhook));
    }),
  );

  rest.route(
    "GET",
    "/channels/:channelId/webhooks",
    authed((req) => {
      const channel = state.channels.get(req.params.channelId!);
      if (!channel) return respond.unknownChannel();
      // 50013 even in a channel the bot can't view (test guild, 2026-12-29).
      if (canManage(channel)) return respond.missingPermissions();
      return respond.json(
        [...state.webhooks.values()]
          .filter((w) => w.channelId === channel.id)
          .map((w) => payload(w)),
      );
    }),
  );

  rest.route(
    "GET",
    "/guilds/:guildId/webhooks",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      if (!(computePermissions(state, guild, bot) & Permission.ManageWebhooks))
        return respond.missingPermissions();
      return respond.json(
        [...state.webhooks.values()]
          .filter((w) => w.guildId === guild.id)
          .map((w) => payload(w)),
      );
    }),
  );

  // Get Webhook: MANAGE_WEBHOOKS "unless the application making the request owns the webhook".
  rest.route(
    "GET",
    "/webhooks/:webhookId",
    authed((req) => {
      const { refused, webhook } = named(req);
      if (refused) return refused;
      if (webhook.creatorId !== bot) {
        const denied = canManage(state.requireChannel(webhook.channelId));
        if (denied) return denied;
      }
      return respond.json(payload(webhook));
    }),
  );

  // With the token: "does not require authentication and returns no user".
  rest.route("GET", "/webhooks/:webhookId/:token", (req) => {
    if (isApp(req)) return undefined;
    const { refused, webhook } = named(req);
    return refused ?? respond.json(payload(webhook, false));
  });

  // Modify Webhook: `name`, and `channel_id` without a token ("this call ... does not accept a
  // channel_id parameter" with one; docs.discord.food/resources/webhook#modify-webhook-with-token).
  // `avatar` is image data or null. Moving needs MANAGE_WEBHOOKS in the new channel too (inferred, not checked),
  // and a channel of the same guild that takes webhooks. With a token, `channel_id` changes nothing
  // (test guild, 2026-12-29). WEBHOOKS_UPDATE goes out for each channel.
  const modify = (req: RestRequest) => {
    const { refused, webhook } = named(req);
    if (refused) return refused;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fields = ["name", "avatar", "channel_id"];
    const other = Object.keys(body).find((key) => !fields.includes(key));
    if (other) return rest.gap(`PATCH webhook ${other}`);
    const badName = "name" in body ? nameError(body.name) : undefined;
    if (badName) return badName;
    let target: APIChannel | undefined;
    if ("channel_id" in body && !req.params.token) {
      target = state.channels.get(body.channel_id as string);
      if (
        !target ||
        !("guild_id" in target) ||
        target.guild_id !== webhook.guildId ||
        !takesWebhooks(target)
      )
        return respond.unknownChannel();
      const denied = canManage(target);
      if (denied) return denied;
    }
    const before = webhookFacts(webhook);
    if ("name" in body) webhook.name = body.name as string;
    const picture = pictureFrom(body.avatar);
    if (picture.hash !== undefined) webhook.avatar = picture.hash;
    if (target && target.id !== webhook.channelId) {
      announce(webhook);
      webhook.channelId = target.id;
    }
    announce(webhook);
    audit(req, AuditLogEvent.WebhookUpdate, webhook, {
      before,
      after: webhookFacts(webhook),
    });
    return respond.json(payload(webhook, !req.params.token));
  };
  rest.route(
    "PATCH",
    "/webhooks/:webhookId",
    authed((req) => {
      const webhook = state.webhooks.get(req.params.webhookId!);
      const denied =
        webhook && canManage(state.requireChannel(webhook.channelId));
      return denied || modify(req);
    }),
  );
  rest.route("PATCH", "/webhooks/:webhookId/:token", (req) =>
    isApp(req) ? undefined : modify(req),
  );

  const remove = (req: RestRequest) => {
    const { refused, webhook } = named(req);
    if (refused) return refused;
    state.webhooks.delete(webhook.id);
    announce(webhook);
    audit(req, AuditLogEvent.WebhookDelete, webhook, {
      before: webhookFacts(webhook),
    });
    return respond.noContent();
  };
  rest.route(
    "DELETE",
    "/webhooks/:webhookId",
    authed((req) => {
      const webhook = state.webhooks.get(req.params.webhookId!);
      const denied =
        webhook && canManage(state.requireChannel(webhook.channelId));
      return denied || remove(req);
    }),
  );
  rest.route("DELETE", "/webhooks/:webhookId/:token", (req) =>
    isApp(req) ? undefined : remove(req),
  );

  // 400 here, where a Route on the channel answers 404 (test guild, 2026-12-27).
  const unknownThread = () => respond.error(400, 10003, "Unknown Channel");
  /** The thread of the webhook's channel that `thread_id` names. */
  const threadOf = (req: RestRequest, webhook: WebhookRecord) => {
    const thread = state.channels.get(req.query.get("thread_id")!);
    return thread &&
      "parent_id" in thread &&
      "thread_metadata" in thread &&
      thread.parent_id === webhook.channelId
      ? thread
      : undefined;
  };

  /** Who a webhook's message is from: the webhook, under the name and picture the message gives. */
  const authorOf = (
    webhook: WebhookRecord,
    {
      username,
      avatar_url: avatar,
    }: { username?: string; avatar_url?: string },
  ): APIUser => ({
    id: webhook.id,
    username: username ?? webhook.name,
    discriminator: "0000",
    global_name: null,
    // Discord copies the picture and names it by a hash. The test guild's first answer with a new
    // one still had null, and every message after it the hash.
    avatar: avatar
      ? createHash("md5").update(avatar).digest("hex")
      : (webhook.avatar ?? null),
    bot: true,
  });

  // Execute Webhook: the message's author is the webhook, with webhook_id. `wait=true` answers the
  // message, and so does one with a file ("Treated as `true` when the request includes file
  // attachments"), otherwise 204. `thread_id` is a thread of the webhook's channel, which a message opens again;
  // `thread_name` and `applied_tags` start a post in a forum. The codes are RESTJSONErrorCodes' (220001-220003).
  const execute = (req: RestRequest) => {
    if (isApp(req)) return undefined;
    const { refused, webhook } = named(req);
    if (refused) return refused;
    const parent = state.requireChannel(webhook.channelId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { thread_name: name, applied_tags: tags = [], ...says } = body;
    const inForum = isForum(parent);
    const inThread = req.query.has("thread_id");
    const malformed = inThread
      ? formError(idProblems(["thread_id"], req.query.get("thread_id")))
      : undefined;
    if (malformed) return malformed;
    if (inForum && inThread && name)
      return respond.error(
        400,
        220002,
        "Webhooks posted to forum channels cannot have both a thread_name and thread_id",
      );
    if (inForum && !inThread && !name)
      return respond.error(
        400,
        220001,
        "Webhooks posted to forum channels must have a thread_name or thread_id",
      );
    if (!inForum && name)
      return respond.error(
        400,
        220003,
        "Webhooks can only create threads in forum channels",
      );
    const channel = inThread ? threadOf(req, webhook) : parent;
    if (!channel) return unknownThread();
    if (!isForum && !state.messages.has(channel.id))
      return rest.gap("executing a webhook in a channel without messages");
    const badName = name ? threadNameError(name, "thread_name") : undefined;
    if (badName) return badName;
    const { answer, post } = newMessage(mock, {
      route: "webhook",
      channel,
      senderId: webhook.creatorId,
      body: says,
      files: req.files,
    });
    if (answer) return answer;
    if ("thread_metadata" in channel && channel.thread_metadata?.archived)
      unarchive(mock, channel);
    const started = name
      ? openPost(mock, {
          forum: parent,
          name: name as string,
          ownerId: webhook.id,
          // The test guild took a tag the forum doesn't have (2026-12-27). That it drops it is inferred.
          appliedTags: (tags as string[]).filter(
            (id) =>
              "available_tags" in parent &&
              parent.available_tags.some((tag) => tag.id === id),
          ),
        })
      : undefined;
    const message = post({
      ...(started ? { id: started.id, channelId: started.id } : {}),
      webhookId: webhook.id,
      author: authorOf(webhook, body),
      // A message from a webhook an app created carries the app's id (contract run 48617148198).
      applicationId:
        webhook.creatorId === bot ? state.applicationId : undefined,
    });
    return req.query.get("wait") === "true" || req.files.length
      ? respond.json(message)
      : respond.noContent();
  };
  rest.route("POST", "/webhooks/:webhookId/:token", execute);

  // Execute Slack-Compatible Webhook: a page that says "ok", with or without `wait` (test guild,
  // 2026-12-31). discord.js reads only JSON, so its sendSlackMessage resolves to false on Discord too.
  rest.route("POST", "/webhooks/:webhookId/:token/slack", (req) => {
    if (isApp(req)) return undefined;
    const { refused: unknown } = named(req);
    if (unknown) return unknown;
    const { refused, body } = fromSlack(req.body);
    if (refused) return refused;
    const answer = execute({ ...req, body });
    if (!answer) return answer;
    const { code } = (answer.body ?? {}) as { code?: number };
    // Its problems would name the fields of the message this became, not of the one sent.
    if (code === 50035) return rest.gap("a Slack message past a limit");
    if (answer.status >= 400) return answer;
    return {
      status: 200,
      file: {
        data: new TextEncoder().encode("ok"),
        contentType: "text/html; charset=utf-8",
      },
    };
  });

  // Get, Edit and Delete Webhook Message (docs.discord.food/resources/webhook): a message this
  // webhook sent, else 10008 Unknown Message (test guild, 2026-12-29). One in a thread needs its `thread_id`, and an
  // archived thread's can still be edited (test guild, 2026-12-27).
  const sentBy = (req: RestRequest) => {
    const { refused, webhook } = named(req);
    if (refused) return { refused };
    const channel = req.query.has("thread_id")
      ? threadOf(req, webhook)
      : state.requireChannel(webhook.channelId);
    if (!channel) return { refused: unknownThread() };
    const message = state.messages
      .get(channel.id)
      ?.find(
        (m) => m.id === req.params.messageId && m.webhook_id === webhook.id,
      );
    return message
      ? { webhook, message }
      : { refused: respond.unknownMessage() };
  };
  rest.route(
    "GET",
    "/webhooks/:webhookId/:token/messages/:messageId",
    (req) => {
      if (isApp(req)) return undefined;
      const { refused, message } = sentBy(req);
      return refused ?? respond.json(message);
    },
  );
  rest.route(
    "PATCH",
    "/webhooks/:webhookId/:token/messages/:messageId",
    (req) => {
      if (isApp(req)) return undefined;
      const { refused, webhook, message } = sentBy(req);
      if (refused) return refused;
      const { answer, apply } = messageEdit(mock, {
        route: "webhook",
        message,
        senderId: webhook.creatorId,
        body: req.body,
        files: req.files,
      });
      return answer ?? respond.json(apply());
    },
  );
  rest.route(
    "DELETE",
    "/webhooks/:webhookId/:token/messages/:messageId",
    (req) => {
      if (isApp(req)) return undefined;
      const { refused, message } = sentBy(req);
      if (refused) return refused;
      mock.deleteMessage(message);
      return respond.noContent();
    },
  );

  // Follow Channel (docs.discord.food/resources/channel#follow-channel): an announcement channel's
  // posts go to `webhook_channel_id` through a new channel follower webhook. Needs MANAGE_WEBHOOKS
  // in the target; returns the followed channel object { channel_id, webhook_id } and fires
  // WEBHOOKS_UPDATE for the target. The webhook takes the source channel's name, and following a
  // channel that isn't an announcement channel answers 50024 (RESTJSONErrorCodes
  // CannotExecuteActionOnThisChannelType); both are inferred, not checked. The permission comes before
  // the channel's type (test guild, 2026-12-29).
  rest.route(
    "POST",
    "/channels/:channelId/followers",
    authed((req) => {
      const source = state.channels.get(req.params.channelId!);
      if (!source) return respond.unknownChannel();
      const body = (req.body ?? {}) as { webhook_channel_id?: string };
      const target = body.webhook_channel_id
        ? state.channels.get(body.webhook_channel_id)
        : undefined;
      if (!target) return respond.unknownChannel();
      if (!("guild_id" in target) || !target.guild_id)
        return rest.gap("following into a DM channel");
      const denied = canManage(target);
      if (denied) return denied;
      if (source.type !== ChannelType.GuildAnnouncement)
        return respond.wrongChannelType();
      const webhook: WebhookRecord = {
        id: snowflake(),
        guildId: target.guild_id,
        channelId: target.id,
        creatorId: bot,
        name: source.name ?? "announcements",
        sourceChannelId: source.id,
      };
      addWebhook(mock, webhook, { id: bot, reason: reasonOf(req) });
      return respond.json({ channel_id: source.id, webhook_id: webhook.id });
    }),
  );

  // Crosspost Message (docs.discord.food/resources/message#crosspost-message): SEND_MESSAGES for
  // the bot's own message, MANAGE_MESSAGES as well for anyone else's. Sets CROSSPOSTED (1 << 0),
  // fires MESSAGE_UPDATE, and each following channel gets a copy flagged IS_CROSSPOST (1 << 1)
  // with a message_reference to the original (resources/message#message-flags,
  // #message-reference-object). A second crosspost is 40033 (RESTJSONErrorCodes
  // ThisMessageWasAlreadyCrossposted); a channel that isn't an announcement channel is 50001
  // (test guild, 2026-12-29). The copy's author being the follower webhook named after the source is inferred, and so
  // are its files, stickers and components being the original's. Without SEND_MESSAGES or
  // READ_MESSAGE_HISTORY it's 50001 too.
  rest.route(
    "POST",
    "/channels/:channelId/messages/:messageId/crosspost",
    authed((req) => {
      const channel = state.channels.get(req.params.channelId!);
      if (!channel) return respond.unknownChannel();
      const message = state.messages
        .get(channel.id)
        ?.find((m) => m.id === req.params.messageId);
      if (!message) return respond.unknownMessage();
      if (
        mock.checkBotPerms(
          channel,
          Permission.SendMessages | Permission.ReadMessageHistory,
        ) ||
        channel.type !== ChannelType.GuildAnnouncement
      )
        return respond.missingAccess();
      const denied =
        message.author.id !== bot &&
        mock.checkBotPerms(channel, Permission.ManageMessages);
      if (denied) return denied;
      if ((message.flags ?? 0) & MessageFlags.Crossposted)
        return respond.error(
          400,
          40033,
          "This message has already been crossposted.",
        );
      const updated = state.updateMessage(channel.id, message.id, {
        flags: (message.flags ?? 0) | MessageFlags.Crossposted,
        // As for an edit of its flags alone (inferred).
        edited_timestamp: message.edited_timestamp,
      });
      gateway.dispatchMessage("MESSAGE_UPDATE", updated);
      for (const follower of state.webhooks.values()) {
        if (follower.sourceChannelId !== channel.id) continue;
        const { files, embeds } = state.parts.get(message.id)!;
        const copy = state.createMessage({
          channelId: follower.channelId,
          authorId: bot,
          author: authorOf(follower, {}),
          content: message.content,
          embeds,
          files: copiesOf(files),
          components: message.components,
          stickers: message.sticker_items,
          webhookId: follower.id,
          flags:
            MessageFlags.IsCrosspost |
            ((message.flags ?? 0) & MessageFlags.IsComponentsV2),
        });
        copy.message_reference = {
          type: 0,
          message_id: message.id,
          channel_id: channel.id,
          guild_id: channel.guild_id,
        };
        gateway.dispatchMessage("MESSAGE_CREATE", copy);
      }
      return respond.json(updated);
    }),
  );
}
