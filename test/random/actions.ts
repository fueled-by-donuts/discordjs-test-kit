import {
  AttachmentBuilder,
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  ChannelType,
  EmbedBuilder,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  GuildScheduledEventStatus,
  PermissionFlagsBits,
  type GuildBasedChannel,
  type GuildMember,
  type GuildTextBasedChannel,
  type Message as BotMessage,
  type MessageReaction,
  type Role as BotRole,
  type ThreadChannel,
} from "discord.js";
import type {
  Category,
  Emoji,
  Forum,
  Member,
  Message,
  Role,
  ScheduledEvent,
  StageChannel,
  Sticker,
  TextChannel,
  Thread,
  VoiceChannel,
} from "../../src/index.js";
import { Nothing, type Random, type World } from "./world.js";

/** A member's action returns nothing; the bot's, its request. */
export type Action = (world: World, random: Random) => unknown;

const SOME_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.AddReactions,
];
const bits = (random: Random, percent = 25) =>
  random.some(SOME_PERMISSIONS, percent).reduce((all, bit) => all | bit, 0n);
const word = (random: Random) =>
  random.pick(["alpha", "beta", "gamma", "delta", "omega"]) + random.int(10);

// 1x1 PNG.
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const VOICE = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];

// ---- what a member picks, from the kit's own records ------------------------

const here = ({ members, record }: World) =>
  members.filter((m) => record.members.has(m.id));
/** Mostly the owner, who is refused nothing. */
const someone = (w: World, r: Random) =>
  r.chance(50) ? w.owner : r.pick(here(w));
const handle = <T>({ id, name }: { id: string; name?: string | null }) =>
  ({ id, name }) as T;
const channels = ({ mock, record }: World, types?: ChannelType[]) =>
  [...mock.state.channels.values()].filter(
    (c) =>
      "guild_id" in c &&
      c.guild_id === record.id &&
      (!types || types.includes(c.type)),
  );
const aChannel = <T>(w: World, r: Random, types: ChannelType[]) =>
  handle<T>(r.pick(channels(w, types)) as { id: string; name: string });
const THREADS = [
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread,
];
const aRole = (w: World, r: Random) =>
  handle<Role>(
    r.pick([...w.record.roles.values()].filter((x) => x.id !== w.record.id)),
  );
const aMessage = (w: World, r: Random) =>
  r.pick(
    channels(w).flatMap((c) => (w.mock.state.messages.get(c.id) ?? []).slice()),
  ) as Message;
const anEvent = (w: World, r: Random) =>
  handle<ScheduledEvent>(
    r.pick(
      [...w.mock.state.scheduledEvents.values()].filter(
        (e) => e.guild_id === w.record.id,
      ),
    ),
  );
const anExpression = (w: World, r: Random) =>
  handle<Emoji | Sticker>(
    r.pick([...w.record.emojis.values(), ...w.record.stickers.values()]),
  );
const soon = (r: Random) => new Date(Date.now() + (1 + r.int(50)) * 3_600_000);
const EMOJIS = ["👍", "🎉", "❤️"];

