/** `skipTime` moves the bot's whole clock: `Date` and the timers the bot set. */
import { AsyncLocalStorage } from "node:async_hooks";
import { connect, createServer, type AddressInfo } from "node:net";
import {
  setInterval as everyFromNode,
  setTimeout as sleep,
} from "node:timers/promises";
import { runInThisContext } from "node:vm";
import {
  Client,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Message,
  type TextChannel,
} from "discord.js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const nativeDate = Date;

afterEach(() => {
  vi.useRealTimers();
});

/** A server with a bot that runs `onMessage` for each post of a member and `onCommand` for /go. */
async function setUp(
  handlers: {
    onMessage?: (message: Message<true>) => unknown;
    onCommand?: (interaction: ChatInputCommandInteraction) => unknown;
  },
  options: { permissions?: bigint } = {},
) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  client.on(Events.MessageCreate, (message) => {
    if (!message.author.bot) void handlers.onMessage?.(message as never);
  });
  client.on(Events.InteractionCreate, (interaction) => {
    if (interaction.isChatInputCommand())
      void handlers.onCommand?.(interaction);
  });
  await discord.start(client, {
    commands: [
      new SlashCommandBuilder().setName("go").setDescription("Go").toJSON(),
    ],
    ...options,
  });
  const said = () =>
    discord
      .messages(general)
      .filter((m) => m.author.bot)
      .map((m) => m.content);
  return { discord, server, general, alice, client, said };
}

it("ends a cooldown the bot keeps with Date.now", async () => {
  // Arrange
  let usedAt = -Infinity;
  const { discord, general, alice } = await setUp({
    onCommand: (interaction) => {
      const ready = Date.now() - usedAt >= HOUR;
      if (ready) usedAt = Date.now();
      return interaction.reply(ready ? "Here you go" : "Not yet");
    },
  });
  await alice.runCommand(general, "go");
  const tooSoon = await alice.runCommand(general, "go");

  // Act
  await discord.skipTime(HOUR);
  const later = await alice.runCommand(general, "go");

  // Assert
  expect(tooSoon.content).toBe("Not yet");
  expect(later.content).toBe("Here you go");
});

it("sends a reminder set with setTimeout, and one that sleeps with node:timers/promises", async () => {
  // Arrange
  const { discord, general, alice, said } = await setUp({
    onMessage: (message) => {
      setTimeout(() => void message.channel.send("setTimeout"), 30 * MINUTE);
      void sleep(20 * MINUTE).then(() => message.channel.send("sleep"));
    },
  });
  alice.post(general, { content: "remind me" });

  // Act
  await discord.skipTime(HOUR);

  // Assert
  expect(said()).toEqual(["sleep", "setTimeout"]);
});

it("runs an interval once per period skipped, then keeps its rhythm", async () => {
  // Arrange
  const ticks: number[] = [];
  const { discord, general, alice } = await setUp({
    onMessage: () => {
      const timer = setInterval(() => ticks.push(Date.now()), 1_000);
      onTestFinished(() => clearInterval(timer));
    },
  });
  alice.post(general, { content: "start" });

  // Act
  await discord.skipTime(60_000);
  const skipped = ticks.length;
  await vi.waitFor(() => expect(ticks).toHaveLength(61), 2_000);

  // Assert
  expect(skipped).toBe(60);
  const gaps = ticks.slice(1).map((at, i) => at - ticks[i]!);
  // A busy machine can pause the bot between the timer firing and its read of the clock.
  const steady = gaps.slice(0, 59).map((gap) => Math.abs(gap - 1_000) < 50);
  expect(steady).not.toContain(false);
  // This one came in real time, so only the machine's load makes it late.
  expect(gaps[59]).toBeGreaterThan(950);
});

