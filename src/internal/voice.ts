import {
  ChannelType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  type APIVoiceState,
  type APIChannel,
  type APIUser,
} from "discord-api-types/v10";
import { formError, tooLong } from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import { respond, type RestHandler } from "./rest.js";
import { wall } from "./runnable-clock.js";
import type { GuildRecord } from "./state.js";
import { VOICE_REGIONS } from "./voice-regions.js";

// Voice states, the members' and the bot's. Sources: discord-api-docs resources/voice (the voice
// state object, Get Current User Voice State, Get User Voice State),
// events/gateway-events#voice-state-update ("Sent when someone joins/leaves/moves voice
// channels"), events/gateway (GUILD_VOICE_STATES), topics/voice-connections (the bot's op 4),
// docs.discord.food/resources/voice (Modify Current User Voice State, Modify User Voice State).

/** `userId`'s voice state in `guild`, if they're in a voice channel. */
export function voiceStateOf(
  mock: DiscordMock,
  guild: GuildRecord,
  userId: string,
) {
  return mock.state.voiceStates.get(guild.id)?.get(userId);
}

/**
 * Puts `userId` in voice channel `channelId`, or out of voice with null, and sends
 * VOICE_STATE_UPDATE with their member. Leaving sends the last state with a null channel_id.
 */
export function setVoiceState(
  mock: DiscordMock,
  guild: GuildRecord,
  userId: string,
  change: {
    channelId?: string | null;
    mute?: boolean;
    deaf?: boolean;
    selfMute?: boolean;
    selfDeaf?: boolean;
    suppress?: boolean;
    requestToSpeakTimestamp?: string | null;
  },
) {
  const { state } = mock;
  const member = guild.members.get(userId);
  if (!member)
    throw new Error(`discordjs-test-kit: ${userId} isn't in ${guild.name}`);
  const states =
    state.voiceStates.get(guild.id) ?? new Map<string, APIVoiceState>();
  state.voiceStates.set(guild.id, states);
  const voice: APIVoiceState = states.get(userId) ?? {
    guild_id: guild.id,
    channel_id: null,
    user_id: userId,
    session_id: crypto.randomUUID().replaceAll("-", ""),
    deaf: member.deaf,
    mute: member.mute,
    self_deaf: false,
    self_mute: false,
    self_video: false,
    suppress: false,
    request_to_speak_timestamp: null,
  };
  const previous = voice.channel_id;
  if (change.channelId !== undefined) voice.channel_id = change.channelId;
  if (change.mute !== undefined) voice.mute = member.mute = change.mute;
  if (change.deaf !== undefined) voice.deaf = member.deaf = change.deaf;
  if (change.selfMute !== undefined) voice.self_mute = change.selfMute;
  if (change.selfDeaf !== undefined) voice.self_deaf = change.selfDeaf;
  if (change.suppress !== undefined) voice.suppress = change.suppress;
  if (change.requestToSpeakTimestamp !== undefined)
    voice.request_to_speak_timestamp = change.requestToSpeakTimestamp;
  if (voice.channel_id) states.set(userId, voice);
  else states.delete(userId);
  if (userId === state.bot.id && previous && previous !== voice.channel_id)
    mock.voiceServer.end(guild.id, {
      alone: inVoice(mock, guild, previous) === 0,
    });
  mock.gateway.dispatch(
    GatewayDispatchEvents.VoiceStateUpdate,
    { ...voice, member },
    GatewayIntentBits.GuildVoiceStates,
  );
  if (previous !== voice.channel_id)
    voiceSessions(mock, guild, previous, voice.channel_id);
}

/**
 * A voice channel's session starts with its first member and ends with its last
 * (gateway-events#voice-channel-start-time-update: "Sent when a voice channel session is started
 * or ended", null when ended), both under GUILDS (using-gateway#list-of-intents). Contract run
 * 45915019593 got the start right after the bot's own VOICE_STATE_UPDATE, and a
 * VOICE_CHANNEL_STATUS_UPDATE with a null status once it left. On a move, the channel left ends its
 * session before the one joined starts (test guild, 2026-12-29).
 */