/** What members do, through the kit's public API. */
const memberActions: Record<string, Action> = {
  createRole: (w, r) =>
    someone(w, r).createRole(word(r), r.chance(50) ? bits(r) : undefined),
  editRole: (w, r) =>
    someone(w, r).editRole(aRole(w, r), {
      ...(r.chance(50) ? { name: word(r) } : {}),
      ...(r.chance(50) ? { permissions: bits(r) } : {}),
      ...(r.chance(30) ? { mentionable: r.chance(50) } : {}),
    }),
  moveRole: (w, r) => {
    const other = r.chance(20) ? "bot" : aRole(w, r);
    someone(w, r).moveRole(
      aRole(w, r),
      r.chance(50) ? { above: other } : { below: other },
    );
  },
  deleteRole: (w, r) => someone(w, r).deleteRole(aRole(w, r)),
  giveRole: (w, r) => someone(w, r).giveRole(r.pick(here(w)), aRole(w, r)),
  removeRole: (w, r) => someone(w, r).removeRole(r.pick(here(w)), aRole(w, r)),
  createChannel: (w, r) =>
    someone(w, r).createChannel(
      word(r),
      r.chance(40)
        ? aChannel<Category>(w, r, [ChannelType.GuildCategory])
        : undefined,
    ),
  deleteChannel: (w, r) =>
    someone(w, r).deleteChannel(
      handle<TextChannel>(
        r.pick(channels(w).filter((c) => !("thread_metadata" in c))) as {
          id: string;
        },
      ),
    ),
  denyOrAllow: (w, r) => {
    const channel = handle<TextChannel>(
      r.pick(channels(w).filter((c) => !("thread_metadata" in c))) as {
        id: string;
      },
    );
    const who = r.pick<() => Member | Role | "bot" | "everyone">([
      () => "everyone",
      () => "bot",
      () => aRole(w, r),
      () => r.pick(here(w)),
    ])();
    const permission = r.pick(SOME_PERMISSIONS);
    if (r.chance(50)) w.discord.deny(channel, who, permission);
    else w.discord.allow(channel, who, permission);
  },
  join: (w, r) => {
    w.members.push(
      w.discord.member(handle(w.record), `${word(r)}-user`, {
        bot: r.chance(20),
        ...(r.chance(30) ? { nickname: word(r) } : {}),
        ...(r.chance(30) ? { roles: [aRole(w, r)] } : {}),
        ...(r.chance(20) ? { acceptedRules: false } : {}),
      } as { nickname: string }),
    );
  },
  leave: (w, r) => r.pick(here(w).filter((m) => m !== w.owner)).leaveGuild(),
  kick: (w, r) => someone(w, r).kick(r.pick(here(w))),
  ban: (w, r) => someone(w, r).ban(r.pick(here(w))),
  acceptRules: (w, r) =>
    r
      .pick(here(w).filter((m) => w.record.members.get(m.id)?.pending))
      .acceptRules(),
  setNickname: (w, r) =>
    r.pick(here(w)).setNickname(r.chance(70) ? word(r) : null),
  setDisplayName: (w, r) =>
    r.pick(here(w)).setDisplayName(r.chance(70) ? word(r) : null),
  setPresence: (w, r) =>
    r.pick(here(w)).setPresence({
      status: r.pick(["online", "idle", "dnd", "offline"] as const),
    }),
  renameGuild: (w, r) => someone(w, r).renameGuild(word(r)),
  post: (w, r) => {
    const member = r.pick(here(w));
    const channel = aChannel<TextChannel>(w, r, [
      ...TEXT,
      ...THREADS,
      ChannelType.GuildVoice,
    ]);
    const before = w.mock.state.messages.get(channel.id) ?? [];
    member.post(channel, {
      content: r.chance(30)
        ? `hi <@${r.pick(here(w)).id}> <@&${aRole(w, r).id}>`
        : word(r),
      ...(r.chance(30) && before.length
        ? { replyTo: r.pick(before) as Message }
        : {}),
      ...(r.chance(15)
        ? { files: [{ name: "a.txt", data: Buffer.from("hi") }] }
        : {}),
    });
  },
  editMessage: (w, r) => {
    const message = aMessage(w, r);
    const author = here(w).find((m) => m.id === message.author.id);
    (author ?? someone(w, r)).editMessage(message, word(r));
  },
  deleteMessage: (w, r) => {
    const message = aMessage(w, r);
    const author = here(w).find((m) => m.id === message.author.id);
    (r.chance(50) && author ? author : someone(w, r)).deleteMessage(message);
  },
  react: (w, r) => r.pick(here(w)).react(aMessage(w, r), r.pick(EMOJIS)),
  unreact: (w, r) => {
    const message = r.pick(
      channels(w)
        .flatMap((c) => w.mock.state.messages.get(c.id) ?? [])
        .filter((m) => m.reactions?.length),
    ) as Message;
    const { emoji } = r.pick(message.reactions!);
    r.pick(here(w)).unreact(message, emoji);
  },
  vote: (w, r) => {
    const message = r.pick(
      channels(w)
        .flatMap((c) => w.mock.state.messages.get(c.id) ?? [])
        .filter((m) => m.poll),
    ) as Message;
    const member = r.pick(here(w));
    if (r.chance(70)) member.vote(message, r.pick(["Yes", "No"]));
    else member.unvote(message);
  },
  startThread: (w, r) =>
    r
      .pick(here(w))
      .startThread(
        r.chance(50)
          ? aMessage(w, r)
          : aChannel<TextChannel>(w, r, [ChannelType.GuildText]),
        word(r),
        r.chance(20) ? { private: true } : {},
      ),
  postInForum: (w, r) =>
    r
      .pick(here(w))
      .postInForum(aChannel<Forum>(w, r, [ChannelType.GuildForum]), {
        title: word(r),
        content: word(r),
        ...(r.chance(40) ? { tags: ["Solved"] } : {}),
      }),
  lockThread: (w, r) =>
    someone(w, r).lockThread(aChannel<Thread>(w, r, THREADS)),
  autoArchive: (w, r) => w.discord.autoArchive(aChannel<Thread>(w, r, THREADS)),
  joinVoice: (w, r) =>
    r.pick(here(w)).joinVoice(aChannel<VoiceChannel>(w, r, VOICE)),
  leaveVoice: (w, r) => r.pick(here(w)).leaveVoice(),
  startStage: (w, r) =>
    someone(w, r).startStage(
      aChannel<StageChannel>(w, r, [ChannelType.GuildStageVoice]),
      word(r),
    ),
  endStage: (w, r) =>
    someone(w, r).endStage(
      aChannel<StageChannel>(w, r, [ChannelType.GuildStageVoice]),
    ),
  createInvite: (w, r) =>
    someone(w, r).createInvite(
      aChannel<TextChannel>(w, r, [ChannelType.GuildText]),
      r.chance(50) ? { maxUses: 1 + r.int(2) } : {},
    ),
  joinByInvite: (w, r) => {
    const { code } = r.pick(w.mock.state.invites.values());
    w.members.push(
      w.discord.member(handle(w.record), `${word(r)}-guest`, { invite: code }),
    );
  },
  createEvent: (w, r) =>
    someone(w, r).createEvent(
      word(r),
      r.chance(50) ? "The park" : aChannel<VoiceChannel>(w, r, VOICE),
      soon(r),
    ),
  editEvent: (w, r) =>
    someone(w, r).editEvent(anEvent(w, r), {
      ...(r.chance(50) ? { name: word(r) } : {}),
      ...(r.chance(50) ? { description: word(r) } : {}),
      ...(r.chance(50) ? { start: soon(r) } : {}),
    }),
  deleteEvent: (w, r) => someone(w, r).deleteEvent(anEvent(w, r)),
  interest: (w, r) => {
    const member = r.pick(here(w));
    if (r.chance(60)) member.markInterested(anEvent(w, r));
    else member.unmarkInterested(anEvent(w, r));
  },
  addEmoji: (w, r) => someone(w, r).addEmoji(word(r)),
  addSticker: (w, r) => someone(w, r).addSticker(word(r)),
  renameExpression: (w, r) =>
    someone(w, r).renameExpression(anExpression(w, r), word(r)),
  deleteExpression: (w, r) =>
    someone(w, r).deleteExpression(anExpression(w, r)),
  createWebhook: (w, r) =>
    someone(w, r).createWebhook(
      aChannel<TextChannel>(w, r, [ChannelType.GuildText]),
      word(r),
    ),
};

