import { DiscordAPIError } from "discord.js";
import { afterEach, expect, it, vi } from "vitest";
import { respond } from "../src/index.js";
import { boot } from "./fixtures/crashing-bot.js";
import { runInner } from "./fixtures/run-inner.js";

afterEach(() => void vi.restoreAllMocks());

const PRESENCE = { since: null, activities: [], status: "idle", afk: false };
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

it("fails a test whose bot crashed, naming the error and its line", async () => {
  // Act
  const { errors } = await runInner("bot-errors");

  // Assert
  const first = (test: string) => errors[test]?.map((e) => e.split("\n")[0]);
  const crash = (how: string, error: string) =>
    `Error: discordjs-test-kit: the bot crashed (${how}): ${error}`;
  expect(first("rejects in a listener")).toEqual([
    crash(
      "it reached the client's error event",
      "TypeError: Cannot read properties of undefined (reading 'id')",
    ),
  ]);
  expect(errors["rejects in a listener"]![0]).toMatch(
    /\n\s+at .*bot-errors\.inner\.ts:\d+:\d+/,
  );
  expect(first("logs a TypeError it caught")).toEqual([
    crash(
      "logged with console.error",
      "TypeError: Cannot read properties of undefined (reading 'run')",
    ),
  ]);
  expect(first("logs the stack as text")).toEqual([
    crash("logged with console.log", "RangeError: Invalid array length"),
  ]);
  expect(first("asks for every member without the intent")).toEqual([
    expect.stringMatching(
      /^Error: discordjs-test-kit: the bot asked for every member of "My Server" without the GuildMembers intent/,
    ),
  ]);
  expect(first("wraps the bug in an error of its own")).toEqual([
    crash("logged with console.error", "ReferenceError: db is not defined"),
  ]);
  expect(first("crashes after its answer, as the test ends")).toEqual([
    crash(
      "it reached the client's error event",
      "TypeError: Cannot read properties of null (reading 'trim')",
    ),
  ]);
  expect(first("fails an assertion too")).toEqual([
    expect.stringContaining("to have a length of 2 but got 1"),
    expect.stringContaining("the bot crashed"),
  ]);
  expect(first("asks for something the kit doesn't model too")).toEqual([
    expect.stringContaining("unhandled requests"),
    expect.stringContaining("the bot crashed"),
  ]);
  expect(first("crashes in another way than the test expects")).toEqual([
    crash("logged with console.error", "TypeError: second"),
  ]);
  expect(first("runs beside a bot that crashes")).toEqual([]);
  expect(first("crashes beside another bot")).toEqual([
    crash("logged with console.error", "TypeError: mine"),
  ]);
  expect(first("doesn't have the error the test expects")).toEqual([
    "Error: discordjs-test-kit: no error of the bot's matched /already replied/ within 2s. It had none",
  ]);
}, 30_000);

it("lets the bot log what a healthy bot meets", async () => {
  // Arrange
  const log = quiet();
  const { discord, alice, general, client } = await boot(async (message) => {
    // Refused by Discord
    await message.author.send("hi").catch(console.error);
    // A service that's down
    await fetch("http://127.0.0.1:1").catch(console.error);
    // A member who doesn't answer in time
    const asked = await message.reply("sure?");
    await asked.awaitMessageComponent({ time: 10 }).catch(console.error);
    // What a member typed isn't a link
    try {
      void new URL(message.content);
    } catch (error) {
      console.error(error);
      console.error((error as Error).stack);
    }
    console.error(new Error("out of stock"));
    await message.channel.send("done");
  });
  alice.closeDMs();

  // Act
  alice.post(general, { content: "hello" });

  // Assert: the test passes, with all six logged
  await discord.waitForMessage(general, "done");
  const logged = log.mock.calls.map(([error]) => error as Error | string);
  expect(
    logged.map((one) => (typeof one === "string" ? "a stack" : one.name)),
  ).toEqual([
    "DiscordAPIError[50007]",
    "TypeError",
    "DiscordjsError [InteractionCollectorError]",
    "TypeError",
    "a stack",
    "Error",
  ]);
  expect(client.isReady()).toBe(true);
});

it("tells apart the bots of two fake Discords", async () => {
  // Arrange
  quiet();
  const one = await boot(() => void console.error(new TypeError("one's")));
  const other = await boot(() => void console.error(new TypeError("other's")));

  // Act
  one.alice.post(one.general, { content: "hello" });
  other.alice.post(other.general, { content: "hello" });

  // Assert: each has its own, so neither fails the test
  await one.discord.waitForBotError("one's");
  await other.discord.waitForBotError("other's");
});

let leftRunning: ReturnType<typeof setInterval>;
it("starts a bot whose timer goes on after the test", async () => {
  const { discord, alice, general } = await boot(() => {
    leftRunning = setInterval(
      () => console.error(new TypeError("cache is gone")),
      5,
    );
  });
  alice.post(general, { content: "hello" });
  await discord.waitForBotError("cache is gone");
});
it("doesn't fail for that bot", async () => {
  // Arrange
  const log = quiet();
  await boot(() => {});

  // Act
  await vi.waitFor(() => expect(log).toHaveBeenCalled());

  // Assert: the test passes
  clearInterval(leftRunning);
});