function voiceSessions(
  mock: DiscordMock,
  guild: GuildRecord,
  left: string | null,
  joined: string | null,
) {
  if (left && inVoice(mock, guild, left) === 0) {
    setVoiceSession(mock, guild, left, { voice_start_time: null });
    setVoiceSession(mock, guild, left, { status: null });
  }
  if (joined && inVoice(mock, guild, joined) === 1)
    setVoiceSession(mock, guild, joined, {
      voice_start_time: Math.floor(Date.now() / 1000),
    });
}

/** `userId` leaves `guild`, and its voice channel with it, without a VOICE_STATE_UPDATE (inferred). */
export function forgetVoiceState(
  mock: DiscordMock,
  guild: GuildRecord,
  userId: string,
) {
  const states = mock.state.voiceStates.get(guild.id);
  const voice = states?.get(userId);
  if (!voice) return;
  states!.delete(userId);
  voiceSessions(mock, guild, voice.channel_id, null);
}

/** Changes what CHANNEL_INFO answers for `channelId`, and tells bots with GUILDS. */
function setVoiceSession(
  mock: DiscordMock,
  guild: GuildRecord,
  channelId: string,
  change: { status: string | null } | { voice_start_time: number | null },
) {
  const known = mock.state.voiceSessions;
  known.set(channelId, { ...known.get(channelId), ...change });
  mock.gateway.dispatch(
    "status" in change
      ? GatewayDispatchEvents.VoiceChannelStatusUpdate
      : GatewayDispatchEvents.VoiceChannelStartTimeUpdate,
    { id: channelId, guild_id: guild.id, ...change },
    GatewayIntentBits.Guilds,
  );
}

/** How many are in voice channel `channelId`. */
function inVoice(
  { state }: DiscordMock,
  guild: GuildRecord,
  channelId: string,
) {
  return [...(state.voiceStates.get(guild.id)?.values() ?? [])].filter(
    (v) => v.channel_id === channelId,
  ).length;
}

/**
 * Takes everyone out of voice channel `channelId`, which is being deleted. The test guild sent a
 * VOICE_STATE_UPDATE with a null channel for the bot, then CHANNEL_DELETE, and nothing about the
 * channel's session (2026-12-29). That the other members get one too is inferred.
 */
export function emptyVoiceChannel(
  mock: DiscordMock,
  guild: GuildRecord,
  channelId: string,
) {
  const states = mock.state.voiceStates.get(guild.id);
  const inside = [...(states?.values() ?? [])].filter(
    (v) => v.channel_id === channelId,
  );
  for (const voice of inside) {
    states!.delete(voice.user_id);
    mock.gateway.dispatch(
      GatewayDispatchEvents.VoiceStateUpdate,
      {
        ...voice,
        channel_id: null,
        member: guild.members.get(voice.user_id),
      },
      GatewayIntentBits.GuildVoiceStates,
    );
    // With two bots in the channel, the test guild closed one with 4014 and the last with 4022; alone,
    // a bot got 4022 (2026-12-29). That members outlast the bot here is a choice.
    if (voice.user_id === mock.state.bot.id)
      mock.voiceServer.end(guild.id, { alone: inside.length === 1 });
  }
}

/**
 * Hands the bot a voice server for the channel it's in now: VOICE_SERVER_UPDATE with a new session,
 * after it joined, moved itself, or was moved by a moderator.
 */
export async function sendVoiceServer(
  mock: DiscordMock,
  guild: GuildRecord,
  send = (t: string, d: unknown) => mock.gateway.dispatch(t, d),
) {
  const bot = mock.state.bot.id;
  const voice = voiceStateOf(mock, guild, bot);
  if (!voice?.channel_id) return;
  const session = mock.voiceServer.open(
    guild.id,
    voice.channel_id,
    bot,
    voice.session_id,
  );
  const endpoint = await mock.voiceServer.endpoint();
  // Moved or disconnected while the server was starting: that sent its own.
  if (mock.voiceServer.sessions.get(guild.id) !== session) return;
  send(GatewayDispatchEvents.VoiceServerUpdate, {
    token: session.token,
    guild_id: guild.id,
    endpoint,
  });
}

