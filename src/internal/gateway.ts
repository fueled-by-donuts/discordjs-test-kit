import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { constants as zlibConstants, createDeflate } from "node:zlib";
import {
  ApplicationFlags,
  GatewayDispatchEvents,
  GatewayIntentBits,
  GatewayOpcodes,
  ChannelType,
  MessageFlags,
  type APIChannel,
  type APIGuildScheduledEvent,
  type APIMessage,
  type GatewaySendPayload,
  type GatewayVoiceStateUpdateData,
} from "discord-api-types/v10";
import { WebSocketServer, type WebSocket } from "ws";
import { gatewayShows, overGateway, reachesThread, sees } from "./access.js";
import {
  guildCreatePayload,
  onlinePresences,
  soundboardSoundsOf,
  withoutContent,
} from "./payloads.js";
import { shardOf } from "./snowflake.js";
import type { DiscordState, GuildRecord } from "./state.js";

const PRIVILEGED =
  GatewayIntentBits.GuildMembers |
  GatewayIntentBits.GuildPresences |
  GatewayIntentBits.MessageContent;

/**
 * resources/application#application-object-application-flags: the intents turned on in the developer
 * portal, as the flags an app under 100 servers has (the test guild's app had all three, 2026-12-29).
 */
export const applicationFlags = (privilegedIntents: number) =>
  (privilegedIntents & GatewayIntentBits.GuildPresences
    ? ApplicationFlags.GatewayPresenceLimited
    : 0) |
  (privilegedIntents & GatewayIntentBits.GuildMembers
    ? ApplicationFlags.GatewayGuildMembersLimited
    : 0) |
  (privilegedIntents & GatewayIntentBits.MessageContent
    ? ApplicationFlags.GatewayMessageContentLimited
    : 0);

// Captured at import, before a test can fake timers.
const realSetImmediate = globalThis.setImmediate;

interface Session {
  id: string;
  intents: number;
  /** [shard_id, num_shards], as sent when identifying. */
  shard: [number, number];
  seq: number;
  socket: WebSocket | null;
  /** Dispatches emitted while the socket was down, replayed on RESUME like Discord does. */
  missed: unknown[];
  /** Dispatches waiting for the bot to read READY. */
  held?: unknown[] | undefined;
}

/**
 * opcodes-and-close-codes, 4010: "You sent us an invalid shard when identifying". That it covers an id
 * outside 0 to num_shards - 1 (events/gateway#sharding: "zero-based") is inferred. The one case the docs
 * give, a bot in 150,000 guilds with the wrong shard count, isn't modelled.
 */
const validShard = ([id, count]: readonly [number, number]) =>
  Number.isInteger(id) && Number.isInteger(count) && id >= 0 && id < count;

/** Whether a shard is sent what happens in `guildId`, or outside any guild when undefined. */
const covers = ([id, count]: Session["shard"], guildId?: string) =>
  id === (guildId ? shardOf(guildId, count) : 0);

export interface GatewayOptions {
  token: string;
  /** Privileged intents "enabled in the developer portal". Identify asking for others closes with 4014. */
  privilegedIntents: number;
  /** Records something the bot asked for that the Mock doesn't model, so the test fails on it. */
  recordGap: (what: string) => void;
  /** Records something the bot got wrong that Discord doesn't answer. */
  recordMistake: (what: string) => void;
  /** Called on every Dispatch, for the Journal and to tell when the bot has something to react to. */
  onDispatch?: (t: string, d: unknown) => void;
  /** Op 4 from the bot; `reply` dispatches to the session that sent it alone. */
  onVoiceStateUpdate?: (
    d: GatewayVoiceStateUpdateData,
    reply: (t: string, d: unknown) => void,
  ) => void;
}

export class Gateway {
  private wss = new WebSocketServer({ noServer: true });
  private sessions = new Map<string, Session>();
  /** Sockets that connected while the Gateway is down, each waiting for its HELLO. */
  private held: (() => void)[] = [];
  private down = false;
  url = "";