// ---- what the bot picks, from its own cache ---------------------------------

const botRole = ({ guild }: World, r: Random): BotRole =>
  r.pick(guild.roles.cache.filter((role) => role.id !== guild.id).values());
const botMember = ({ guild }: World, r: Random): GuildMember =>
  r.pick(guild.members.cache.values());
const botChannel = (
  { guild }: World,
  r: Random,
  types?: ChannelType[],
): Exclude<GuildBasedChannel, ThreadChannel> =>
  r.pick(
    guild.channels.cache
      .filter((c) => !c.isThread() && (!types || types.includes(c.type)))
      .values(),
  ) as never;
const botThread = ({ guild }: World, r: Random): ThreadChannel =>
  r.pick(guild.channels.cache.filter((c) => c.isThread()).values()) as never;
const botChat = ({ guild }: World, r: Random): GuildTextBasedChannel =>
  r.pick(guild.channels.cache.filter((c) => c.isTextBased()).values()) as never;
const messagesOf = ({ guild }: World): BotMessage<true>[] =>
  guild.channels.cache
    .filter((c) => c.isTextBased())
    .map((c) => [...(c as GuildTextBasedChannel).messages.cache.values()])
    .flat() as never;
const botsMessage = (w: World, r: Random) => r.pick(messagesOf(w));
const ownMessage = (w: World, r: Random) =>
  r.pick(messagesOf(w).filter((m) => m.author.id === w.bot.user!.id));