/**
 * Whether `channel` has no place left for `userId`. Move Members lets them in anyway: "Allows for moving
 * of members between voice channels" and, in the Discord app, joining a full one (inferred for members).
 */
export function isFull(
  { state }: DiscordMock,
  guild: GuildRecord,
  userId: string,
  channel: APIChannel,
) {
  const limit = "user_limit" in channel ? (channel.user_limit ?? 0) : 0;
  const inside = [...(state.voiceStates.get(guild.id)?.values() ?? [])].filter(
    (v) => v.channel_id === channel.id && v.user_id !== userId,
  ).length;
  const perms = computePermissions(state, guild, userId, channel);
  return limit > 0 && inside >= limit && !(perms & Permission.MoveMembers);
}

/**
 * The bot's op 4 (topics/voice-connections#retrieving-voice-server-information): with a
 * channel_id, VOICE_STATE_UPDATE (the bot's, with its session_id, under GUILD_VOICE_STATES, so
 * @discordjs/voice needs that intent) then VOICE_SERVER_UPDATE with a new token and the fake
 * voice server's endpoint, to the session that asked; with null, the bot leaves and its voice
 * connection closes. "When the voice channel is full, you will not receive the Voice State
 * Update or Voice Server Update events", unless the bot has Move Members. The test guild (2026-12-29)
 * sent nothing either for a channel the bot can't see or connect to, a text channel or an unknown
 * one, and left the bot where it was. Joining the channel it's already in sent the
 * VOICE_STATE_UPDATE alone, no new voice server, twice in a row included; once its connection has
 * dropped, that it gets a new one is inferred. Voice in a guild the bot isn't in is a Gap.
 */
export async function botVoiceStateUpdate(
  mock: DiscordMock,
  d: {
    guild_id: string;
    channel_id: string | null;
    self_mute?: boolean;
    self_deaf?: boolean;
  },
  reply: (t: string, d: unknown) => void,
) {
  const { state } = mock;
  const guild = state.guilds.get(d.guild_id);
  if (!guild || !state.botIn(guild.id))
    return void mock.rest.gap(`voice in a guild the bot isn't in`);
  const bot = state.bot.id;
  if (d.channel_id === null) {
    if (voiceStateOf(mock, guild, bot))
      setVoiceState(mock, guild, bot, { channelId: null });
    return;
  }
  const channel = state.channels.get(d.channel_id);
  const ignored = (why: string) =>
    void mock.voiceServer.refusals.set(guild.id, {
      channelId: d.channel_id!,
      why: `Discord ignored the bot joining ${channel?.name ?? d.channel_id}, ${why}`,
    });
  if (
    !channel ||
    !("guild_id" in channel) ||
    channel.guild_id !== guild.id ||
    (channel.type !== ChannelType.GuildVoice &&
      channel.type !== ChannelType.GuildStageVoice)
  )
    return ignored("which isn't a voice channel of that server");
  const perms = computePermissions(state, guild, bot, channel);
  const needed = Permission.ViewChannel | Permission.Connect;
  if ((perms & needed) !== needed)
    return ignored("where it lacks View Channel and Connect");
  if (isFull(mock, guild, bot, channel)) return ignored("which is full");
  const session = mock.voiceServer.sessions.get(guild.id);
  const connected = session?.channelId === channel.id && !session.dropped;
  setVoiceState(mock, guild, bot, {
    channelId: channel.id,
    selfMute: d.self_mute ?? false,
    selfDeaf: d.self_deaf ?? false,
  });
  if (!connected) await sendVoiceServer(mock, guild, reply);
}

