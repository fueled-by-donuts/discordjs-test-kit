import { idOf, text } from "./access-scenarios.js";
import { QUIET, reachOf, withFiles } from "./message-scenarios.js";
import { PNG, requester, value, type Observation } from "./scenarios.js";
import type { Target } from "./targets.js";

const CHANNEL = /^contract-admin-\d+$/;
const NAME = "contract";
const NAMES = ["contract", "contract edited"];

interface Named {
  id: string;
  name: string;
}

/**
 * What only a bot with moderation permissions can do: pins, webhooks, AutoMod, templates, the widget, and
 * the refusals for bans. Nothing here touches a member: a ban, kick or prune that succeeds would
 * hit a real account in the test guild, so those stay on their error paths or read-only.
 */
export async function runAdminScenarios(
  target: Target,
): Promise<Record<string, Observation>> {
  const call = requester(target);
  const guild = `/guilds/${target.guildId}`;
  const list = async <T>(path: string): Promise<T[]> => {
    const { body } = await call("GET", path);
    return Array.isArray(body) ? (body as T[]) : [];
  };
  // A stopped run leaves its channel (and the webhooks and pins in it), its AutoMod rule or its
  // template behind; sweep them before and after.
  const sweep = async () => {
    for (const c of await list<Named>(`${guild}/channels`))
      if (CHANNEL.test(c.name)) await call("DELETE", `/channels/${c.id}`);
    for (const r of await list<Named>(`${guild}/auto-moderation/rules`))
      if (NAMES.includes(r.name))
        await call("DELETE", `${guild}/auto-moderation/rules/${r.id}`);
    for (const t of await list<{ code: string; name: string }>(
      `${guild}/templates`,
    ))
      if (NAMES.includes(t.name))
        await call("DELETE", `${guild}/templates/${t.code}`);
  };

  const out: Record<string, Observation> = {};
  await sweep();
  const created = await call("POST", `${guild}/channels`, {
    name: `contract-admin-${Date.now()}`,
    type: 0,
  });
  const channelId = (created.body as { id?: string } | null)?.id;
  if (!channelId) return { createChannel: created };
  const channel = `/channels/${channelId}`;

  try {
    const sent = await call("POST", `${channel}/messages`, {
      content: "contract admin",
    });
    const messageId = (sent.body as { id?: string } | null)?.id;
    if (messageId) {
      const since = target.dispatches.length;
      out.pinMessage = await call(
        "PUT",
        `${channel}/messages/pins/${messageId}`,
      );
      await new Promise((r) => setTimeout(r, 1_000));
      out.pinnedNotices = value(
        target.dispatches
          .slice(since)
          .filter(
            ({ t, d }) =>
              t === "MESSAGE_CREATE" && (d as { type: number }).type === 6,
          ).length,
      );
      out.listPins = await call("GET", `${channel}/messages/pins`);
      out.unpinMessage = await call(
        "DELETE",
        `${channel}/messages/pins/${messageId}`,
      );
      out.pinMessageLegacy = await call("PUT", `${channel}/pins/${messageId}`);
      out.unpinMessageLegacy = await call(
        "DELETE",
        `${channel}/pins/${messageId}`,
      );
    }

    // Moving the channel into a category and syncing its overwrites: "Setting `lock_permissions`
    // additionally requires `MANAGE_ROLES`" (Modify Guild Channel Positions), which this bot
    // lacks. Modify Channel doesn't document the field, but discord.js's setParent sends it there.
    // The plain move last, so the refusals are about lock_permissions alone.
    const category = await call("POST", `${guild}/channels`, {
      name: `contract-admin-${Date.now()}`,
      type: 4,
    });
    const categoryId = (category.body as { id?: string } | null)?.id;
    if (categoryId) {
      out.lockPermissionsByPosition = await call("PATCH", `${guild}/channels`, [
        { id: channelId, parent_id: categoryId, lock_permissions: true },
      ]);
      out.lockPermissionsByEdit = await call("PATCH", channel, {
        parent_id: categoryId,
        lock_permissions: true,
      });
      out.moveIntoCategory = await call("PATCH", `${guild}/channels`, [
        { id: channelId, parent_id: categoryId },
      ]);
    }

    // Webhooks: one deleted with the bot's token, one with its own.
    out.createWebhook = await call("POST", `${channel}/webhooks`, {
      name: NAME,
    });
    const hook = out.createWebhook.body as { id?: string; token?: string };
    if (hook?.id && hook.token) {
      const byToken = `/webhooks/${hook.id}/${hook.token}`;
      out.listChannelWebhooks = await call("GET", `${channel}/webhooks`);
      out.listGuildWebhooks = await call("GET", `${guild}/webhooks`);
      out.getWebhook = await call("GET", `/webhooks/${hook.id}`);
      out.getWebhookWithToken = await call("GET", byToken);
      out.editWebhook = await call("PATCH", `/webhooks/${hook.id}`, {
        name: "contract edited",
      });
      out.editWebhookWithToken = await call("PATCH", byToken, { name: NAME });
      out.executeWebhook = await call("POST", `${byToken}?wait=true`, {
        content: "contract webhook",
      });
      const posted = (out.executeWebhook.body as { id?: string } | null)?.id;
      if (posted) {
        out.getWebhookMessage = await call(
          "GET",
          `${byToken}/messages/${posted}`,
        );
        out.editWebhookMessage = await call(
          "PATCH",
          `${byToken}/messages/${posted}`,
          { content: "contract webhook, edited" },
        );
        out.deleteWebhookMessage = await call(
          "DELETE",
          `${byToken}/messages/${posted}`,
        );
      }
      // What a webhook writes: who it pings, a file, which it answers with the message even without
      // `wait`, and a name it can't take.
      const send = (body: object) => call("POST", `${byToken}?wait=true`, body);
      const ping = { content: `<@${target.botId}>`, flags: QUIET };
      out.webhookPingReach = reachOf(await send(ping));
      out.webhookPingNobodyReach = reachOf(
        await send({ ...ping, allowed_mentions: { parse: [] } }),
      );
      out.webhookFile = await call("POST", byToken, withFiles({}, ["a.txt"]));
      out.webhookNothing = await send({});
      out.webhookRefusedName = await send({ ...ping, username: "clyde" });
      // Its picture: kept, on what it writes, and gone after a broken one or null.
      const pictured = async (avatar: unknown) => {
        const answer = await call("PATCH", byToken, { avatar });
        const kept = (answer.body as { avatar?: string | null } | null)?.avatar;
        return { answer, kept: value(!!kept), hash: kept };
      };
      const withPicture = await pictured(PNG);
      out.webhookAvatar = withPicture.answer;
      out.webhookAvatarKept = withPicture.kept;
      const wrote = (await send({ content: "x" })).body as {
        author?: { avatar?: string | null };
      } | null;
      out.webhookAvatarOnMessage = value(
        wrote?.author?.avatar === withPicture.hash,
      );
      const broken = await pictured("data:image/jpg;base64,cG5n");
      out.webhookAvatarBroken = broken.answer;
      out.webhookAvatarBrokenKept = broken.kept;
      out.webhookAvatarRemoved = (await pictured(null)).kept;
      out.deleteWebhook = await call("DELETE", `/webhooks/${hook.id}`);
    }
    const second = await call("POST", `${channel}/webhooks`, { name: NAME });
    const other = second.body as { id?: string; token?: string };
    if (other?.id && other.token)
      out.deleteWebhookWithToken = await call(
        "DELETE",
        `/webhooks/${other.id}/${other.token}`,
      );

    const noRule = `${guild}/auto-moderation/rules/1`;
    out.unknownAutoModRule = await call("GET", noRule);
    out.editUnknownAutoModRule = await call("PATCH", noRule, { name: NAME });
    out.deleteUnknownAutoModRule = await call("DELETE", noRule);
    // AutoMod: a disabled keyword rule nobody can trip.
    out.createAutomodRule = await call(
      "POST",
      `${guild}/auto-moderation/rules`,
      {
        name: NAME,
        event_type: 1,
        trigger_type: 1,
        trigger_metadata: { keyword_filter: ["contractnope"] },
        // discord.js always sends an action's metadata, if empty.
        actions: [{ type: 1, metadata: {} }],
        enabled: false,
      },
    );
    const ruleId = (out.createAutomodRule.body as { id?: string } | null)?.id;
    if (ruleId) {
      const rule = `${guild}/auto-moderation/rules/${ruleId}`;
      out.listAutomodRules = await call(
        "GET",
        `${guild}/auto-moderation/rules`,
      );
      out.getAutomodRule = await call("GET", rule);
      out.editAutomodRule = await call("PATCH", rule, {
        name: "contract edited",
      });
      out.deleteAutomodRule = await call("DELETE", rule);
    }

    // Templates.
    out.createTemplate = await call("POST", `${guild}/templates`, {
      name: NAME,
    });
    const code = (out.createTemplate.body as { code?: string } | null)?.code;
    if (code) {
      out.listTemplates = await call("GET", `${guild}/templates`);
      out.syncTemplate = await call("PUT", `${guild}/templates/${code}`);
      out.editTemplate = await call("PATCH", `${guild}/templates/${code}`, {
        name: "contract edited",
      });
      out.deleteTemplate = await call("DELETE", `${guild}/templates/${code}`);
    }

    // The widget settings, written back as they were.
    out.getWidgetSettings = await call("GET", `${guild}/widget`);
    const widget = out.getWidgetSettings.body as {
      enabled?: boolean;
      channel_id?: string | null;
    };
    if (out.getWidgetSettings.status === 200)
      out.editWidgetSettings = await call("PATCH", `${guild}/widget`, {
        enabled: widget.enabled,
        channel_id: widget.channel_id,
      });

    // Members stay untouched: the ban list, an unknown ban, banning the owner (always refused),
    // and the prune count without pruning.
    out.listBans = await call("GET", `${guild}/bans`);
    out.unknownBan = await call("GET", `${guild}/bans/1`);
    const ownerId = (
      (await call("GET", guild)).body as { owner_id?: string } | null
    )?.owner_id;
    if (ownerId) {
      out.banOwner = await call("PUT", `${guild}/bans/${ownerId}`, {});
      out.bulkBanOwner = await call("POST", `${guild}/bulk-ban`, {
        user_ids: [ownerId],
      });
    }
    out.pruneCount = await call("GET", `${guild}/prune?days=30`);

    // A voice channel made as asked, then edited. This bot can't manage roles.
    const make = (fields: object) =>
      call("POST", `${guild}/channels`, {
        name: `contract-admin-${Date.now()}`,
        ...fields,
      });
    const fieldOf = ({ body }: Observation, field: string) =>
      value(Number((body as Record<string, unknown>)[field] ?? -1));
    out.voiceCreate = await make({
      type: 2,
      position: 40,
      user_limit: 5,
      bitrate: 32_000,
      rtc_region: "brazil",
      video_quality_mode: 2,
    });
    out.voicePosition = fieldOf(out.voiceCreate, "position");
    out.voiceVideoQuality = fieldOf(out.voiceCreate, "video_quality_mode");
    const room = `/channels/${(out.voiceCreate.body as { id: string }).id}`;
    out.voiceEdit = await call("PATCH", room, {
      user_limit: 0,
      bitrate: 64_000,
      rtc_region: null,
      video_quality_mode: 1,
      position: 41,
    });
    out.voiceEditedPosition = fieldOf(out.voiceEdit, "position");
    out.voiceEditedVideoQuality = fieldOf(out.voiceEdit, "video_quality_mode");
    out.voiceLimitTooHigh = await call("PATCH", room, { user_limit: 100 });
    out.voiceBitrateTooLow = await call("PATCH", room, { bitrate: 100 });
    out.voiceBitrateTooHigh = await call("PATCH", room, { bitrate: 1_000_000 });
    out.voiceQualityUnknown = await call("PATCH", room, {
      video_quality_mode: 3,
    });
    out.voiceRegionUnknown = await call("PATCH", room, { rtc_region: "moon" });
    out.voiceNullLimit = await call("PATCH", room, { user_limit: null });
    out.positionBelowZero = await make({ position: -1 });
    out.textWithVoiceFields = await make({ user_limit: 5, bitrate: 32_000 });
    out.textUserLimit = fieldOf(out.textWithVoiceFields, "user_limit");
    out.moveBelowZero = await call("PATCH", `${guild}/channels`, [
      { id: channelId, position: -1 },
    ]);
    // Overwrites on a new channel, without Manage Roles: held bits, and the one only an admin sets.
    const withOverwrite = (deny: string) =>
      make({
        permission_overwrites: [
          { id: target.guildId, type: 0, allow: "0", deny },
        ],
      });
    out.createDenyingSend = await withOverwrite("2048");
    out.createDenyingManageRoles = await withOverwrite("268435456");

    // A thread's settings, with Manage Threads. The post goes with its forum.
    const edit = (id: string, fields: object) =>
      call("PATCH", `/channels/${id}`, fields);
    const secret = (
      await call("POST", `${channel}/threads`, { name: NAME, type: 12 })
    ).body as { id: string };
    out.threadSlowmode = await edit(secret.id, { rate_limit_per_user: 5 });
    out.privateThreadInvitable = await edit(secret.id, { invitable: false });
    const forum = (
      await call("POST", `${guild}/channels`, {
        name: `contract-admin-${Date.now()}`,
        type: 15,
      })
    ).body as { id: string };
    const post = (
      await call("POST", `/channels/${forum.id}/threads`, {
        name: NAME,
        message: { content: "contract admin", flags: QUIET },
      })
    ).body as { id: string };
    const flagsOf = ({ body }: Observation) =>
      value(Number((body as { flags?: number }).flags ?? 0));
    out.pinPost = await edit(post.id, { flags: 2 });
    out.pinPostFlags = flagsOf(out.pinPost);
    out.archivePinnedPost = await edit(post.id, { archived: true });
    out.archivePinnedPostFlags = flagsOf(out.archivePinnedPost);
    out.reopenPostPinned = await edit(post.id, { archived: false, flags: 2 });
    out.reopenPostPinnedFlags = flagsOf(out.reopenPostPinned);

    // A webhook writes in its channel's threads. `answered` is a send's status, `sent` its message.
    const hookIn = async (id: string) => {
      const { body } = await call("POST", `/channels/${id}/webhooks`, {
        name: NAME,
      });
      const { id: webhook, token } = body as { id: string; token: string };
      return { id: webhook, path: `/webhooks/${webhook}/${token}` };
    };
    const sentTo = ({ body }: Observation) =>
      body as { id: string; channel_id: string };
    const inChannel = await hookIn(channelId);
    const open = (
      await call("POST", `${channel}/threads`, { name: NAME, type: 11 })
    ).body as { id: string };
    const into = (thread: string, content = "x") =>
      call("POST", `${inChannel.path}?wait=true&thread_id=${thread}`, {
        content,
      });
    const isArchived = async (id: string) =>
      value(
        (
          (await call("GET", `/channels/${id}`)).body as {
            thread_metadata: { archived: boolean };
          }
        ).thread_metadata.archived,
      );
    out.hookThread = await into(open.id);
    out.hookThreadIsThere = value(
      sentTo(out.hookThread).channel_id === open.id,
    );
    const said = `${inChannel.path}/messages/${sentTo(out.hookThread).id}`;
    const inThread = `${said}?thread_id=${open.id}`;
    out.hookThreadGetWithout = await call("GET", said);
    out.hookThreadGet = await call("GET", inThread);
    out.hookThreadEditWithout = await call("PATCH", said, { content: "y" });
    out.hookThreadEdit = await call("PATCH", inThread, { content: "y" });
    out.hookPrivateThread = await into(secret.id);
    out.hookOtherThread = await into(post.id);
    out.hookNoThread = await into("1");
    out.hookThreadNameInText = await call(
      "POST",
      `${inChannel.path}?wait=true`,
      {
        content: "x",
        thread_name: NAME,
      },
    );
    await edit(open.id, { archived: true });
    out.hookArchivedEdit = await call("PATCH", inThread, { content: "z" });
    const more = sentTo(await into(open.id)).id;
    await edit(open.id, { archived: true });
    out.hookArchivedDelete = await call(
      "DELETE",
      `${inChannel.path}/messages/${more}?thread_id=${open.id}`,
    );
    out.hookArchivedSend = await into(open.id);
    out.hookArchivedAfter = await isArchived(open.id);
    await edit(open.id, { locked: true });
    out.hookLockedSend = await into(open.id);
    await edit(open.id, { archived: true });
    out.hookLockedArchivedSend = await into(open.id);
    out.hookLockedArchivedAfter = await isArchived(open.id);
    await edit(open.id, { archived: false, locked: false });
    out.hookThreadDeleteWithout = await call("DELETE", said);
    out.hookThreadDelete = await call("DELETE", inThread);

    // In a forum it starts a post, or writes in one.
    const poster = await hookIn(forum.id);
    const start = (body: object, query = "") =>
      call("POST", `${poster.path}?wait=true${query}`, {
        content: "x",
        ...body,
      });
    out.hookForumNothing = await start({});
    const from = target.dispatches.length;
    out.hookForumPost = await start({ thread_name: NAME });
    const posted = sentTo(out.hookForumPost);
    out.hookForumPostStarts = value(posted.id === posted.channel_id);
    const opened = (await call("GET", `/channels/${posted.channel_id}`))
      .body as { owner_id: string; member_count: number };
    out.hookForumPostOwner = value(opened.owner_id === poster.id);
    out.hookForumPostMembers = value(opened.member_count);
    await new Promise((r) => setTimeout(r, 1_000));
    // 1 for THREAD_CREATE, 2 for MESSAGE_CREATE, in the order they came.
    out.hookForumPostEvents = value(
      Number(
        target.dispatches
          .slice(from)
          .map(({ t }) =>
            t === "THREAD_CREATE" ? "1" : t === "MESSAGE_CREATE" ? "2" : "",
          )
          .join(""),
      ),
    );
    out.hookForumReply = await start({}, `&thread_id=${posted.channel_id}`);
    out.hookForumBoth = await start(
      { thread_name: NAME },
      `&thread_id=${posted.channel_id}`,
    );
    out.hookForumLongName = await start({ thread_name: "x".repeat(101) });
    out.hookForumBadTag = await start({
      thread_name: NAME,
      applied_tags: ["1"],
    });
    // A post someone else started: this bot can't manage threads.
    const theirs = `/channels/${posted.channel_id}`;
    out.othersThreadSame = await call("PATCH", theirs, {
      archived: false,
      locked: false,
      flags: 0,
    });
    out.othersThreadRename = await call("PATCH", theirs, { name: "mine now" });
    out.othersThreadArchive = await call("PATCH", theirs, { archived: true });
    out.othersThreadLock = await call("PATCH", theirs, { locked: true });
    out.othersThreadDuration = await call("PATCH", theirs, {
      auto_archive_duration: 60,
    });
    out.othersThreadDelete = await call("DELETE", theirs);
    await call("DELETE", `/channels/${forum.id}`);

    // Pins this bot may make, but for the channel: one whose history it can't read, and a voice channel.
    const pinsIn = async (made: Observation) => {
      const id = idOf(made);
      const sentId = idOf(await call("POST", `/channels/${id}/messages`, text));
      const pin = `/channels/${id}/messages/pins/${sentId}`;
      return {
        pinned: await call("PUT", pin),
        unpinned: await call("DELETE", pin),
      };
    };
    const unread = await pinsIn(
      await make({
        permission_overwrites: [
          { id: target.botId, type: 1, allow: "0", deny: "65536" },
        ],
      }),
    );
    out.noHistoryPin = unread.pinned;
    out.noHistoryUnpin = unread.unpinned;
    const inVoice = await pinsIn(await make({ type: 2 }));
    out.voicePin = inVoice.pinned;
    out.voiceUnpin = inVoice.unpinned;

    // Refused either way: nobody times out or renames the owner. Which of the two comes first?
    const owner = `${guild}/members/${ownerId}`;
    out.timeoutOwnerTooLong = await call("PATCH", owner, {
      communication_disabled_until: new Date(
        Date.now() + 29 * 24 * 60 * 60 * 1000,
      ).toISOString(),
    });
    out.nickOwnerTooLong = await call("PATCH", owner, { nick: "x".repeat(33) });
  } finally {
    out.deleteChannel = await call("DELETE", channel);
    await sweep();
  }
  return out;
}
