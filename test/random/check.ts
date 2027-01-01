import {
  ChannelType,
  Client,
  DiscordAPIError,
  PermissionsBitField,
  type ClientUser,
  type Guild,
  type GuildBasedChannel,
  type Message,
} from "discord.js";
import { sees } from "../../src/internal/access.js";
import { differences, plain, type Plain } from "./snapshot.js";
import { ALL_INTENTS, allowed, type World } from "./world.js";

/** What a server says, and what it holds by id. */
type Facts = Record<string, Record<string, Plain>>;

/** Gaps the kit has on purpose: what Discord answers is unchecked. */
const KNOWN_GAPS = [
  "deleting another bot's role",
  "a second stage instance in one channel",
  "the start of a stage's scheduled event",
];

/** What the two can't agree on, and why. */
const IGNORED: RegExp[] = [
  // Guild#_patch takes these from fields only GUILD_CREATE has (joined_at, large, member_count), and the
  // approximate ones from fields only Get Guild with `with_counts` has. `memberCount` is compared apart.
  /^guild\.own\.(joinedTimestamp|large|memberCount|approximate\w+)$/,
  // Guild's constructor says false, and GUILD_CREATE's `unavailable` is what makes it true.
  /^guild\.own\.available$/,
  // GUILD_CREATE has no widget fields (contract/baseline.json), Get Guild has them.
  /^guild\.own\.widget(Enabled|ChannelId)$/,
  // READY's user has them, and no other user object does: ClientUser#_patch.
  /^users\.\d+\.(verified|mfaEnabled)$/,
  // Only events carry these: VOICE_CHANNEL_START_TIME_UPDATE and VOICE_CHANNEL_STATUS_UPDATE.
  /^channels\.\d+\.(voiceStartTimestamp|status)$/,
  // MessageCreateAction adds one for every message, the one a thread starts with too, which Discord
  // doesn't count (see DiscordState#countingThread).
  /^channels\.\d+\.(messageCount|totalMessageSent)$/,
  // GuildScheduledEventManager#fetch asks for it with `with_user_count`; no event has it.
  /^events\.\d+\.userCount$/,
  // gateway-events#invite-create has no `type`, and no event says an invite was used.
  /^invites\.\w+\.(type|uses)$/,
  // Get User has the banner, the user objects in events don't.
  /^users\.\d+\.banner$/,
  // MessageMentions finds the roles in the cache, so it has those deleted since.
  /^messages\.\d+\.mentions\.roles\./,
  // ThreadMemberManager#fetch asks for the member only with `withMember`.
  /^channels\.\d+\.members\.\d+\.member$/,
  // gateway-events#message-reaction-add: `burst_colors?`, for a super reaction.
  /^messages\.\d+\.reactions\.[^.]+\.burstColors$/,
  // resources/soundboard: `user` only for a bot that manages the server's expressions.
  /^sounds\.\d+\.user$/,
];

/** Only of the bot, whose cache its own requests change too. */
const IGNORED_OF_THE_BOT: RegExp[] = [
  // setPosition writes the numbers it asked for over the ones the events brought:
  // RoleManager#setPosition and GuildChannelManager#setPosition, after the answer.
  /^(roles|channels)\.\d+\.rawPosition$/,
];

/** resources/channel#channel-object-obfuscated-channels: in the events of a bot that can't view it. */
const OBFUSCATED = 1 << 17;

type ThreadsOf = Extract<GuildBasedChannel, { threads: unknown }>;

const textBased = (channel: GuildBasedChannel) =>
  channel.isTextBased() && "messages" in channel;