export function registerVoiceRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  // Get (Current) User Voice State. "If the specified user is connected to a voice channel, the
  // current user must have permission to connect to the channel." 10065 for someone not in voice
  // (test guild, 2026-12-29).
  rest.route(
    "GET",
    "/guilds/:guildId/voice-states/:userId",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const userId =
        req.params.userId === "@me" ? state.bot.id : req.params.userId!;
      const voice = voiceStateOf(mock, guild, userId);
      if (!voice) return respond.error(404, 10065, "Unknown Voice State");
      const channel = state.requireChannel(voice.channel_id!);
      const perms = computePermissions(state, guild, state.bot.id, channel);
      if (!(perms & Permission.ViewChannel)) return respond.missingAccess();
      if (!(perms & Permission.Connect)) return respond.missingPermissions();
      return respond.json(voice);
    }),
  );

  // Modify (Current) User Voice State, on a stage. The caveats: `channel_id` must be the stage the
  // user is in; Mute Members to unsuppress yourself or anyone else, though you can always suppress
  // yourself; Request to Speak to raise your hand, though you can always lower it; suppressing
  // clears the request; unsuppressing a user who isn't a bot sets their request to now. Answers 204
  // with VOICE_STATE_UPDATE. 10065 for someone not in voice, as for Get; 50013 for a
  // missing permission is inferred. A channel that isn't the user's stage has no documented code:
  // a Gap. The "present or future" check on a raised hand isn't modelled, since discord.js stamps
  // it before sending.
  rest.route(
    "PATCH",
    "/guilds/:guildId/voice-states/:userId",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const self = req.params.userId === "@me";
      const userId = self ? state.bot.id : req.params.userId!;
      const voice = voiceStateOf(mock, guild, userId);
      if (!voice) return respond.error(404, 10065, "Unknown Voice State");
      const body = (req.body ?? {}) as {
        channel_id?: string;
        suppress?: boolean;
        request_to_speak_timestamp?: string | null;
        silent?: boolean;
      };
      const allowed = self
        ? ["channel_id", "suppress", "request_to_speak_timestamp", "silent"]
        : ["channel_id", "suppress"];
      const other = Object.keys(body).find((k) => !allowed.includes(k));
      if (other) return rest.gap(`PATCH voice state ${other}`);
      const channel = state.requireChannel(voice.channel_id!);
      if (
        body.channel_id !== channel.id ||
        channel.type !== ChannelType.GuildStageVoice
      )
        return rest.gap("a voice state change outside the user's stage");
      const perms = computePermissions(state, guild, state.bot.id, channel);
      const unsuppressing = body.suppress === false;
      if ((!self || unsuppressing) && !(perms & Permission.MuteMembers))
        return respond.missingPermissions();
      const raising = !!body.request_to_speak_timestamp;
      if (raising && !(perms & Permission.RequestToSpeak))
        return respond.missingPermissions();
      const isBot = !!state.users.get(userId)?.bot;
      setVoiceState(mock, guild, userId, {
        suppress: body.suppress,
        requestToSpeakTimestamp:
          body.suppress === true
            ? null
            : unsuppressing && !isBot
              ? new Date().toISOString()
              : body.request_to_speak_timestamp,
      });
      return respond.noContent();
    }),
  );

  // List Voice Regions and List Guild Voice Regions (docs.discord.food/resources/voice). The list
  // is what contract run 45916746107 got for both routes. `optimal` is "the closest to the
  // current user's client": us-west for that run's machine, kept as it was.
  rest.route(
    "GET",
    "/voice/regions",
    authed(() => respond.json(VOICE_REGIONS)),
  );
  rest.route(
    "GET",
    "/guilds/:guildId/regions",
    authed((req) =>
      state.guilds.has(req.params.guildId!)
        ? respond.json(VOICE_REGIONS)
        : respond.error(404, 10004, "Unknown Guild"),
    ),
  );

  // Set Voice Channel Status (Discord's resources/channel, docs.discord.food/resources/channel):
  // SET_VOICE_CHANNEL_STATUS, "and additionally the MANAGE_CHANNELS permission if the current user
  // is not connected to the voice channel"; up to 500 characters; fires Voice Channel Status
  // Update. On the test guild (2026-12-29) null, "" and no status at all clear it to "", a number is
  // taken as text, the same status again is sent again, a channel nobody is in keeps its status, and
  // a text channel answers 50024. 50013 for a missing permission is inferred, not checked.
  rest.route(
    "PUT",
    "/channels/:channelId/voice-status",
    authed((req) => {
      const channel = state.channels.get(req.params.channelId!);
      if (!channel) return respond.unknownChannel();
      if (channel.type !== ChannelType.GuildVoice)
        return respond.wrongChannelType();
      const guild = state.requireGuild(channel.guild_id!);
      const connected =
        voiceStateOf(mock, guild, state.bot.id)?.channel_id === channel.id;
      const denied = mock.checkBotPerms(
        channel,
        Permission.SetVoiceChannelStatus |
          (connected ? 0n : Permission.ManageChannels),
      );
      if (denied) return denied;
      const { status } = (req.body ?? {}) as { status?: unknown };
      const text = status == null ? "" : String(status);
      const refused = formError(tooLong(["status"], text, 500));
      if (refused) return refused;
      setVoiceSession(mock, guild, channel.id, { status: text });
      return respond.noContent();
    }),
  );
}