  constructor(
    private state: DiscordState,
    private options: GatewayOptions,
  ) {
    this.wss.on("connection", (socket, req) => this.onConnection(socket, req));
  }

  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    this.wss.handleUpgrade(req, socket, head, (ws) =>
      this.wss.emit("connection", ws, req),
    );
  }

  private onConnection(socket: WebSocket, req: IncomingMessage) {
    const params = new URL(req.url!, "http://localhost").searchParams;
    // zstd-stream and ETF aren't modelled. No close code says "unsupported": @discordjs/ws resumes on
    // 4000 (WebSocketShard.onClose), so the bot reconnects in a loop. The Gap is what fails the test.
    const compress = params.get("compress");
    if (
      (compress && compress !== "zlib-stream") ||
      params.get("encoding") === "etf"
    ) {
      this.options.recordGap(`gateway ${req.url}`);
      socket.close(
        4000,
        `discordjs-test-kit: unsupported ${compress ? "compress" : "encoding"} (${req.url})`,
      );
      return;
    }
    if (compress) this.compressed.set(socket, zlibStream(socket));
    const send = (payload: unknown) => this.write(socket, payload);
    const hello = () => {
      if (socket.readyState !== socket.OPEN) return;
      send({
        op: GatewayOpcodes.Hello,
        d: { heartbeat_interval: 41_250 },
        s: null,
        t: null,
      });
    };
    // A bot reconnecting during an outage waits on HELLO; @discordjs/ws gives it 60s (helloTimeout).
    if (this.down) this.held.push(hello);
    else hello();

    let session: Session | undefined;
    socket.on("message", (raw) => {
      let payload: GatewaySendPayload;
      try {
        payload = JSON.parse(raw.toString());
      } catch {
        // docs.discord.food/gateway/opcodes-and-close-codes: 4002 "You sent an invalid payload".
        socket.close(4002, "Error while decoding payload.");
        return;
      }
      const { op, d } = payload;
      if (session && this.onOtherShard(session, op, d)) return;
      switch (op) {
        case GatewayOpcodes.Heartbeat:
          // docs.discord.food/gateway/gateway-events#heartbeat-ack: d is null.
          send({ op: GatewayOpcodes.HeartbeatAck, d: null });
          return;
        case GatewayOpcodes.Identify: {
          if (
            d.token !== this.options.token &&
            d.token !== `Bot ${this.options.token}`
          ) {
            socket.close(4004, "Authentication failed.");
            return;
          }
          const disallowed =
            d.intents & PRIVILEGED & ~this.options.privilegedIntents;
          if (disallowed) {
            socket.close(4014, "Disallowed intent(s).");
            return;
          }
          if (d.shard && !validShard(d.shard)) {
            socket.close(4010, "Invalid shard.");
            return;
          }
          // events/gateway-events#identify-structure: `shard` is optional.
          const shard: Session["shard"] = d.shard ? [...d.shard] : [0, 1];
          session = {
            id: randomBytes(16).toString("hex"),
            intents: d.intents,
            shard,
            seq: 0,
            socket,
            missed: [],
          };
          this.sessions.set(session.id, session);
          // events/gateway-events#ready-ready-event-fields, guilds: "When sharding is used they are
          // filtered to that shard."
          const guilds = [...this.state.guilds.values()].filter(
            (g) => this.state.botIn(g.id) && covers(shard, g.id),
          );
          this.send(session, GatewayDispatchEvents.Ready, {
            v: 10,
            // READY's user is the full bot user: flags and account fields, no public_flags.
            user: {
              ...this.state.bot,
              public_flags: undefined,
              flags: 0,
              verified: true,
              mfa_enabled: false,
              email: null,
            },
            guilds: guilds.map((g) => ({ id: g.id, unavailable: true })),
            session_id: session.id,
            resume_gateway_url: this.url,
            // "if sent when identifying".
            shard: d.shard,
            application: {
              id: this.state.applicationId,
              flags: applicationFlags(this.options.privilegedIntents),
            },
          });
          this.afterReady(session);
          // gateway-events#guild-create, scenario 1: "Guilds that are unavailable due to an outage
          // will send a Guild Delete event."
          for (const guild of guilds)
            if (this.state.outages.has(guild.id))
              this.send(session, GatewayDispatchEvents.GuildDelete, {
                id: guild.id,
                unavailable: true,
              });
            else this.sendGuild(session, guild);
          return;
        }
        case GatewayOpcodes.Resume: {
          // docs.discord.food/gateway/gateway-events#resume carries the token like identify does.
          if (d.token !== this.options.token) {
            socket.close(4004, "Authentication failed.");
            return;
          }
          const existing = this.sessions.get(d.session_id);
          if (!existing) {
            send({ op: GatewayOpcodes.InvalidSession, d: false });
            return;
          }
          session = existing;
          session.socket = socket;
          for (const missed of session.missed.splice(0))
            this.write(socket, missed);
          this.send(session, GatewayDispatchEvents.Resumed, null);
          return;
        }
        case GatewayOpcodes.RequestGuildMembers:
          if (session) this.requestGuildMembers(session, d);
          return;
        // docs.discord.food/topics/gateway-events, Update Presence: no reply to the sender is
        // documented, and discord.js's ClientPresence.set doesn't wait for one. Nothing in the Model
        // shows a presence, so it is accepted and dropped. The 5 per 20s limit isn't modelled.
        // Inferred, not checked against Discord.
        case GatewayOpcodes.PresenceUpdate:
          return;
        // docs.discord.food/gateway/gateway-events#request-soundboard-sounds: a Soundboard Sounds
        // event "for every guild in response". A guild the bot doesn't hear is unchecked: a Gap.
        case GatewayOpcodes.RequestSoundboardSounds:
          if (session) this.requestSoundboardSounds(session, d);
          return;
        case GatewayOpcodes.RequestChannelInfo:
          // The test guild closed the connection when `fields` was missing (2026-12-29).
          if (!Array.isArray(d.fields))
            socket.close(4002, "Error while decoding payload.");
          else if (session) this.requestChannelInfo(session, d);
          return;
        // topics/voice-connections#retrieving-voice-server-information: the bot joins, moves or
        // leaves voice; Discord answers with VOICE_STATE_UPDATE and VOICE_SERVER_UPDATE.
        case GatewayOpcodes.VoiceStateUpdate:
          if (session && this.options.onVoiceStateUpdate) {
            const to = session;
            this.options.onVoiceStateUpdate(d, (t, data) =>
              this.send(to, t, data),
            );
          } else this.options.recordGap(`gateway op ${op}`);
          return;
        default:
          this.options.recordGap(`gateway op ${op}`);
      }
    });
    socket.on("close", () => {
      if (session?.socket === socket) session.socket = null;
    });
  }

  /**
   * Records a Gap when `session` asks about a guild another shard has, whatever the op. discord.js asks
   * on the guild's own shard (Guild#shard); what Discord answers a bot that doesn't is unchecked.
   */
  private onOtherShard(session: Session, op: number, d: unknown) {
    const { guild_id: one, guild_ids: several } = (d ?? {}) as {
      guild_id?: string | string[];
      guild_ids?: string[];
    };
    const other = [one ?? [], several ?? []]
      .flat()
      .find((id) => this.state.guilds.has(id) && !covers(session.shard, id));
    if (!other) return false;
    this.options.recordGap(
      `gateway op ${op} on shard ${session.shard[0]} for guild ${other}, which shard ${shardOf(other, session.shard[1])} has`,
    );
    return true;
  }

  /**
   * Op 8, answered with GUILD_MEMBERS_CHUNK, up to 1000 members each. Discord's docs
   * (events/gateway-events#request-guild-members): one guild_id per request; the whole list
   * (query "") needs GUILD_MEMBERS; a `query` is a username prefix capped at 100 members;
   * `user_ids` is capped at 100 and unknown ids come back in `not_found`; presences need
   * GUILD_PRESENCES, else they're off, and hold the online members' (inferred). A query "" without
   * GUILD_MEMBERS gets no answer, whatever its `limit`, and the connection stays open; the other two
   * need no intent (test guild, 2026-12-31). What Discord does when another rule is broken is
   * unchecked: a Gap.
   */
  private requestGuildMembers(
    session: Session,
    d: {
      guild_id: string | string[];
      query?: string;
      limit?: number;
      presences?: boolean;
      user_ids?: string | string[];
      nonce?: string;
    },
  ) {
    if (Array.isArray(d.guild_id) && d.guild_id.length !== 1)
      return this.options.recordGap("gateway op 8 with several guild_ids");
    const guildId = Array.isArray(d.guild_id) ? d.guild_id[0]! : d.guild_id;
    const guild = this.state.guilds.get(guildId);
    if (!guild)
      return this.options.recordGap(
        `gateway op 8 for unknown guild ${guildId}`,
      );
    const all = [...guild.members.values()];
    let members: typeof all;
    let notFound: string[] | undefined;
    if (d.user_ids !== undefined) {
      const ids = [d.user_ids].flat().slice(0, 100);
      members = all.filter((m) => ids.includes(m.user.id));
      notFound = ids.filter((id) => !guild.members.has(id));
    } else if (d.query === "") {
      if (!(session.intents & GatewayIntentBits.GuildMembers))
        // 2 minutes: the `time` of GuildMemberManager.fetch.
        return this.options.recordMistake(
          `the bot asked for every member of "${guild.name}" without the GuildMembers intent. Discord doesn't answer that, so guild.members.fetch() fails with GuildMembersTimeout after 2 minutes`,
        );
      if (!d.limit && this.refusesMembers(session, guildId, d.nonce)) return;
      members = d.limit ? all.slice(0, d.limit) : all;
    } else if (d.query !== undefined) {
      // Whatever the case, as the test guild matched it (2026-12-29).
      const prefix = d.query.toLowerCase();
      members = all
        .filter((m) => m.user.username.toLowerCase().startsWith(prefix))
        .slice(0, Math.min(d.limit || 100, 100));
    } else {
      return this.options.recordGap("gateway op 8 without query or user_ids");
    }
    const withPresences =
      d.presences && session.intents & GatewayIntentBits.GuildPresences;
    const chunkCount = Math.max(1, Math.ceil(members.length / 1000));
    for (let index = 0; index < chunkCount; index++) {
      const chunk = members.slice(index * 1000, (index + 1) * 1000);
      this.send(session, GatewayDispatchEvents.GuildMembersChunk, {
        guild_id: guild.id,
        members: chunk,
        chunk_index: index,
        chunk_count: chunkCount,
        ...(notFound?.length && index === 0 ? { not_found: notFound } : {}),
        ...(withPresences
          ? {
              presences: onlinePresences(
                this.state,
                guild,
                chunk.map((m) => m.user.id),
              ),
            }
          : {}),
        ...(d.nonce !== undefined ? { nonce: d.nonce } : {}),
      });
    }
  }

  /** When the bot last got a guild's whole member list, by guild. */
  private readonly membersSentAt = new Map<string, number>();

  /**
   * Asking for every member is limited to "1 request per guild per bot every 30 seconds" (change-log
   * #introducing-rate-limit-when-requesting-all-guild-members). RATE_LIMITED answers one that's too
   * early, which discord.js turns into a GatewayRateLimitError. On the test guild (2026-12-31) only a request
   * without a `limit` counted, and a refused one didn't start the 30 seconds again.
   */
  private refusesMembers(session: Session, guildId: string, nonce?: string) {
    const now = Date.now();
    const left = (this.membersSentAt.get(guildId) ?? -Infinity) + 30_000 - now;
    if (left <= 0) {
      this.membersSentAt.set(guildId, now);
      return false;
    }
    this.send(session, GatewayDispatchEvents.RateLimited, {
      opcode: GatewayOpcodes.RequestGuildMembers,
      retry_after: left / 1000,
      meta: { guild_id: guildId, ...(nonce !== undefined ? { nonce } : {}) },
    });
    return true;
  }

  /**
   * Op 43, answered with CHANNEL_INFO (events/gateway-events#request-channel-info). On the test guild
   * (2026-12-29) every kind of channel is listed, without needing GUILDS; a field is left out until
   * the channel first had one, a field Discord doesn't know is ignored, and an unknown guild gets no
   * answer. That channels the bot can't view are left out is inferred, not checked.
   */
  private requestChannelInfo(
    session: Session,
    d: { guild_id: string; fields: string[] },
  ) {
    const guild = this.state.guilds.get(d.guild_id);
    if (!guild || !this.hears(guild.id)) return;
    this.send(session, GatewayDispatchEvents.ChannelInfo, {
      guild_id: guild.id,
      channels: guild.channelIds
        .filter((id) =>
          sees(this.state, this.state.bot.id, this.state.channels.get(id)!),
        )
        .map((id) => ({
          ...Object.fromEntries(
            Object.entries(this.state.voiceSessions.get(id) ?? {}).filter(
              ([field]) => d.fields.includes(field),
            ),
          ),
          id,
        })),
    });
  }

  private requestSoundboardSounds(
    session: Session,
    d: { guild_ids: string[] },
  ) {
    for (const guildId of d.guild_ids) {
      const guild = this.state.guilds.get(guildId);
      if (!guild || !this.hears(guildId)) {
        this.options.recordGap(`gateway op 31 for guild ${guildId}`);
        continue;
      }
      this.send(session, GatewayDispatchEvents.SoundboardSounds, {
        guild_id: guild.id,
        soundboard_sounds: soundboardSoundsOf(guild),
      });
    }
  }

  /** Dispatches waiting for the bot to read the answer to the request that caused them, or one before. */
  private late: (() => void)[] = [];
  private answersOut = 0;

  /**
   * Runs a request, and keeps what it dispatches back until `answered` resolves. Dispatches stay in order,
   * so those of anything else that happens meanwhile wait too.
   */
  async afterAnswer(run: () => Promise<void>, answered: () => Promise<void>) {
    this.answersOut++;
    try {
      await run();
      await answered();
    } finally {
      if (--this.answersOut === 0)
        for (const send of this.late.splice(0)) send();
    }
  }

  private send(session: Session, t: string, d: unknown) {
    if (!this.answersOut) return this.sendNow(session, t, d);
    // As it was when it happened: the Model goes on changing.
    const then = structuredClone(d);
    this.late.push(() => this.sendNow(session, t, then));
  }

  private sendNow(session: Session, t: string, d: unknown) {
    const payload = { op: GatewayOpcodes.Dispatch, t, s: ++session.seq, d };
    this.options.onDispatch?.(t, d);
    if (session.held) session.held.push(payload);
    else if (session.socket) this.write(session.socket, payload);
    else session.missed.push(payload);
  }

  /**
   * Holds what follows READY until the bot has read READY. The guilds come after it, "lazily"
   * (events/gateway-events#ready), so on Discord `client.login()` resolves before `clientReady`: written
   * together they are read together, and a `clientReady` handler runs before the code after `login()`.
   */
  private afterReady(session: Session) {
    session.held = [];
    // One turn may end before the socket is read; the second starts after it was.
    realSetImmediate(() =>
      realSetImmediate(() => {
        const held = session.held!;
        session.held = undefined;
        for (const payload of held)
          if (session.socket) this.write(session.socket, payload);
          else session.missed.push(payload);
      }),
    );
  }

  /** Sockets that asked for zlib-stream transport compression, each with its own deflate context. */
  private compressed = new WeakMap<WebSocket, (text: string) => void>();

  private write(socket: WebSocket, payload: unknown) {
    const text = JSON.stringify(payload);
    const compress = this.compressed.get(socket);
    if (compress) compress(text);
    else socket.send(text);
  }

  /** GUILD_CREATE for a guild created after the bot connected (docs: scenario 3, "joins a new guild"). */
  announceGuild(guild: GuildRecord) {
    for (const session of this.sessionsFor(guild.id))
      this.sendGuild(session, guild);
  }

  /**
   * The sessions a Dispatch goes to: a guild's to its shard, any other to shard 0. events/gateway#sharding:
   * "Gateway events that do not contain a `guild_id` will only be sent to the first shard (`shard_id: 0`).
   * This includes Direct Message (DM), subscription and entitlement events."
   */
  private sessionsFor(guildId?: string) {
    return [...this.sessions.values()].filter((session) =>
      covers(session.shard, guildId),
    );
  }

  private sendGuild(session: Session, guild: GuildRecord) {
    this.send(
      session,
      GatewayDispatchEvents.GuildCreate,
      guildCreatePayload(this.state, guild, session.intents),
    );
    this.shown.set(guild.id, this.shownIn(guild));
  }

  /** The channels each guild's bot was last sent in full, by guild id. */
  private shown = new Map<string, Set<string>>();

  private shownIn(guild: GuildRecord) {
    return new Set(
      guild.channelIds.filter((id) =>
        gatewayShows(this.state, this.state.requireChannel(id)),
      ),
    );
  }

  /**
   * What the bot is sent of `d`: a channel it can't view arrives without its details, and what happens
   * in one doesn't arrive at all (topics/permissions, VIEW_CHANNEL; topics/threads, private threads).
   */
  private seenByBot(t: string, d: unknown): unknown {
    const { state } = this;
    const bot = state.bot.id;
    switch (t) {
      case GatewayDispatchEvents.ChannelCreate:
      case GatewayDispatchEvents.ChannelUpdate:
      case GatewayDispatchEvents.ChannelDelete:
        return overGateway(state, d as APIChannel);
      case GatewayDispatchEvents.ThreadCreate:
      case GatewayDispatchEvents.ThreadUpdate:
      case GatewayDispatchEvents.ThreadDelete: {
        const thread = d as APIChannel & { parent_id: string };
        const parent = state.channels.get(thread.parent_id);
        return parent &&
          sees(state, bot, parent) &&
          reachesThread(state, bot, { ...thread, thread_metadata: {} } as never)
          ? d
          : undefined;
      }
      case GatewayDispatchEvents.ThreadMembersUpdate: {
        const { id, removed_member_ids: removed } = d as {
          id: string;
          removed_member_ids?: string[];
        };
        return removed?.includes(bot) ||
          sees(state, bot, state.requireChannel(id))
          ? d
          : undefined;
      }
      // The test guild sent none of them for an event in a voice channel the bot can't view (2027-01-01).
      case GatewayDispatchEvents.GuildScheduledEventCreate:
      case GatewayDispatchEvents.GuildScheduledEventUpdate:
      case GatewayDispatchEvents.GuildScheduledEventDelete: {
        const channel = state.channels.get(
          (d as APIGuildScheduledEvent).channel_id ?? "",
        );
        return !channel || sees(state, bot, channel) ? d : undefined;
      }
    }
    if (
      !t.startsWith("MESSAGE_") &&
      t !== GatewayDispatchEvents.TypingStart &&
      t !== GatewayDispatchEvents.ChannelPinsUpdate
    )
      return d;
    const channel = state.channels.get(
      (d as { channel_id: string }).channel_id,
    );
    return !channel || sees(state, bot, channel) ? d : undefined;
  }

  /**
   * After an event that can change what the bot sees: CHANNEL_UPDATE for each channel it's now shown
   * (resources/channel#channel-object-obfuscated-channels: an overwrite, its roles, a role's
   * permissions, or joining voice), then THREAD_LIST_SYNC with the channel's active threads it can
   * reach and its own members in them (gateway-events#thread-list-sync). The test guild sent both, in
   * that order, when the bot got a role back (2026-12-27), and nothing for a channel it stopped seeing.
   */
  private syncAccess(guild: GuildRecord, t: string, ds: unknown[]) {
    const bot = this.state.bot.id;
    const { user, user_id: userId } = ds[0] as {
      user?: { id: string };
      user_id?: string;
    };
    const changed = ds.map((d) => (d as { id?: string }).id);
    const mayChange =
      t === GatewayDispatchEvents.GuildRoleUpdate ||
      t === GatewayDispatchEvents.GuildRoleDelete ||
      (t === GatewayDispatchEvents.GuildMemberUpdate && user?.id === bot) ||
      (t === GatewayDispatchEvents.VoiceStateUpdate && userId === bot) ||
      t === GatewayDispatchEvents.ChannelCreate ||
      t === GatewayDispatchEvents.ChannelUpdate ||
      t === GatewayDispatchEvents.ChannelDelete;
    const before = this.shown.get(guild.id);
    if (!mayChange || !before) return;
    const now = this.shownIn(guild);
    this.shown.set(guild.id, now);
    for (const id of now) {
      if (before.has(id)) continue;
      const channel = this.state.requireChannel(id);
      const news = !t.startsWith("CHANNEL_") || !changed.includes(id);
      if (news)
        this.dispatch(
          GatewayDispatchEvents.ChannelUpdate,
          channel,
          GatewayIntentBits.Guilds,
        );
      const holdsThreads = [
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
        ChannelType.GuildForum,
        ChannelType.GuildMedia,
      ].includes(channel.type);
      if (!holdsThreads || t === GatewayDispatchEvents.ChannelCreate) continue;
      const threads = [...this.state.channels.values()].filter(
        (thread) =>
          "thread_metadata" in thread &&
          thread.parent_id === id &&
          !thread.thread_metadata?.archived &&
          sees(this.state, bot, thread),
      );
      // A contract run heard no sync for a channel without open threads.
      if (!threads.length) continue;
      this.dispatch(
        GatewayDispatchEvents.ThreadListSync,
        {
          guild_id: guild.id,
          channel_ids: [id],
          threads,
          members: threads.flatMap(
            (thread) => this.state.threadMember(thread.id, bot) ?? [],
          ),
        },
        GatewayIntentBits.Guilds,
      );
    }
  }

  /** Whether the bot hears `guildId`'s events: it's in the guild, and the guild isn't in an outage. */
  private hears(guildId: string) {
    return this.state.botIn(guildId) && !this.state.outages.has(guildId);
  }

  /**
   * An outage takes `guild` away: GUILD_DELETE with `unavailable: true`, then nothing from it until
   * `endOutage`, which sends GUILD_CREATE (gateway-events#guild-delete, #guild-create scenario 2).
   */
  startOutage(guild: GuildRecord) {
    this.dispatch(
      GatewayDispatchEvents.GuildDelete,
      { id: guild.id, unavailable: true },
      GatewayIntentBits.Guilds,
    );
    this.state.outages.add(guild.id);
  }

  endOutage(guild: GuildRecord) {
    this.state.outages.delete(guild.id);
    if (this.state.botIn(guild.id)) this.announceGuild(guild);
  }

  /** Dispatch to every session of its shard whose intents allow it. Nothing from a guild the bot isn't in. */
  dispatch(t: string, d: unknown, requiredIntent?: number) {
    this.dispatchAll(t, [d], requiredIntent);
  }

  /** One Dispatch for each of `ds`, all in one guild, which changed together: a category and its channels. */
  dispatchAll(t: string, ds: unknown[], requiredIntent?: number) {
    const guildId = (ds[0] as { guild_id?: string } | undefined)?.guild_id;
    if (guildId && !this.hears(guildId)) return;
    // Both name the guild in `id`. GUILD_CREATE, the third, goes through announceGuild.
    const aboutGuild =
      t === GatewayDispatchEvents.GuildUpdate ||
      t === GatewayDispatchEvents.GuildDelete;
    const sessions = this.sessionsFor(
      aboutGuild ? (ds[0] as { id: string }).id : guildId,
    );
    for (const d of ds) {
      const seen = guildId ? this.seenByBot(t, d) : d;
      if (seen === undefined) continue;
      for (const session of sessions) {
        if (requiredIntent && !(session.intents & requiredIntent)) continue;
        this.send(session, t, seen);
      }
    }
    if (guildId) this.syncAccess(this.state.requireGuild(guildId), t, ds);
  }

  /** Like `dispatch`, with the payload built per session from its intents. */
  dispatchFor(
    t: string,
    guildId: string,
    requiredIntent: number,
    build: (intents: number) => unknown,
  ) {
    if (!this.hears(guildId)) return;
    for (const session of this.sessionsFor(guildId))
      if (session.intents & requiredIntent)
        this.send(session, t, build(session.intents));
  }

  /**
   * MESSAGE_CREATE/UPDATE with Discord's intent rules (docs.discord.food/gateway/using-gateway#message-content-intent):
   * guild messages need GUILD_MESSAGES, DMs need DIRECT_MESSAGES, and without MESSAGE_CONTENT the
   * content, embeds, attachments, components and poll arrive empty unless the bot wrote the
   * message, is mentioned, or it's a DM. Extra fields per gateway-events#message-object-extra-fields.
   */
  dispatchMessage(
    t: "MESSAGE_CREATE" | "MESSAGE_UPDATE",
    message: APIMessage,
    /** Only the MESSAGE_CREATE of the message it was sent with carries a nonce. */
    { nonce }: { nonce?: string | number } = {},
  ) {
    // An ephemeral message lives only in the invoking user's client, so no bot's Gateway session
    // hears it, whichever route created or edited it. Inferred, not checked against Discord.
    if ((message.flags ?? 0) & MessageFlags.Ephemeral) return;
    const channel = this.state.requireChannel(message.channel_id);
    const guildId = "guild_id" in channel ? channel.guild_id : undefined;
    const inGuild = !!guildId;
    if (inGuild && !this.hears(guildId)) return;
    if (!sees(this.state, this.state.bot.id, channel)) return;
    const required = inGuild
      ? GatewayIntentBits.GuildMessages
      : GatewayIntentBits.DirectMessages;
    for (const session of this.sessionsFor(guildId)) {
      if (!(session.intents & required)) continue;
      const exempt =
        !inGuild ||
        message.author.id === this.state.bot.id ||
        message.mentions.some((u) => u.id === this.state.bot.id) ||
        session.intents & GatewayIntentBits.MessageContent;
      const member = inGuild
        ? this.state.guilds.get(guildId!)?.members.get(message.author.id)
        : undefined;
      const guild = guildId ? this.state.guilds.get(guildId) : undefined;
      const d = {
        ...(exempt ? message : withoutContent(message)),
        ...(nonce === undefined ? {} : { nonce }),
        ...(guildId ? { guild_id: guildId } : {}),
        channel_type: channel.type,
        ...(member ? { member: { ...member, user: undefined } } : {}),
        // In guilds each mentioned user carries its member, without `user`.
        mentions: message.mentions.map((u) => {
          const m = guild?.members.get(u.id);
          return m ? { ...u, member: { ...m, user: undefined } } : u;
        }),
      };
      this.send(session, t, d);
    }
  }

  /** Simulate Discord dropping the connection; discord.js should resume. */
  dropConnections() {
    for (const session of this.sessions.values()) {
      session.socket?.terminate();
      session.socket = null;
    }
  }

  /**
   * Discord goes away for long enough that every session expires: docs.discord.food/gateway/using-gateway#resuming
   * says a session whose replay buffer overfills is invalidated. Dispatches until `comeBack` reach no one.
   */
  goDown() {
    this.down = true;
    for (const session of this.sessions.values()) session.socket?.terminate();
    this.sessions.clear();
  }

  /**
   * Discord is back. A held bot gets HELLO, tries to RESUME, gets Invalid Session (d: false) because
   * its session is gone, and identifies again; @discordjs/ws handles op 9 that way (WebSocketShard.onMessage).
   */
  comeBack() {
    this.down = false;
    for (const hello of this.held.splice(0)) hello();
  }

  close() {
    for (const client of this.wss.clients) client.terminate();
    this.wss.close();
  }
}

/**
 * docs.discord.food/topics/gateway#transport-compression: with compress=zlib-stream every packet the
 * Gateway sends goes through one zlib context for the whole connection, each ending in the 4-byte
 * Z_SYNC_FLUSH suffix (00 00 ff ff) that tells the client a message is complete. The client sends
 * plain text. Packets are written in order: each waits for the previous flush.
 */
function zlibStream(socket: WebSocket): (text: string) => void {
  const deflate = createDeflate();
  let chunks: Buffer[] = [];
  deflate.on("data", (chunk: Buffer) => chunks.push(chunk));
  socket.on("close", () => deflate.destroy());
  let queue = Promise.resolve();
  return (text) => {
    queue = queue.then(
      () =>
        new Promise<void>((resolve) => {
          deflate.write(text);
          deflate.flush(zlibConstants.Z_SYNC_FLUSH, () => {
            const packet = Buffer.concat(chunks);
            chunks = [];
            if (socket.readyState === socket.OPEN) socket.send(packet);
            resolve();
          });
        }),
    );
  };
}
