import type { APIChannel, APIMessage, APIRole } from "discord-api-types/v10";
import { QUIET } from "./message-scenarios.js";
import { PNG, requester, value, type Observation } from "./scenarios.js";
import type { Target } from "./targets.js";

const ADD_REACTIONS = 1n << 6n;
const CONNECT = 1n << 20n;
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
const EMBED_LINKS = 1n << 14n;
const SEND_MESSAGES_IN_THREADS = 1n << 38n;
/** Without it the bot can't see the channel under test, so a stopped run needs it back to clean up. */
const ROLE = "contract access";
const CHANNEL = /^contract-access/;

/** Dispatches as a step to compare: how many kinds came (Discord repeats some), and each one's shape. */
const tell = (dispatches: Target["dispatches"]): Observation => {
  const body = Object.fromEntries(dispatches.map(({ t, d }) => [t, d]));
  return { status: Object.keys(body).length, body };
};
const sumDenied = (overwrites: Overwrite[]) =>
  overwrites.reduce((sum, { deny }) => sum + Number(deny), 0);

type Overwrite = { id: string; type: number; allow: string; deny: string };
export const idOf = ({ body }: Observation) => (body as { id: string }).id;
const embed = { flags: QUIET, embeds: [{ title: "contract" }] };
export const text = { flags: QUIET, content: "contract" };

/**
 * What a bot can do as a channel's permissions change under it: a channel it stops and starts seeing,
 * threads, embeds, a category's permissions, and what the server writes in a channel by itself.
 */
