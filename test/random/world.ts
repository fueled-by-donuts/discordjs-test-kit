import { once } from "node:events";
import { Client, Events, GatewayIntentBits, type Guild } from "discord.js";
import { createDiscord, type Discord, type Member } from "../../src/index.js";
import { sees } from "../../src/internal/access.js";
import type { Gateway } from "../../src/internal/gateway.js";
import type { DiscordMock } from "../../src/internal/mock.js";
import {
  ALL_PERMISSIONS,
  computePermissions,
  Permission,
} from "../../src/internal/payloads.js";
import type { GuildRecord } from "../../src/internal/state.js";

export const ALL_INTENTS = Object.values(GatewayIntentBits).reduce<number>(
  (all, bit) => (typeof bit === "number" ? all | bit : all),
  0,
);

/** mulberry32: the same seed gives the same numbers on every machine. */
export class Random {
  constructor(private seed: number) {}

  /** A whole number from 0 up to, and without, `below`. */
  int(below: number): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  }

  chance(percent: number) {
    return this.int(100) < percent;
  }

  /** One of `items`. With none, the action has nothing to act on and is skipped. */
  pick<T>(items: Iterable<T>): T {
    const list = [...items];
    if (!list.length) throw new Nothing();
    return list[this.int(list.length)]!;
  }

  some<T>(items: readonly T[], percent = 40): T[] {
    return items.filter(() => this.chance(percent));
  }
}

/** What an action throws when the server has nothing it could act on. */
export class Nothing extends Error {}

/** Every gateway event up to now has reached `client`, and discord.js has handled it. */
class Listener {
  session = "";
  seq = 0;
  constructor(client: Client, botId: string, takenBack: Set<string>) {
    // Client#_handlePacket handles a packet right after emitting it here, in the same call.
    client.on(Events.Raw, (packet) => {
      if (packet.t === "READY") this.session = packet.d.session_id;
      if (packet.s !== null) this.seq = packet.s;
      if (packet.t === "MESSAGE_REACTION_REMOVE" && packet.d.user_id === botId)
        takenBack.add(`${packet.d.message_id} ${packet.d.emoji.name}`);
    });
  }
}

export interface World {
  discord: Discord;
  mock: DiscordMock;
  record: GuildRecord;
  /** The bot, which acts. REST answers change its cache too. */
  bot: Client;
  /** The bot's second connection, which sends nothing: its cache comes from events alone. */
  listener: Client;
  guild: Guild;
  owner: Member;
  members: Member[];
  /** Requests the bot has open, and what each was. */
  open: Set<Promise<unknown>>;
  /** Everything that isn't a refusal: a crash, a 5xx. */
  crashes: unknown[];
  /** Channels the bot couldn't view at some point: it missed what happened there. */
  missed: Set<string>;
  /** Channels whose invites the bot didn't hear of at some point: that takes Manage Channels. */
  uninvited: Set<string>;
  /** The reactions the bot took back, as "message emoji". */
  takenBack: Set<string>;
  settle(): Promise<void>;
  /** Notes which channels the bot can't view now. */
  look(): void;
  close(): Promise<void>;
}

/** The bot without Administrator, so that Discord refuses some of what it does. */
export const LIMITED =
  Permission.ViewChannel |
  Permission.ManageRoles |
  Permission.ManageChannels |
  Permission.ManageMessages |
  Permission.ManageThreads |
  Permission.KickMembers |
  Permission.ManageNicknames |
  Permission.ModerateMembers |
  Permission.AddReactions |
  Permission.CreatePublicThreads;

export async function createWorld(admin: boolean): Promise<World> {
  // The crash check is ours: a refused request is what half of these actions get.
  const discord = await createDiscord({ failOnBotErrors: false });
  const mock = discord["mock"];
  const server = discord.guild("Server", { community: true });
  const record = mock.state.requireGuild(server.id);
  const lounge = discord.category(server, "Lounge");
  discord.textChannel(server, "general", lounge);
  discord.textChannel(server, "random");
  discord.voiceChannel(server, "Voice");
  discord.forum(server, "help", ["Solved", "Open"]);
  discord.stageChannel(server, "Stage");
  discord.announcementChannel(server, "news");
  const low = discord.role(server, "low");
  const owner = discord.owner(server);
  const members = [
    owner,
    discord.member(server, "Alice", { roles: [low] }),
    discord.member(server, "Bob"),
    discord.member(server, "Helper", { bot: true }),
  ];
  const options = {
    intents: ALL_INTENTS,
    ...discord.clientOptions,
    // discord.js would wait after 50 requests in a second.
    rest: {
      ...discord.clientOptions.rest,
      globalRequestsPerSecond: Number.POSITIVE_INFINITY,
    },
  };
  const bot = new Client(options);
  const listener = new Client(options);
  const takenBack = new Set<string>();
  const listeners = [bot, listener].map(
    (client) => new Listener(client, mock.state.bot.id, takenBack),
  );
  await discord.start(bot, {
    permissions: admin ? ALL_PERMISSIONS : LIMITED,
  });
  // Above the bot's role, out of its reach.
  members.push(discord.member(server, "Mod", { permissions: ALL_PERMISSIONS }));
  const ready = once(listener, Events.ClientReady);
  await listener.login(discord.token);
  await ready;

  const sessions = (mock.gateway as Gateway)["sessions"];
  const open = new Set<Promise<unknown>>();
  const world: World = {
    discord,
    mock,
    record,
    bot,
    listener,
    guild: bot.guilds.cache.get(server.id)!,
    owner,
    members,
    open,
    crashes: [],
    missed: new Set(),
    uninvited: new Set(),
    takenBack,
    async settle() {
      while (open.size) await Promise.all(open);
      const behind = () =>
        listeners.some((l) => {
          const session = sessions.get(l.session);
          return !session || session.seq !== l.seq;
        });
      const until = Date.now() + 2_000;
      while (behind()) {
        if (Date.now() > until) throw new Error("an event never arrived");
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
    look() {
      const { id } = mock.state.bot;
      for (const channel of mock.state.channels.values()) {
        if (!sees(mock.state, id, channel)) world.missed.add(channel.id);
        if (!(allowed(world, id, channel.id) & Permission.ManageChannels))
          world.uninvited.add(channel.id);
      }
    },
    async close() {
      await Promise.allSettled(open);
      await listener.destroy();
      await discord["close"]();
      // `createDiscord` closes it again when the test ends.
      discord["close"] = () => Promise.resolve();
    },
  };
  await world.settle();
  world.look();
  return world;
}

export const allowed = (world: World, userId: string, channelId?: string) =>
  computePermissions(
    world.mock.state,
    world.record,
    userId,
    channelId ? world.mock.state.channels.get(channelId) : undefined,
  );
