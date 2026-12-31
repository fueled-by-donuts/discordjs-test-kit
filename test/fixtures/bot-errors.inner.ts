import { expect, it } from "vitest";
import { boot } from "./crashing-bot.js";

it("rejects in a listener", async () => {
  const { alice, general, discord } = await boot(async (message) => {
    await Promise.resolve();
    (message.member as never as { gone: { id: string } }).gone.id.trim();
  });
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});

it("logs a TypeError it caught", async () => {
  const { alice, general, discord } = await boot((message) => {
    try {
      (undefined as never as { run(): void }).run();
    } catch (error) {
      console.error(`Command failed in ${message.channelId}:`, error);
    }
  });
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});

it("logs the stack as text", async () => {
  const { alice, general, discord } = await boot(() => {
    try {
      new Array(-1).fill(0);
    } catch (error) {
      console.log(`[ERROR] \u001B[31m${(error as Error).stack}\u001B[39m`);
    }
  });
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});

it("asks for every member without the intent", async () => {
  const { alice, general, discord } = await boot((message) =>
    message.guild.members.fetch({ time: 200 }).catch(() => {}),
  );
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});

it("wraps the bug in an error of its own", async () => {
  const { alice, general, discord } = await boot(() => {
    const cause = new ReferenceError("db is not defined");
    console.error({ error: new Error("Listener failed", { cause }) });
    console.error(new Error("Listener failed", { cause }));
  });
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});

it("crashes after its answer, as the test ends", async () => {
  const { alice, general, discord } = await boot(async (message) => {
    await message.reply("done");
    await message.channel.send("bye");
    (null as never as string).trim();
  });
  alice.post(general, { content: "hello" });
  await discord.waitForMessage(general, "done");
});

it("fails an assertion too", async () => {
  const { alice, general, discord } = await boot(() =>
    (null as never as string).trim(),
  );
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
  expect(discord.messages(general)).toHaveLength(2);
});

it("asks for something the kit doesn't model too", async () => {
  const { alice, general, discord } = await boot(async (message) => {
    await message.client.rest
      .get("/users/1/application-identities/1")
      .catch(() => {});
    (null as never as string).trim();
  });
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});

it("crashes in another way than the test expects", async () => {
  const { alice, general, discord } = await boot(() => {
    console.error(new TypeError("first"));
    console.error(new TypeError("second"));
  });
  alice.post(general, { content: "hello" });
  await discord.waitForBotError("first");
});

it.concurrent("runs beside a bot that crashes", async () => {
  const { alice, general, discord } = await boot(() => {});
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});
it.concurrent("crashes beside another bot", async () => {
  const { alice, general, discord } = await boot(() =>
    console.error(new TypeError("mine")),
  );
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});

it("doesn't have the error the test expects", async () => {
  const { discord } = await boot(() => {});
  await discord.waitForBotError(/already replied/);
});