/** 20 ms of a 400 Hz tone, encoded by libopus (48 kHz, stereo). */
const TONE = Buffer.from(
  "TIgCdBkJgIg69RSNbdVUXeJKBKHhG03w7cT0321WHlZlrgHtvVZ0f0uX3El5zuiGoCpdkewX",
  "base64",
);
const READY_WITHIN_MS = 2000;

/**
 * `user` speaks in the voice channel they're in, for the bot to hear: `frames` of Opus, or a second of a
 * tone. Resolves once it's all sent.
 */
export async function speak(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  frames: Uint8Array[] = Array.from({ length: 50 }, () => TONE),
) {
  const cant = (why: string) =>
    new Error(`discordjs-test-kit: ${user.username} can't speak: ${why}`);
  const voice = voiceStateOf(mock, guild, user.id);
  if (!voice?.channel_id)
    throw cant("they aren't in voice. Call joinVoice first");
  const channel = mock.state.requireChannel(voice.channel_id);
  const name = channel.name ?? channel.id;
  if (voice.mute) throw cant("they're muted");
  if (voice.suppress) throw cant(`they're in the audience of ${name}`);
  const perms = computePermissions(mock.state, guild, user.id, channel);
  if (!(perms & Permission.Speak))
    throw cant(`they don't have Speak in ${name}`);

  // A command that makes the bot join can be answered before its connection is ready.
  const deadline = wall.now() + READY_WITHIN_MS;
  const ready = () => {
    const session = mock.voiceServer.sessions.get(guild.id);
    return session?.channelId === channel.id && session.socket && session.mode
      ? session
      : undefined;
  };
  while (!ready() && wall.now() < deadline)
    await new Promise<void>((resolve) => wall.setTimeout(resolve, 10));
  const session = ready();
  if (!session)
    throw cant(
      `the bot has no voice connection in ${name}, so it can't hear them`,
    );
  // That Discord sends no sound to someone deafened is inferred, not checked. @discordjs/voice joins deafened
  // by default (joinVoiceChannel's selfDeaf).
  const bot = voiceStateOf(mock, guild, mock.state.bot.id);
  if (bot?.self_deaf || bot?.deaf)
    throw cant(
      bot.self_deaf
        ? "the bot joined deafened, so it hears nobody. joinVoiceChannel does that unless it's given selfDeaf: false"
        : "the bot was deafened, so it hears nobody",
    );
  if (session.mode !== "aead_aes256_gcm_rtpsize")
    throw cant(
      `the bot's voice connection uses ${session.mode}, and the kit only sends aead_aes256_gcm_rtpsize`,
    );
  await mock.voiceServer.speak(session, user.id, frames);
}