it("runs a loop over node:timers/promises' setInterval", async () => {
  // Arrange
  let ticks = 0;
  const stop = new AbortController();
  onTestFinished(() => stop.abort());
  const { discord, general, alice } = await setUp({
    onMessage: async () => {
      const loop = everyFromNode(MINUTE, undefined, { signal: stop.signal });
      try {
        for await (const tick of loop) ticks += tick === undefined ? 1 : 0;
      } catch {}
    },
  });
  alice.post(general, { content: "start" });

  // Act
  await discord.skipTime(10 * MINUTE);

  // Assert
  expect(ticks).toBe(10);
});

it("fires timers in due order, each reading the time it was due, with those they set", async () => {
  // Arrange
  const fired: [string, number][] = [];
  let from = 0;
  const note = (name: string) => () => fired.push([name, Date.now() - from]);
  const { discord, general, alice } = await setUp({
    onMessage: () => {
      from = Date.now();
      setTimeout(note("third"), 30 * MINUTE);
      setTimeout(note("first"), 10 * MINUTE);
      setTimeout(() => {
        note("second")();
        setTimeout(note("set by second"), 5 * MINUTE);
        setTimeout(note("too late"), HOUR);
      }, 20 * MINUTE);
    },
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(HOUR);

  // Assert
  const expected = {
    first: 10,
    second: 20,
    "set by second": 25,
    third: 30,
  };
  expect(fired.map(([name]) => name)).toEqual(Object.keys(expected));
  for (const [name, at] of fired) {
    const due = expected[name as keyof typeof expected] * MINUTE;
    // Within the few milliseconds the bot took to set them.
    expect(at).toBeGreaterThanOrEqual(due);
    expect(at).toBeLessThan(due + 50);
  }
});

it("lets one timer's requests land before the next fires", async () => {
  // Arrange: each run makes two requests, one after the other
  const seen: string[] = [];
  const { discord, general, alice, said } = await setUp({
    onMessage: (message) => {
      let run = 0;
      const timer = setInterval(async () => {
        const n = ++run;
        seen.push(`${n} starts`);
        const sent = await message.channel.send(`run ${n}`);
        await sent.edit(`run ${n}, done`);
        seen.push(`${n} ends`);
      }, MINUTE);
      onTestFinished(() => clearInterval(timer));
    },
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(10 * MINUTE);

  // Assert
  const runs = Array.from({ length: 10 }, (_, i) => i + 1);
  expect(seen).toEqual(runs.flatMap((n) => [`${n} starts`, `${n} ends`]));
  expect(said()).toEqual(runs.map((n) => `run ${n}, done`));
});

it("never lets Date go back while the bot answers a timer", async () => {
  // Arrange: the next timer is due right after, so the clock soon waits there. A busy machine can set
  // the two a few milliseconds apart, and Date runs that long.
  const read: number[] = [];
  const { discord, general, alice } = await setUp({
    onMessage: () => {
      setTimeout(() => {
        const until = performance.now() + 30;
        while (performance.now() < until) read.push(Date.now());
      }, HOUR);
      setTimeout(() => {}, HOUR);
    },
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(2 * HOUR);

  // Assert
  expect(read).toEqual([...read].sort((a, b) => a - b));
});

it("leaves a timer that isn't due with that much less to wait", async () => {
  // Arrange
  let firedAt = 0;
  const { discord, general, alice } = await setUp({
    onMessage: () => setTimeout(() => (firedAt = performance.now()), HOUR),
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(HOUR - 1_000);
  const skippedAt = performance.now();
  const before = firedAt;
  await vi.waitFor(() => expect(firedAt).not.toBe(0), 3_000);

  // Assert
  expect(before).toBe(0);
  // The wait before the skip, 100ms or more, counts too.
  expect(firedAt - skippedAt).toBeLessThan(1_500);
});

it("adds up over several skips", async () => {
  // Arrange
  const { discord, general, alice, said } = await setUp({
    onMessage: (message) =>
      setTimeout(() => void message.channel.send("Now"), HOUR),
  });
  alice.post(general, { content: "go" });
  await discord.skipTime(30 * MINUTE);
  await discord.skipTime(29 * MINUTE);
  const early = said();

  // Act
  await discord.skipTime(MINUTE);

  // Assert
  expect(early).toEqual([]);
  expect(said()).toEqual(["Now"]);
});

it("respects a timer the bot clears or refreshes", async () => {
  // Arrange: a debounce, pushed back by the bot's own timer half way
  const { discord, general, alice, said } = await setUp({
    onMessage: (message) => {
      const debounce = setTimeout(
        () => void message.channel.send("Quiet for 10 minutes"),
        10 * MINUTE,
      );
      const cleared = setTimeout(
        () => void message.channel.send("Never"),
        8 * MINUTE,
      );
      setTimeout(() => {
        debounce.refresh();
        clearTimeout(cleared);
      }, 5 * MINUTE);
    },
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(14 * MINUTE);
  const early = said();
  await discord.skipTime(2 * MINUTE);

  // Assert
  expect(early).toEqual([]);
  expect(said()).toEqual(["Quiet for 10 minutes"]);
});

it("fires a timer in the async context it was set in", async () => {
  // Arrange
  const requestId = new AsyncLocalStorage<string>();
  let read: string | undefined;
  const { discord, general, alice } = await setUp({
    onMessage: (message) =>
      requestId.run(message.content, () => {
        setTimeout(() => (read = requestId.getStore()), HOUR);
      }),
  });
  alice.post(general, { content: "abc" });

  // Act
  await discord.skipTime(HOUR);

  // Assert
  expect(read).toBe("abc");
});

it("ends a member's timeout", async () => {
  // Arrange
  const { discord, general, alice, client } = await setUp(
    { onCommand: (interaction) => interaction.reply("Hello") },
    { permissions: Permission.ModerateMembers },
  );
  const guild = client.guilds.cache.first()!;
  const member = await guild.members.fetch(alice.id);
  const muted = (await member.timeout(10 * MINUTE)).isCommunicationDisabled();
  expect(() => alice.post(general, { content: "hi" })).toThrow();

  // Act
  await discord.skipTime(10 * MINUTE);
  alice.post(general, { content: "I'm back" });

  // Assert
  expect(muted).toBe(true);
  expect((await guild.members.fetch(alice.id)).isCommunicationDisabled()).toBe(
    false,
  );
  expect(discord.messages(general).map((m) => m.content)).toEqual(["I'm back"]);
});

it("dates messages and accounts by the bot's clock", async () => {
  // Arrange
  const { discord, server, general, alice, client } = await setUp({});
  const startedAt = Date.now();
  const channel = client.channels.cache.get(general.id) as TextChannel;

  // Act
  await discord.skipTime(DAY);
  const message = await channel.send("A day later");
  const newcomer = discord.member(server, "Bob");
  const bob = await client.users.fetch(newcomer.id);
  const aliceAccount = await client.users.fetch(alice.id);

  // Assert
  expect(message.createdTimestamp - startedAt).toBeGreaterThanOrEqual(DAY);
  expect(bob.createdTimestamp - startedAt).toBeGreaterThanOrEqual(DAY);
  expect(aliceAccount.createdTimestamp).toBeLessThan(startedAt + MINUTE);
});

it("refuses an edit of a reply once its interaction's 15 minutes are over", async () => {
  // Arrange
  let interaction!: ChatInputCommandInteraction;
  const { discord, general, alice } = await setUp({
    onCommand: (received) => (interaction = received).reply("Pick one"),
  });
  const reply = await alice.runCommand(general, "go");
  await discord.skipTime(14 * MINUTE);
  await interaction.editReply("Still here");

  // Act
  await discord.skipTime(MINUTE);
  const refusals = await Promise.allSettled([
    interaction.editReply("Timed out"),
    interaction.followUp("Timed out"),
  ]);

  // Assert
  const refused = { reason: { code: 50027, status: 401 } };
  expect(refusals).toMatchObject([refused, refused]);
  expect(reply.content).toBe("Still here");
});

it("reads as one Date, in every way a bot makes one", async () => {
  // Arrange
  const { discord } = await setUp({});
  const before = new Date();
  class Stamp extends Date {}

  // Act
  await discord.skipTime(DAY);

  // Assert
  const now = Date.now();
  expect(now - before.getTime()).toBeGreaterThanOrEqual(DAY);
  expect(now - before.getTime()).toBeLessThan(DAY + MINUTE);
  expect(Math.abs(new Date().getTime() - now)).toBeLessThan(1_000);
  expect(Math.abs(Date.parse(Date()) - now)).toBeLessThan(2_000);
  expect(new Date(0).toISOString()).toBe("1970-01-01T00:00:00.000Z");
  expect(new Date(2026, 0, 2).getDate()).toBe(2);
  expect(before).toBeInstanceOf(Date);
  expect(new Date()).toBeInstanceOf(Date);
  expect(new Date()).toBeInstanceOf(nativeDate);
  expect(new Date().constructor).toBe(Date);
  expect(new Stamp(5)).toBeInstanceOf(Stamp);
  expect(new Stamp(5).getTime()).toBe(5);
  expect(Date.UTC(1970, 0)).toBe(0);
  expect(Date.name).toBe("Date");
});

describe("when a test ends", () => {
  const after: { now: number; date: DateConstructor }[] = [];
  let lateFirings = 0;

  it("(this one moves Date)", async () => {
    // Registered first, so it runs last: once the kit has shut down
    onTestFinished(() => {
      after.push({ now: Date.now(), date: Date });
    });
    const { discord } = await setUp({});
    await discord.skipTime(DAY);
    expect(Date).not.toBe(nativeDate);
  });

  it("puts Date back", () => {
    expect(after[0]!.date).toBe(nativeDate);
    expect(new Date().constructor).toBe(nativeDate);
    expect(Math.abs(Date.now() - after[0]!.now)).toBeLessThan(MINUTE);
  });

  let loop: NodeJS.Timeout | undefined;
  it("(this one leaves a loop running for the next test)", async () => {
    const { discord, general, alice } = await setUp({
      onMessage: () => {
        loop = setInterval(() => lateFirings++, HOUR);
      },
    });
    alice.post(general, { content: "go" });
    await discord.waitForIdle();
    // A skip nobody waited for, still under way when the test ends
    void discord.skipTime(DAY).catch(() => {});
  });

  it("leaves that loop alone in the next test's skip, which runs as usual", async () => {
    // Arrange
    onTestFinished(() => clearInterval(loop));
    const { discord, general, alice, said } = await setUp({
      onMessage: (message) =>
        setTimeout(() => void message.channel.send("Now"), HOUR),
    });
    alice.post(general, { content: "go" });
    await discord.waitForIdle();
    const before = lateFirings;
    const startedAt = Date.now();

    // Act
    await discord.skipTime(3 * HOUR);
    const skippedTo = Date.now();
    await sleep(50);

    // Assert
    expect(lateFirings).toBe(before);
    expect(said()).toEqual(["Now"]);
    expect(skippedTo - startedAt).toBeLessThan(3 * HOUR + MINUTE);
    expect(Date.now()).toBeGreaterThan(skippedTo);
  });
});

it.each([
  ["vi.setSystemTime", () => vi.setSystemTime("2026-03-01T12:00:00Z")],
  [
    "vi.useFakeTimers",
    () => vi.useFakeTimers({ now: new Date("2026-03-01T12:00:00Z") }),
  ],
  [
    "vi.useFakeTimers for Date only",
    () =>
      vi.useFakeTimers({
        toFake: ["Date"],
        now: new Date("2026-03-01T12:00:00Z"),
      }),
  ],
])("moves on from a date the test set with %s", async (_, setDate) => {
  // Arrange
  const { discord } = await setUp({});
  setDate();

  // Act
  await discord.skipTime(HOUR);

  // Assert
  expect(new Date().toISOString()).toBe("2026-03-01T13:00:00.000Z");
});

it("lets the test set the date after a skip, and go back to the bot's clock", async () => {
  // Arrange
  const { discord } = await setUp({});
  const startedAt = Date.now();
  await discord.skipTime(DAY);

  // Act
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2026-03-01T12:00:00Z");
  const set = new Date().toISOString();
  vi.useRealTimers();

  // Assert
  expect(set).toBe("2026-03-01T12:00:00.000Z");
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(DAY);
});

it("moves Date while timers are faked without it", async () => {
  // Arrange
  const { discord } = await setUp({});
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const startedAt = Date.now();

  // Act
  await discord.skipTime(DAY);

  // Assert
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(DAY);
});

it("keeps the bot connected through a long skip: heartbeats stay on real time", async () => {
  // Arrange
  const { discord, general, alice, client } = await setUp({
    onMessage: (message) => message.reply("pong"),
  });
  const drops: string[] = [];
  client.on(Events.ShardDisconnect, () => drops.push("disconnect"));
  client.on(Events.ShardReconnecting, () => drops.push("reconnecting"));

  // Act
  await discord.skipTime(7 * DAY);
  const answer = discord.waitForMessage(general, "pong");
  alice.post(general, { content: "ping" });

  // Assert
  await answer;
  expect(drops).toEqual([]);
});

it("refuses a skip that would fire too many timers, before firing any", async () => {
  // Arrange
  let ticks = 0;
  const { discord, general, alice } = await setUp({
    onMessage: () => {
      const timer = setInterval(() => ticks++, 100);
      onTestFinished(() => clearInterval(timer));
    },
  });
  alice.post(general, { content: "go" });
  await discord.waitForIdle();

  // Act
  const startedAt = Date.now();
  const skip = discord.skipTime(DAY);

  // Assert
  await expect(skip).rejects.toThrow(
    /more than 100000 of the bot's timers, such as the 100ms one set in .*skip-time-clock\.test\.ts/,
  );
  expect(ticks).toBeLessThan(600);
  expect(Date.now() - startedAt).toBeLessThan(HOUR);
});

it.each([-1, NaN, Infinity, "60000"])("refuses to skip %s", async (ms) => {
  const discord = await createDiscord();
  await expect(discord.skipTime(ms as number)).rejects.toThrow(
    "skipTime takes a number of milliseconds",
  );
});

it("stops a skip that never ends: a timer that keeps setting the next", async () => {
  // Arrange
  const { discord, general, alice } = await setUp({
    onMessage: () => {
      let timer: NodeJS.Timeout;
      const again = () => (timer = setTimeout(again, 1));
      onTestFinished(() => clearTimeout(timer));
      again();
    },
  });
  alice.post(general, { content: "go" });

  // Assert
  await expect(discord.skipTime(HOUR)).rejects.toThrow(
    /more than 100000 of the bot's timers, such as the 1ms one/,
  );
}, 300_000);

/** `setTimeout`, called from `file`. */
const setTimeoutFrom = (file: string) =>
  runInThisContext("(fn, ms) => setTimeout(fn, ms)", {
    filename: file,
  }) as typeof setTimeout;

it.each([
  ["/bot/src/reminders.js", true],
  ["/bot/node_modules/node-cron/dist/runner.js", true],
  [
    "file:///bot/node_modules/.pnpm/croner@9.0.0/node_modules/croner/dist/croner.js",
    true,
  ],
  ["C:\\bot\\node_modules\\node-schedule\\lib\\Job.js", true],
  ["/bot/node_modules/mongodb/lib/sdam/monitor.js", false],
  ["/bot/node_modules/.pnpm/pg@8.0.0/node_modules/pg/lib/client.js", false],
  ["C:\\bot\\node_modules\\ioredis\\built\\Redis.js", false],
  ["/bot/node_modules/@redis/client/dist/lib/client/index.js", false],
  ["/bot/node_modules/discord.js/src/util/Sweepers.js", false],
])("moves a timer set by %s: %s", async (file, moves) => {
  // Arrange
  let fired = false;
  const { discord, general, alice } = await setUp({
    onMessage: () => {
      const timer = setTimeoutFrom(file)(() => (fired = true), MINUTE);
      onTestFinished(() => clearTimeout(timer));
    },
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(MINUTE);

  // Assert
  expect(fired).toBe(moves);
});

it("leaves the timeout of a connection the bot has open", async () => {
  // Arrange: Node sets a socket's timeout itself
  let timedOut = false;
  const { discord, general, alice } = await setUp({
    onMessage: () => {
      const server = createServer().listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo;
        const socket = connect(port, "127.0.0.1");
        socket.setTimeout(MINUTE, () => (timedOut = true));
        onTestFinished(() => {
          socket.destroy();
          server.close();
        });
      });
    },
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(HOUR);

  // Assert
  expect(timedOut).toBe(false);
});

it("refuses an answer to a command after the 3 seconds Discord gives are skipped", async () => {
  // Arrange
  let refused: unknown;
  const { discord, general, alice } = await setUp({
    onCommand: (interaction) => {
      setTimeout(() => {
        interaction.reply("At last").catch((error) => (refused = error));
      }, 5_000);
    },
  });

  // Act
  const answer = alice.runCommand(general, "go");
  const noAnswer = expect(answer).rejects.toThrow("didn't answer within 3s");
  await discord.waitForIdle();
  await discord.skipTime(5_000);

  // Assert
  await noAnswer;
  expect(refused).toMatchObject({ code: 10062 });
});

/** Stands for a database's own clock: a driver's timers keep real time. */
const realTimeout = setTimeoutFrom("/bot/node_modules/pg/lib/client.js");

it("still says within Discord's 3 seconds that the bot didn't answer, after a skip", async () => {
  const { discord, alice, general } = await setUp({});
  await discord.skipTime(HOUR);

  const started = performance.now();
  await expect(alice.runCommand(general, "go")).rejects.toThrow(
    "the bot didn't answer within 3s",
  );
  expect(performance.now() - started).toBeLessThan(6000);
}, 15_000);

it("waits for a run that works before it sends, before the next one starts", async () => {
  // Arrange: 30ms of work the kit can't see, as a query would be
  const seen: string[] = [];
  const query = () => new Promise<void>((done) => realTimeout(done, 30));
  const { discord, general, alice } = await setUp({
    onMessage: (message) => {
      let run = 0;
      const timer = setInterval(async () => {
        const n = ++run;
        seen.push(`${n} starts`);
        await query();
        await message.channel.send(`run ${n}`);
        seen.push(`${n} ends`);
      }, MINUTE);
      onTestFinished(() => clearInterval(timer));
    },
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(12 * MINUTE);

  // Assert
  const runs = Array.from({ length: 12 }, (_, i) => i + 1);
  expect(seen).toEqual(runs.flatMap((n) => [`${n} starts`, `${n} ends`]));
}, 15_000);

it("never fires a timer early that the bot refreshes during a skip", async () => {
  // Arrange: refreshed after a request, so the clock was held meanwhile
  let refreshedAt = 0;
  let firedAt = 0;
  const { discord, general, alice } = await setUp({
    onMessage: (message) => {
      const debounce = setTimeout(() => (firedAt = Date.now()), HOUR);
      setTimeout(async () => {
        await message.channel.send("Still typing");
        await sleep(40);
        await message.channel.send("Still typing");
        refreshedAt = Date.now();
        debounce.refresh();
      }, MINUTE);
    },
  });
  alice.post(general, { content: "go" });

  // Act
  await discord.skipTime(2 * HOUR);

  // Assert
  expect(firedAt - refreshedAt).toBeGreaterThanOrEqual(HOUR);
  expect(firedAt - refreshedAt).toBeLessThan(HOUR + 1_000);
});

it("passes one skip after the other when two are asked for together, and none for 0", async () => {
  // Arrange
  const { discord } = await setUp({});
  const startedAt = Date.now();

  // Act
  await Promise.all([discord.skipTime(HOUR), discord.skipTime(HOUR)]);
  await discord.skipTime(0);

  // Assert
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(2 * HOUR);
  expect(Date.now() - startedAt).toBeLessThan(2 * HOUR + MINUTE);
});