/** What `guild`'s caches hold, without what the bot couldn't hear or read. */
function factsOf(
  guild: Guild,
  { missed, uninvited }: World,
  { unread, hidden }: { unread: Set<string>; hidden: Set<string> },
): Facts {
  const messages: Record<string, Plain> = {};
  for (const channel of guild.channels.cache.values())
    if (
      textBased(channel) &&
      !missed.has(channel.id) &&
      !unread.has(channel.id)
    )
      for (const message of (
        channel.messages.cache as ReadonlyMap<string, Message>
      ).values())
        messages[message.id] = plain(message);
  const users = Object.fromEntries(
    guild.members.cache.map((m) => [m.id, plain(m.user)]),
  );
  return {
    guild: { own: plain(guild) },
    roles: plain(guild.roles.cache) as Record<string, Plain>,
    channels: plain(
      guild.channels.cache.filter(
        (c) =>
          !c.flags.has(OBFUSCATED as never) &&
          !hidden.has(c.id) &&
          !(c.isThread() && missed.has(c.id)),
      ),
    ) as Record<string, Plain>,
    members: Object.fromEntries(
      guild.members.cache.map((m) => [m.id, plain(m)]),
    ),
    users,
    messages,
    emojis: plain(guild.emojis.cache) as Record<string, Plain>,
    stickers: plain(guild.stickers.cache) as Record<string, Plain>,
    sounds: plain(guild.soundboardSounds.cache) as Record<string, Plain>,
    // One whose channel is deleted goes without an event (see DiscordMock#deleteChannel), and the bot hears
    // nothing of one in a channel it can't view.
    events: plain(
      guild.scheduledEvents.cache.filter(
        ({ channelId }) =>
          !channelId ||
          (guild.channels.cache.has(channelId) && !missed.has(channelId)),
      ),
    ) as Record<string, Plain>,
    // Nor does discord.js drop a stage instance with its channel. Whether Discord sends a
    // STAGE_INSTANCE_DELETE then is unchecked: the test guild has no stage channels.
    stages: plain(
      guild.stageInstances.cache.filter(
        ({ channelId }) =>
          guild.channels.cache.has(channelId) && !hidden.has(channelId),
      ),
    ) as Record<string, Plain>,
    // VoiceStateUpdateAction keeps the state of someone who left, without a channel.
    voice: plain(
      guild.voiceStates.cache.filter((voice) => voice.channelId),
    ) as Record<string, Plain>,
    rules: plain(guild.autoModerationRules.cache) as Record<string, Plain>,
    invites: plain(
      guild.invites.cache.filter(({ channelId }) => !uninvited.has(channelId!)),
    ) as Record<string, Plain>,
  };
}

/** Undefined when Discord refuses it, as for a channel the bot can't view. */
async function unlessRefused<T>(request: Promise<T>): Promise<T | undefined> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof DiscordAPIError && error.status < 500)
      return undefined;
    throw error;
  }
}

/** A client that never connects, with everything REST says about the server, and the lists it refused. */
async function readAll(world: World) {
  const { discord, mock, record } = world;
  const reader = new Client({
    intents: ALL_INTENTS,
    ...discord.clientOptions,
    rest: {
      ...discord.clientOptions.rest,
      globalRequestsPerSecond: Number.POSITIVE_INFINITY,
    },
  });
  reader.token = discord.token;
  reader.rest.setToken(discord.token);
  // ReactionUserManager reads it for the bot's own reactions.
  reader.user = (await reader.users.fetch(mock.state.bot.id)) as ClientUser;
  const guild = await reader.guilds.fetch(record.id);
  const refused = new Set<string>();
  /** Channels whose history it can't read, such as a voice channel's without Connect. */
  const unread = new Set<string>();
  /** Channels the bot can't view now. It hears nothing when it loses one (contract's accessLost). */
  const hidden = new Set(
    [...mock.state.channels.values()]
      .filter((channel) => !sees(mock.state, mock.state.bot.id, channel))
      .map(({ id }) => id),
  );
  const list = async (name: string, request: Promise<unknown>) => {
    if (!(await unlessRefused(request))) refused.add(name);
  };
  const archived = async ({ id, threads }: ThreadsOf) => {
    const all = await unlessRefused(
      threads.fetchArchived({ type: "private", fetchAll: true }),
    );
    // Without Manage Threads, only those the bot is in.
    const own =
      all ?? (await unlessRefused(threads.fetchArchived({ type: "private" })));
    const open = await unlessRefused(threads.fetchArchived({ type: "public" }));
    for (const thread of mock.state.channels.values())
      if ("thread_metadata" in thread && thread.parent_id === id)
        if (
          thread.thread_metadata?.archived &&
          !(thread.type === ChannelType.PrivateThread ? own : open)
        )
          refused.add(`channels.${thread.id}`);
  };
  const [channels] = await Promise.all([
    guild.channels.fetch(),
    guild.members.list({ limit: 1000 }),
    list("events", guild.scheduledEvents.fetch()),
    list("sounds", guild.soundboardSounds.fetch()),
    list("rules", guild.autoModerationRules.fetch()),
    list("invites", guild.invites.fetch()),
  ]);
  await guild.channels.fetchActiveThreads();
  const waiting: Promise<unknown>[] = [];
  for (const channel of channels.values())
    if (channel && "threads" in channel) waiting.push(archived(channel));
  for (const userId of mock.state.voiceStates.get(record.id)?.keys() ?? [])
    waiting.push(list(`voice.${userId}`, guild.voiceStates.fetch(userId)));
  for (const [channelId, { id }] of mock.state.stageInstances)
    waiting.push(list(`stages.${id}`, guild.stageInstances.fetch(channelId)));
  await Promise.all(waiting);
  await Promise.all(
    guild.channels.cache.map(async (channel) => {
      if (channel.isThread())
        await unlessRefused(channel.members.fetch({ cache: true }));
      if (
        textBased(channel) &&
        !(await unlessRefused(channel.messages.fetch({ limit: 100 })))
      )
        unread.add(channel.id);
    }),
  );
  return { guild, refused, unread, hidden };
}