const color = (r: Random) => r.int(0xffffff);
const MINUTE = 60_000;

/** What the bot does, through discord.js. */
const botActions: Record<string, Action> = {
  createRole: (w, r) =>
    w.guild.roles.create({
      name: word(r),
      permissions: bits(r),
      hoist: r.chance(50),
      mentionable: r.chance(50),
      colors: { primaryColor: color(r) },
      ...(r.chance(30) ? { position: 1 + r.int(3) } : {}),
    }),
  editRole: (w, r) =>
    botRole(w, r).edit({
      name: word(r),
      ...(r.chance(50) ? { permissions: bits(r) } : {}),
      ...(r.chance(50) ? { colors: { primaryColor: color(r) } } : {}),
      ...(r.chance(30) ? { position: 1 + r.int(4) } : {}),
    }),
  moveRole: (w, r) =>
    botRole(w, r).setPosition(
      r.int(3) - 1,
      r.chance(50) ? { relative: true } : {},
    ),
  deleteRole: (w, r) => botRole(w, r).delete(),
  giveRole: (w, r) => botMember(w, r).roles.add(botRole(w, r)),
  removeRole: (w, r) => botMember(w, r).roles.remove(botRole(w, r)),
  setRoles: (w, r) =>
    botMember(w, r).roles.set(
      r.some([...w.guild.roles.cache.keys()].filter((x) => x !== w.guild.id)),
    ),
  createChannel: (w, r) => {
    const type = r.pick([
      ChannelType.GuildText,
      ChannelType.GuildVoice,
      ChannelType.GuildCategory,
      ChannelType.GuildAnnouncement,
      ChannelType.GuildStageVoice,
      ChannelType.GuildForum,
    ] as const);
    return w.guild.channels.create({
      name: word(r),
      type,
      ...(type !== ChannelType.GuildCategory && r.chance(40)
        ? { parent: botChannel(w, r, [ChannelType.GuildCategory]).id }
        : {}),
      ...(r.chance(30)
        ? {
            permissionOverwrites: [
              {
                id: r.chance(50) ? botRole(w, r).id : botMember(w, r).id,
                allow: bits(r),
              },
            ],
          }
        : {}),
      ...(TEXT.includes(type) && r.chance(50) ? { topic: word(r) } : {}),
    });
  },
  editChannel: (w, r) => {
    const channel = botChannel(w, r);
    return channel.edit({
      ...(r.chance(70) ? { name: word(r) } : {}),
      ...(TEXT.includes(channel.type)
        ? {
            topic: word(r),
            rateLimitPerUser: r.int(3) * 10,
            nsfw: r.chance(50),
          }
        : {}),
      ...(VOICE.includes(channel.type) ? { userLimit: r.int(10) } : {}),
      ...(r.chance(30) ? { position: r.int(4) } : {}),
    });
  },
  moveChannel: (w, r) => botChannel(w, r).setPosition(r.int(5)),
  setParent: (w, r) => {
    const channel = r.pick(
      w.guild.channels.cache
        .filter((c) => !c.isThread() && c.type !== ChannelType.GuildCategory)
        .values(),
    ) as Exclude<
      GuildBasedChannel,
      ThreadChannel | { type: ChannelType.GuildCategory }
    >;
    return channel.setParent(
      r.chance(70)
        ? (botChannel(w, r, [ChannelType.GuildCategory]) as never)
        : null,
      { lockPermissions: r.chance(50) },
    );
  },
  cloneChannel: (w, r) => botChannel(w, r).clone(),
  deleteChannel: (w, r) => botChannel(w, r).delete(),
  overwrite: (w, r) => {
    const { permissionOverwrites: all } = botChannel(w, r);
    const whom = r.chance(50) ? botRole(w, r) : botMember(w, r);
    const wanted = {
      ViewChannel: r.pick([true, false, null]),
      SendMessages: r.pick([true, false, null]),
      ManageChannels: r.pick([true, null]),
    };
    return r.chance(50) ? all.create(whom, wanted) : all.edit(whom, wanted);
  },
  deleteOverwrite: async (w, r) => {
    const { permissionOverwrites: all } = botChannel(w, r);
    if (!all.cache.size) await all.create(w.guild.id, { SendMessages: true });
    return all.delete(r.pick(all.cache.keys()));
  },
  setNickname: (w, r) =>
    botMember(w, r).setNickname(r.chance(70) ? word(r) : null),
  timeOut: (w, r) =>
    botMember(w, r).timeout(r.chance(70) ? (1 + r.int(50)) * MINUTE : null),
  kick: (w, r) => botMember(w, r).kick(),
  ban: (w, r) => botMember(w, r).ban(),
  unban: (w, r) => w.guild.bans.remove(r.pick(w.record.bans.keys())),
  editGuild: (w, r) =>
    w.guild.edit({
      ...(r.chance(50) ? { name: word(r) } : {}),
      ...(r.chance(50) ? { description: word(r) } : {}),
      ...(r.chance(40)
        ? {
            systemChannel: r.chance(70)
              ? botChannel(w, r, [ChannelType.GuildText]).id
              : null,
          }
        : {}),
      ...(r.chance(30) ? { verificationLevel: r.int(4) } : {}),
      ...(r.chance(30) ? { afkTimeout: r.pick([60, 300, 900] as const) } : {}),
    }),
  send: (w, r) => {
    const channel = botChat(w, r);
    const last = channel.messages.cache.last();
    return channel.send({
      ...(r.chance(80) ? { content: word(r) } : {}),
      ...(r.chance(40)
        ? { embeds: [new EmbedBuilder().setTitle(word(r))] }
        : {}),
      ...(last && r.chance(30) ? { reply: { messageReference: last.id } } : {}),
      ...(r.chance(15)
        ? {
            poll: {
              question: { text: "Sure?" },
              answers: [{ text: "Yes" }, { text: "No" }],
              duration: 1,
              allowMultiselect: r.chance(50),
            },
          }
        : {}),
      ...(r.chance(15)
        ? { files: [new AttachmentBuilder(PICTURE, { name: "dot.png" })] }
        : {}),
    });
  },
  editMessage: (w, r) =>
    ownMessage(w, r).edit({
      content: word(r),
      ...(r.chance(40)
        ? { embeds: r.chance(50) ? [] : [{ title: word(r) }] }
        : {}),
      ...(r.chance(20) ? { attachments: [] } : {}),
    }),
  deleteMessage: (w, r) => botsMessage(w, r).delete(),
  bulkDelete: (w, r) => {
    const channel = botChat(w, r);
    return channel.bulkDelete(
      r.some([...channel.messages.cache.values()], 60) as never,
    );
  },
  suppressEmbeds: (w, r) => botsMessage(w, r).suppressEmbeds(r.chance(70)),
  pin: (w, r) => botsMessage(w, r).pin(),
  // Few sequences pin one and get to this, so it pins what it unpins, and something else some of the time.
  unpin: async (w, r) => {
    const message = botsMessage(w, r);
    await message.pin();
    if (r.chance(50)) await botsMessage(w, r).pin();
    await message.unpin();
  },
  crosspost: async (w, r) => {
    const channel = botChannel(w, r, [ChannelType.GuildAnnouncement]);
    const news = await (channel as GuildTextBasedChannel).send(word(r));
    await news.crosspost();
  },
  endPoll: (w, r) => r.pick(messagesOf(w).filter((m) => m.poll)).poll!.end(),
  react: (w, r) => botsMessage(w, r).react(r.pick(EMOJIS)),
  removeReaction: async (w, r) => {
    const message = botsMessage(w, r);
    // Nothing comes back when the message went in the meantime.
    const reaction = (await message.react(r.pick(EMOJIS))) as
      | MessageReaction
      | undefined;
    if (!reaction) throw new Nothing();
    return r.pick([
      () => reaction.users.remove(botMember(w, r).id),
      () => reaction.users.remove(),
      () => reaction.remove(),
      () => message.reactions.removeAll(),
    ])();
  },
  startThread: (w, r) => botsMessage(w, r).startThread({ name: word(r) }),
  createThread: (w, r) =>
    (
      botChannel(w, r, [ChannelType.GuildText]) as Extract<
        GuildBasedChannel,
        { type: ChannelType.GuildText }
      >
    ).threads.create({
      name: word(r),
      type: r.chance(40) ? ChannelType.PrivateThread : ChannelType.PublicThread,
      ...(r.chance(30) ? { autoArchiveDuration: 60 } : {}),
    }),
  createPost: (w, r) => {
    const forum = botChannel(w, r, [ChannelType.GuildForum]) as Extract<
      GuildBasedChannel,
      { type: ChannelType.GuildForum }
    >;
    return forum.threads.create({
      name: word(r),
      message: { content: word(r) },
      appliedTags: r.some(forum.availableTags.map((tag) => tag.id)),
    });
  },
  editThread: (w, r) => {
    const thread = botThread(w, r);
    return r.pick<() => unknown>([
      () => thread.setName(word(r)),
      () => thread.setArchived(!thread.archived),
      () => thread.setLocked(!thread.locked),
      () => thread.setRateLimitPerUser(r.int(3) * 5),
      () => thread.setAutoArchiveDuration(1440),
      () => thread.edit({ archived: true, locked: r.chance(50) }),
    ])();
  },
  threadMembers: (w, r) => {
    const thread = botThread(w, r);
    return r.pick<() => unknown>([
      () => thread.join(),
      () => thread.leave(),
      () => thread.members.add(botMember(w, r)),
      () => thread.members.remove(botMember(w, r).id),
    ])();
  },
  deleteThread: (w, r) => botThread(w, r).delete(),
  createEmoji: (w, r) =>
    w.guild.emojis.create({
      attachment: PICTURE,
      name: word(r),
      ...(r.chance(30) ? { roles: [botRole(w, r).id] } : {}),
    }),
  editEmoji: (w, r) =>
    r.pick(w.guild.emojis.cache.values()).edit({ name: word(r) }),
  deleteEmoji: (w, r) => r.pick(w.guild.emojis.cache.values()).delete(),
  createSticker: (w, r) =>
    w.guild.stickers.create({
      file: { attachment: PICTURE, name: "s.png" },
      name: word(r),
      tags: "smile",
    }),
  editSticker: (w, r) =>
    r.pick(w.guild.stickers.cache.values()).edit({ name: word(r) }),
  deleteSticker: (w, r) => r.pick(w.guild.stickers.cache.values()).delete(),
  createSound: (w, r) =>
    w.guild.soundboardSounds.create({
      file: Buffer.from("ID3"),
      contentType: "audio/mpeg",
      name: word(r),
    }),
  editSound: (w, r) =>
    r.pick(w.guild.soundboardSounds.cache.values()).edit({ name: word(r) }),
  deleteSound: (w, r) =>
    r.pick(w.guild.soundboardSounds.cache.values()).delete(),
  createEvent: (w, r) =>
    w.guild.scheduledEvents.create({
      name: word(r),
      scheduledStartTime: soon(r),
      privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
      ...(r.chance(50)
        ? {
            entityType: GuildScheduledEventEntityType.Voice,
            channel: botChannel(w, r, [ChannelType.GuildVoice]).id,
          }
        : {
            entityType: GuildScheduledEventEntityType.External,
            entityMetadata: { location: "The park" },
            scheduledEndTime: new Date(Date.now() + 100 * 3_600_000),
          }),
    }),
  editEvent: (w, r) => {
    const event = r.pick(w.guild.scheduledEvents.cache.values());
    return r.pick<() => unknown>([
      () => event.setName(word(r)),
      () => event.setStatus(GuildScheduledEventStatus.Active as never),
      () =>
        event.setStatus(
          (event.status === GuildScheduledEventStatus.Active
            ? GuildScheduledEventStatus.Completed
            : GuildScheduledEventStatus.Canceled) as never,
        ),
    ])();
  },
  deleteEvent: (w, r) =>
    r.pick(w.guild.scheduledEvents.cache.values()).delete(),
  stage: (w, r) => {
    const live = [...w.guild.stageInstances.cache.values()];
    if (live.length)
      return r.chance(50)
        ? r.pick(live).edit({ topic: word(r) })
        : r.pick(live).delete();
    return w.guild.stageInstances.create(
      botChannel(w, r, [ChannelType.GuildStageVoice]).id,
      { topic: word(r) },
    );
  },
  voice: (w, r) => {
    const { voice } = r.pick(
      w.guild.members.cache.filter((m) => m.voice.channelId).values(),
    );
    return r.pick<() => unknown>([
      () => voice.setMute(!voice.serverMute),
      () => voice.setDeaf(!voice.serverDeaf),
      () => voice.setChannel(botChannel(w, r, VOICE).id),
      () => voice.disconnect(),
    ])();
  },
  createInvite: (w, r) =>
    w.guild.invites.create(botChannel(w, r, TEXT).id, {
      maxAge: 0,
      maxUses: r.int(3),
      unique: true,
    }),
  deleteInvite: (w, r) => r.pick(w.guild.invites.cache.values()).delete(),
  webhook: async (w, r) => {
    const channel = botChannel(w, r, TEXT) as Extract<
      GuildBasedChannel,
      { type: ChannelType.GuildText }
    >;
    const webhook = await channel.createWebhook({ name: word(r) });
    const message = await webhook.send({ content: word(r) });
    if (r.chance(50)) await webhook.editMessage(message, { content: word(r) });
    if (r.chance(30)) await webhook.deleteMessage(message);
  },
  createRule: (w, r) =>
    w.guild.autoModerationRules.create({
      name: word(r),
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: { keywordFilter: ["alpha1", "beta2*"] },
      actions: [{ type: AutoModerationActionType.BlockMessage }],
      enabled: r.chance(70),
    }),
  editRule: (w, r) =>
    r
      .pick(w.guild.autoModerationRules.cache.values())
      .edit({ name: word(r), enabled: r.chance(50) }),
  deleteRule: (w, r) =>
    r.pick(w.guild.autoModerationRules.cache.values()).delete(),
};

const named = (who: string, actions: Record<string, Action>) =>
  Object.entries(actions).map(
    ([name, action]) => [`${who}.${name}`, action] as const,
  );

export const ACTIONS: ReadonlyMap<string, Action> = new Map([
  ...named("member", memberActions),
  ...named("bot", botActions),
]);