it("lets a bot's timer outlive its connection", async () => {
  // Arrange
  const log = quiet();
  const { client } = await boot(() => {});

  // Act
  await client.destroy();
  // What `client.user.setPresence` does. It drops this promise, and vitest fails a run for a rejection
  // nobody catches, so ask for it directly.
  const { _ws: gateway } = client.ws as unknown as {
    _ws: { send(shard: number, payload: object): Promise<void> };
  };
  await gateway.send(0, {}).catch(console.error);

  // Assert: the test passes
  expect(log).toHaveBeenCalledWith(new RangeError("Shard 0 not found"));
});

let presence: ReturnType<typeof setInterval>;
it("lets a presence timer outlive its connection through a skip", async () => {
  // Arrange
  const log = quiet();
  const { discord, client, alice, general } = await boot((message) => {
    const { _ws: gateway } = message.client.ws as unknown as {
      _ws: { send(shard: number, payload: object): Promise<void> };
    };
    presence = setInterval(
      () =>
        gateway.send(0, { op: 3, d: PRESENCE }).catch((e) => console.error(e)),
      30,
    );
  });
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
  await client.destroy();

  // Act
  await discord.skipTime(300);

  // Assert: the test passes
  expect(log).toHaveBeenCalledWith(new RangeError("Shard 0 not found"));
});
it("doesn't fail for that timer in the next test, nor skip its time", async () => {
  // Arrange
  const log = quiet();
  const { discord } = await boot(() => {});
  await vi.waitFor(() => expect(log).toHaveBeenCalled());
  log.mockClear();

  // Act
  await discord.skipTime(3_600_000);

  // Assert: it fired at its own pace, not the 120,000 times that fit in an hour
  clearInterval(presence);
  expect(log.mock.calls.length).toBeLessThan(1_000);
});

it("hands the test an error a timer of the bot's had while time was skipped", async () => {
  // Arrange
  quiet();
  const { discord, alice, general } = await boot(() => {
    setTimeout(() => console.error(new TypeError("too late")), 3_600_000);
  });
  alice.post(general, { content: "hello" });

  // Act
  await discord.skipTime(3_600_000);

  // Assert
  const error = await discord.waitForBotError("too late");
  expect(error.message).toBe("too late");
});

it("fails on a refusal nobody caught, and hands the test the bot's own error", async () => {
  // Arrange
  const { discord, alice, general, handled } = await boot(async (message) => {
    await message.reply("pong");
  });
  discord.answerWith(
    "POST",
    "/channels/:id/messages",
    respond.missingPermissions(),
  );

  // Act
  alice.post(general, { content: "!ping" });
  const error = await discord.waitForBotError("Missing Permissions");

  // Assert
  expect(error).toBeInstanceOf(DiscordAPIError);
  expect(handled).toEqual([error]);
});

it("waits for one crash after another", async () => {
  // Arrange
  quiet();
  const { discord, alice, general } = await boot((message) => {
    console.error(new TypeError(`can't ${message.content}`));
  });

  // Act
  alice.post(general, { content: "jump" });
  const first = await discord.waitForBotError(/can't/);
  alice.post(general, { content: "swim" });
  const second = await discord.waitForBotError(/can't/);

  // Assert
  expect([first.message, second.message]).toEqual(["can't jump", "can't swim"]);
});

it("doesn't fail the test with failOnBotErrors off", async () => {
  // Arrange
  const { discord, alice, general, handled } = await boot(
    () => (null as never as string).trim(),
    { failOnBotErrors: false },
  );

  // Act
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();

  // Assert
  expect(handled).toHaveLength(1);
});

it("leaves the test's spies on the console working, set before or after", async () => {
  // Arrange
  const before = quiet();
  const { discord, alice, general } = await boot(() => {
    console.error("broken");
    console.warn("careful");
  });
  const after = vi.spyOn(console, "warn").mockImplementation(() => {});

  // Act
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();

  // Assert
  expect(before).toHaveBeenCalledExactlyOnceWith("broken");
  expect(console.error).toHaveBeenCalledExactlyOnceWith("broken");
  expect(after).toHaveBeenCalledExactlyOnceWith("careful");
  expect(console.warn).toHaveBeenCalledExactlyOnceWith("careful");
});

it("hands out members that still compare equal", async () => {
  const { discord, server } = await boot(() => {});
  expect(discord.owner(server)).toEqual(discord.owner(server));
});

const untouched = { error: console.error, warn: console.warn };
it("gives the console back when the test ends", async () => {
  expect(console.error).toBe(untouched.error);
  expect(console.warn).toBe(untouched.warn);
  await boot(() => {});
  expect(console.error).not.toBe(untouched.error);
});
it("gave it back", () => {
  expect(console.error).toBe(untouched.error);
  expect(console.warn).toBe(untouched.warn);
});