/** Every way the bot's own picture of the server differs from what REST says. */
export async function check(
  world: World,
  { inTurn }: { inTurn: boolean },
): Promise<string[]> {
  await world.settle();
  const { mock, record, listener, bot, missed } = world;
  const read = await readAll(world);
  const rest = factsOf(read.guild, world, read);
  const found: string[] = [];
  for (const [who, client, rules] of [
    ["listener", listener, IGNORED],
    // An answer that arrives after a later event puts the older state back, on Discord too.
    ...(inTurn
      ? [["bot", bot, [...IGNORED, ...IGNORED_OF_THE_BOT]] as const]
      : []),
  ] as const) {
    // MessageReaction#_remove leaves the count as it was when the bot takes back its own.
    const takenBack = (path: string) => {
      const [, message, emoji] =
        /^messages\.(\d+)\.reactions\.([^.]+)/.exec(path) ?? [];
      return !!message && world.takenBack.has(`${message} ${emoji}`);
    };
    // Nobody hears that the one who starts a thread is in it, but them: with GUILD_MEMBERS the test
    // guild's other bot got THREAD_CREATE and no THREAD_MEMBERS_UPDATE (2027-01-01).
    const starter = (path: string) => {
      const [, thread, member] =
        /^channels\.(\d+)\.members\.(\d+)$/.exec(path) ?? [];
      const channel = thread && read.guild.channels.cache.get(thread);
      return !!channel && channel.isThread() && channel.ownerId === member;
    };
    // Message#_patch sets it from `referenced_message`, and leaves it when that is null.
    const answeredGone = (path: string) => {
      const [, id] =
        /^messages\.(\d+)\.mentions\.repliedUser$/.exec(path) ?? [];
      return (
        !!id &&
        [...mock.state.messages.values()]
          .flat()
          .some((m) => m.id === id && m.referenced_message === null)
      );
    };
    const ignored = (path: string) =>
      takenBack(path) ||
      answeredGone(path) ||
      starter(path) ||
      read.refused.has(path) ||
      rules.some((rule) => rule.test(path));
    const guild = client.guilds.cache.get(record.id);
    if (!guild) return [`${who}: the server is gone`];
    const cached = factsOf(guild, world, read);
    if (guild.memberCount !== record.members.size)
      found.push(
        `${who}: memberCount ${guild.memberCount} ≠ ${record.members.size}`,
      );
    found.push(
      ...differences(cached, rest, ignored).map((d) => `${who}: ${d}`),
    );
    for (const channel of guild.channels.cache.values())
      for (const member of guild.members.cache.values()) {
        // discord.js leaves a timeout to the bot: GuildMember#isCommunicationDisabled.
        if (missed.has(channel.id) || member.isCommunicationDisabled())
          continue;
        const theirs = channel.permissionsFor(member)?.bitfield;
        // An owner or an administrator has every bit in the kit, unnamed ones too.
        const ours =
          allowed(world, member.id, channel.id) & PermissionsBitField.All;
        if (theirs !== ours)
          found.push(
            `${who}: ${member.user.username} in #${channel.name} has ${theirs} in discord.js and ${ours} in the kit`,
          );
      }
  }
  for (const channel of mock.state.channels.values())
    if ("permission_overwrites" in channel)
      for (const { id } of channel.permission_overwrites ?? [])
        if (!record.roles.has(id) && !mock.state.users.has(id))
          found.push(
            `kit: ${channel.id} has an overwrite for ${id}, which is gone`,
          );
  found.push(
    ...mock.rest.unhandled
      .splice(0)
      .filter((gap) => !KNOWN_GAPS.includes(gap))
      .map((gap) => `gap: ${gap}`),
  );
  found.push(
    ...world.crashes.map((c) => (c instanceof Error ? c.stack! : String(c))),
  );
  return found;
}