export async function runAccessScenarios(
  target: Target,
): Promise<Record<string, Observation>> {
  const call = requester(target);
  const out: Record<string, Observation> = {};
  const guild = `/guilds/${target.guildId}`;
  const bot = target.botId;
  const settle = () =>
    new Promise((r) => setTimeout(r, target.name === "mock" ? 100 : 1_000));

  const sweep = async () => {
    const roles = (await call("GET", `${guild}/roles`)).body as APIRole[];
    const left = roles.filter(({ name }) => name === ROLE);
    for (const { id } of left)
      await call("PUT", `${guild}/members/${bot}/roles/${id}`);
    const channels = (await call("GET", `${guild}/channels`)).body as {
      id: string;
      name: string;
    }[];
    for (const { id, name } of channels)
      if (CHANNEL.test(name)) await call("DELETE", `/channels/${id}`);
    for (const { id } of left) await call("DELETE", `${guild}/roles/${id}`);
  };
  const makeChannel = (fields: object) =>
    call("POST", `${guild}/channels`, {
      name: `contract-access-${Date.now()}`,
      type: 0,
      ...fields,
    });
  /** What the Gateway sends while `step` runs. */
  const heard = async (step: () => Promise<unknown>) => {
    await settle();
    const since = target.dispatches.length;
    await step();
    await settle();
    return target.dispatches.slice(since);
  };

  await sweep();
  try {
    const role = (await call("POST", `${guild}/roles`, { name: ROLE }))
      .body as APIRole;
    const holds = (method: "PUT" | "DELETE") =>
      call(method, `${guild}/members/${bot}/roles/${role.id}`);
    await holds("PUT");

    // Seen through a role alone, so the bot can stop seeing it and come back.
    const everyone = {
      id: target.guildId,
      type: 0,
      allow: "0",
      deny: String(VIEW_CHANNEL),
    };
    const channelId = idOf(
      await makeChannel({
        topic: "contract",
        permission_overwrites: [
          everyone,
          { id: role.id, type: 0, allow: String(VIEW_CHANNEL), deny: "0" },
        ],
      }),
    );
    const channel = `/channels/${channelId}`;
    const messages = `${channel}/messages`;
    const deny = (denied: bigint) =>
      call("PUT", `${channel}/permissions/${bot}`, {
        type: 1,
        allow: "0",
        deny: String(denied),
      });
    const sentId = idOf(await call("POST", messages, text));
    const sent = `${messages}/${sentId}`;

    // Embeds and edits without the permission to post them.
    await deny(EMBED_LINKS);
    out.embedWithoutEmbedLinks = await call("POST", messages, embed);
    out.textWithEmbedWithoutEmbedLinks = await call("POST", messages, {
      ...embed,
      content: "contract",
    });
    out.editEmbedWithoutEmbedLinks = await call("PATCH", sent, {
      embeds: embed.embeds,
    });
    await deny(SEND_MESSAGES);
    out.editWithoutSendMessages = await call("PATCH", sent, {
      content: "edited",
    });
    await deny(0n);

    // Threads.
    let thread!: Observation;
    const started = await heard(async () => {
      thread = await call("POST", `${channel}/threads`, {
        name: "contract",
        type: 11,
      });
    });
    out.threadStartedEvents = tell(started);
    const threadId = idOf(thread);
    const inThread = `/channels/${threadId}/messages`;
    const threadSentId = idOf(await call("POST", inThread, text));
    const threadSent = `${inThread}/${threadSentId}`;
    await deny(SEND_MESSAGES);
    out.threadSendWithoutSendMessages = await call("POST", inThread, text);
    out.threadEmbedWithoutSendMessages = await call("POST", inThread, embed);
    await deny(SEND_MESSAGES_IN_THREADS);
    out.threadSendWithoutSendInThreads = await call("POST", inThread, text);
    out.threadTypingWithoutSendInThreads = await call(
      "POST",
      `/channels/${threadId}/typing`,
    );
    out.threadRenameWithoutSendInThreads = await call(
      "PATCH",
      `/channels/${threadId}`,
      { name: "contract, renamed" },
    );
    out.threadEditWithoutSendInThreads = await call("PATCH", threadSent, {
      content: "edited",
    });
    await deny(0n);
    out.threadRenamedEvents = tell(
      await heard(() =>
        call("PATCH", `/channels/${threadId}`, { name: "contract again" }),
      ),
    );
    await call("PATCH", `/channels/${threadId}`, { archived: true });
    const thumbsUp = encodeURIComponent("👍");
    out.archivedEdit = await call("PATCH", threadSent, { content: "again" });
    out.archivedReact = await call(
      "PUT",
      `${threadSent}/reactions/${thumbsUp}/@me`,
    );
    out.archivedTyping = await call("POST", `/channels/${threadId}/typing`);
    out.archivedDelete = await call("DELETE", threadSent);
    await deny(SEND_MESSAGES_IN_THREADS);
    out.unarchiveWithoutSendInThreads = await call(
      "PATCH",
      `/channels/${threadId}`,
      { archived: false },
    );
    await deny(SEND_MESSAGES);
    out.unarchiveWithoutSendMessages = await call(
      "PATCH",
      `/channels/${threadId}`,
      { archived: false },
    );
    await deny(0n);

    // A thread's other settings, by the bot that started it, which can't manage threads.
    const edit = (id: string, fields: object) =>
      call("PATCH", `/channels/${id}`, fields);
    await deny(0n);
    await edit(threadId, { archived: true });
    out.ownThreadReopenWithFlags = await edit(threadId, {
      archived: false,
      flags: 0,
    });
    out.ownThreadSameSettings = await edit(threadId, {
      flags: 0,
      rate_limit_per_user: null,
      locked: false,
    });
    out.ownThreadSlowmode = await edit(threadId, { rate_limit_per_user: 5 });
    out.ownThreadSlowmodeTooLong = await edit(threadId, {
      rate_limit_per_user: 21_601,
    });
    out.ownThreadLock = await edit(threadId, { locked: true });
    const locked = async () =>
      value(
        Number(
          (
            (await call("GET", `/channels/${threadId}`)).body as {
              thread_metadata: { locked: boolean };
            }
          ).thread_metadata.locked,
        ),
      );
    out.ownThreadLocked = await locked();
    // Not the name: Discord takes two new ones every ten minutes, and has had them above.
    out.ownLockedDuration = await edit(threadId, {
      auto_archive_duration: 1440,
    });
    out.ownLockedSend = await call("POST", inThread, text);
    out.ownLockedEdit = await call("PATCH", threadSent, { content: "locked" });
    out.ownLockedArchive = await edit(threadId, { archived: true });
    out.ownLockedReopen = await edit(threadId, { archived: false });
    out.ownThreadUnlock = await edit(threadId, { locked: false });
    out.ownThreadUnlocked = await locked();
    out.ownThreadReopenUnlock = await edit(threadId, {
      archived: false,
      locked: false,
    });
    // One locked and archived at once.
    const closed = (
      await call("POST", `/channels/${channelId}/threads`, {
        name: "contract closed",
        type: 11,
      })
    ).body as { id?: string } | null;
    const inClosed = `/channels/${closed?.id}/messages`;
    const posted = (await call("POST", inClosed, text)).body as {
      id?: string;
    } | null;
    out.ownThreadClose = await edit(`${closed?.id}`, {
      archived: true,
      locked: true,
    });
    out.ownClosedSend = await call("POST", inClosed, text);
    out.ownClosedEdit = await call("PATCH", `${inClosed}/${posted?.id}`, {
      content: "closed",
    });
    out.ownClosedReopen = await edit(`${closed?.id}`, { archived: false });
    out.publicThreadInvitable = await edit(threadId, { invitable: false });
    out.textThreadPin = await edit(threadId, { flags: 2 });
    const forum = idOf(await makeChannel({ type: 15 }));
    const postId = idOf(
      await call("POST", `/channels/${forum}/threads`, {
        name: "contract",
        message: text,
      }),
    );
    out.ownPostPin = await edit(postId, { flags: 2 });
    // The forum's own settings.
    const setTags = (...tags: object[]) =>
      edit(forum, { available_tags: tags });
    out.forumTags = await setTags(
      { name: "bug", emoji_name: "🐛" },
      { name: "solved", moderated: true },
    );
    out.forumTagTwice = await setTags({ name: "bug" }, { name: "bug" });
    out.forumTagNameless = await setTags({});
    out.forumTagLong = await setTags({ name: "x".repeat(51) });
    out.forumTagBadEmoji = await setTags({ name: "bug", emoji_name: "nope" });
    out.forumTagNoSuchEmoji = await setTags({ name: "bug", emoji_id: "1" });
    out.forumTooManyTags = await setTags(
      ...Array.from({ length: 21 }, (_, i) => ({ name: `tag ${i}` })),
    );
    out.forumSettings = await edit(forum, {
      flags: 16,
      topic: "x".repeat(4096),
      default_reaction_emoji: { emoji_name: "👍" },
      default_sort_order: 1,
      default_forum_layout: 2,
      default_thread_rate_limit_per_user: 5,
      default_auto_archive_duration: 60,
    });
    out.forumBadLayout = await edit(forum, { default_forum_layout: 7 });
    out.stageOutsideCommunity = await makeChannel({ type: 13 });

    // A private thread the bot left.
    const secret = idOf(
      await call("POST", `${channel}/threads`, { name: "secret", type: 12 }),
    );
    out.leavePrivateThread = await call(
      "DELETE",
      `/channels/${secret}/thread-members/@me`,
    );
    out.sendInLeftPrivateThread = await call(
      "POST",
      `/channels/${secret}/messages`,
      text,
    );
    out.getLeftPrivateThread = await call("GET", `/channels/${secret}`);
    out.rejoinPrivateThread = await call(
      "PUT",
      `/channels/${secret}/thread-members/@me`,
    );

    // What Discord writes by itself: a thread started on a message, one without, a new name.
    out.threadOnMessageEvents = tell(
      await heard(() =>
        call("POST", `${sent}/threads`, { name: "on a message" }),
      ),
    );
    const typesIn = async (id: string) => {
      const list = (await call("GET", `/channels/${id}/messages?limit=20`))
        .body as APIMessage[];
      return value(Number(list.map(({ type }) => type + 10).join("") || 0));
    };
    out.systemMessagesInChannel = await typesIn(channelId);
    out.systemMessagesInThread = await typesIn(threadId);
    out.systemMessagesInStarted = await typesIn(sentId);
    out.systemMessagesList = await call("GET", `${messages}?limit=20`);
    out.systemMessagesThreadList = await call("GET", `${inThread}?limit=20`);

    // A server emoji in a reaction.
    const emoji = (
      await call("POST", `${guild}/emojis`, { name: "contract", image: PNG })
    ).body as { id: string };
    const reaction = `${sent}/reactions/contract:${emoji.id}`;
    const reacted = await heard(async () => {
      out.reactCustom = await call("PUT", `${reaction}/@me`);
      const shown = (await call("GET", sent)).body as APIMessage;
      out.customReaction = { status: 200, body: shown.reactions };
      out.customReactionHasId = value(
        shown.reactions?.[0]?.emoji.id === emoji.id,
      );
      out.listCustomReaction = await call("GET", reaction);
      out.removeCustomReaction = await call("DELETE", `${reaction}/@me`);
    });
    out.customReactionEvents = tell(
      reacted.filter(({ t }) => t.startsWith("MESSAGE_REACTION")),
    );
    await call("DELETE", `${guild}/emojis/${emoji.id}`);

    // A category's permissions reach the channels made in it, and those that still match it.
    const category = idOf(
      await makeChannel({
        type: 4,
        permission_overwrites: [
          { id: target.guildId, type: 0, allow: "0", deny: "64" },
        ],
      }),
    );
    const overwritesOf = async (id: string) =>
      (
        (await call("GET", `/channels/${id}`)).body as {
          permission_overwrites: Overwrite[];
        }
      ).permission_overwrites;
    const plain = idOf(await makeChannel({ parent_id: category }));
    const own = idOf(
      await makeChannel({ parent_id: category, permission_overwrites: [] }),
    );
    out.newInCategoryOverwrites = value((await overwritesOf(plain)).length);
    out.newInCategoryEmptyOverwrites = value((await overwritesOf(own)).length);
    const spread = await heard(() =>
      call("PUT", `/channels/${category}/permissions/${bot}`, {
        type: 1,
        allow: "0",
        deny: String(ADD_REACTIONS),
      }),
    );
    out.categoryChangeReachesSynced = value((await overwritesOf(plain)).length);
    out.categoryChangeReachesOwn = value((await overwritesOf(own)).length);
    // Discord repeats some of them, so what counts is the channels they name.
    out.categoryChangeEvents = value(
      new Set(
        spread
          .filter(({ t }) => t === "CHANNEL_UPDATE")
          .map(({ d }) => (d as { id: string }).id),
      ).size,
    );
    // Add Reactions is denied in the category, so the bot holds it in the server only.
    const put = (id: string, who: string, denied: bigint) =>
      call("PUT", `/channels/${id}/permissions/${who}`, {
        type: who === bot ? 1 : 0,
        allow: "0",
        deny: String(denied),
      });
    out.childKeepsDenied = await put(plain, bot, ADD_REACTIONS | EMBED_LINKS);
    out.childLiftsDenied = await put(plain, bot, EMBED_LINKS);
    out.childClearsDenied = await call(
      "DELETE",
      `/channels/${plain}/permissions/${bot}`,
    );
    out.childDeniesUnheld = await put(plain, role.id, ADD_REACTIONS);
    out.childDeniesHeld = await put(plain, role.id, EMBED_LINKS);
    // The same through the channel, whose PATCH replaces them all.
    const replace = (permission_overwrites: Overwrite[]) =>
      call("PATCH", `/channels/${plain}`, { permission_overwrites });
    const kept = await overwritesOf(plain);
    out.childPatchKeeps = await replace(
      kept.map((o) => (o.id === role.id ? { ...o, deny: "0" } : o)),
    );
    out.childPatchLifts = await replace(kept.filter(({ id }) => id !== bot));
    // What discord.js's setParent sends to move a channel and take the category's permissions.
    const moved = idOf(await makeChannel({}));
    out.moveSynced = await call("PATCH", `/channels/${moved}`, {
      parent_id: category,
      permission_overwrites: await overwritesOf(category),
      lock_permissions: true,
    });
    const movedToo = idOf(await makeChannel({}));
    out.moveWithUnheld = await call("PATCH", `/channels/${movedToo}`, {
      parent_id: category,
      permission_overwrites: [
        { id: role.id, type: 0, allow: "0", deny: String(ADD_REACTIONS) },
      ],
    });
    out.childMadeWithUnheld = await makeChannel({
      parent_id: category,
      permission_overwrites: [
        { id: role.id, type: 0, allow: "0", deny: String(ADD_REACTIONS) },
      ],
    });
    out.childMadeWithout = await makeChannel({
      parent_id: category,
      permission_overwrites: [
        { id: role.id, type: 0, allow: "0", deny: String(EMBED_LINKS) },
      ],
    });
    await settle();
    const before = sumDenied(await overwritesOf(plain));
    await put(category, role.id, ADD_REACTIONS);
    await settle();
    out.categoryChangeLeavesUnsynced = value(
      sumDenied(await overwritesOf(plain)) - before,
    );
    out.categoryChangeStillReachesSynced = value(
      sumDenied(await overwritesOf(own)),
    );

    // The bot stops seeing the channel, then sees it again.
    const lost = await heard(() => holds("DELETE"));
    out.accessLostEvents = tell(lost);
    out.hiddenGet = await call("GET", channel);
    out.hiddenSend = await call("POST", messages, text);
    out.hiddenEdit = await call("PATCH", sent, { content: "hidden" });
    out.hiddenReact = await call("PUT", `${sent}/reactions/${thumbsUp}/@me`);
    out.hiddenDelete = await call("DELETE", sent);
    const names = (await call("GET", `${guild}/channels`)).body as APIChannel[];
    out.hiddenListed = value(names.some(({ id }) => id === channelId));
    out.hiddenThreadsListed = value(
      (
        (await call("GET", `${guild}/threads/active`)).body as {
          threads: { parent_id: string }[];
        }
      ).threads.filter((t) => t.parent_id === channelId).length,
    );
    out.hiddenChannelEvents = tell(
      await heard(async () => {
        out.moveHidden = await call("PATCH", `${guild}/channels`, [
          { id: channelId, position: 3 },
        ]);
        out.createHidden = await makeChannel({
          topic: "contract",
          permission_overwrites: [
            everyone,
            { id: role.id, type: 0, allow: String(VIEW_CHANNEL), deny: "0" },
          ],
        });
      }),
    );
    const gained = await heard(() => holds("PUT"));
    out.accessGainedEvents = tell(gained);
    // Lost through the channel itself; a second role brings it back.
    const second = (await call("POST", `${guild}/roles`, { name: ROLE }))
      .body as APIRole;
    await call("PUT", `${channel}/permissions/${second.id}`, {
      type: 0,
      allow: String(VIEW_CHANNEL),
      deny: "0",
    });
    out.accessLostByOverwriteEvents = tell(
      await heard(() =>
        call("PUT", `${channel}/permissions/${role.id}`, {
          type: 0,
          allow: "0",
          deny: "0",
        }),
      ),
    );
    await call("PUT", `${guild}/members/${bot}/roles/${second.id}`);

    // A voice channel has a chat. Without Connect there, what's left? The role gives it back for the sweep.
    const voiceId = idOf(
      await makeChannel({
        type: 2,
        permission_overwrites: [
          { ...everyone, deny: String(CONNECT) },
          { id: role.id, type: 0, allow: String(CONNECT), deny: "0" },
        ],
      }),
    );
    const voice = `/channels/${voiceId}`;
    out.voiceChatSend = await call("POST", `${voice}/messages`, text);
    const inVoice = `${voice}/messages/${idOf(out.voiceChatSend)}`;
    out.voiceChatRead = await call("GET", `${voice}/messages`);
    out.voiceChatThread = await call("POST", `${inVoice}/threads`, {
      name: "contract",
    });
    out.connectLostEvents = tell(await heard(() => holds("DELETE")));
    out.noConnectGet = await call("GET", voice);
    out.noConnectListed = value(
      ((await call("GET", `${guild}/channels`)).body as { id: string }[]).some(
        ({ id }) => id === voiceId,
      ),
    );
    out.noConnectSend = await call("POST", `${voice}/messages`, text);
    out.noConnectRead = await call("GET", `${voice}/messages`);
    out.noConnectReadOne = await call("GET", inVoice);
    out.noConnectEdit = await call("PATCH", inVoice, { content: "edited" });
    out.noConnectReact = await call(
      "PUT",
      `${inVoice}/reactions/${thumbsUp}/@me`,
    );
    out.noConnectDeleteMessage = await call("DELETE", inVoice);
    out.noConnectRename = await call("PATCH", voice, { user_limit: 3 });
    out.noConnectAllowSelf = await call("PUT", `${voice}/permissions/${bot}`, {
      type: 1,
      allow: String(CONNECT),
      deny: "0",
    });
    out.noConnectOverwrites = await call("PATCH", voice, {
      permission_overwrites: [],
    });
    out.noConnectStatus = await call("PUT", `${voice}/voice-status`, {
      status: "x",
    });
    out.noConnectInvite = await call("POST", `${voice}/invites`, {});
    out.noConnectMove = await call("PATCH", `${guild}/channels`, [
      { id: voiceId, position: 3 },
    ]);
    out.noConnectDelete = await call("DELETE", voice);
  } finally {
    await sweep();
  }
  return out;
}
