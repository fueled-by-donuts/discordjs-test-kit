import type { TextChannel } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../../src/index.js";
import { commands, createBot } from "./bot.js";
import { boot } from "./crashing-bot.js";

it("fails an assertion", async () => {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  await discord.start(createBot(discord.clientOptions).client, { commands });
  const panel = await alice.runCommand(general, "panel");
  await alice.click(panel, "+1");
  discord.deny(general, "bot", Permission.SendMessages);
  await alice.runCommand(general, "announce", { channel: general.id });
  expect(panel.content).toBe("count 2");
});

it("fails on a request the kit doesn't model", async () => {
  const { alice, general, discord, client } = await boot(async () => {
    await client.rest.get("/users/1/application-identities/1").catch(() => {});
  });
  alice.post(general, { content: "stickers?" });
  await discord.waitForIdle();
});

it("fails on a crash, with a token in it", async () => {
  const { alice, general, discord } = await boot(
    async (message) => {
      const { token } = message.client;
      const hook = await (message.channel as TextChannel).createWebhook({
        name: "logs",
      });
      await hook.send("hooked");
      await message.channel.send(`Log in with this one: ${token}`);
      await hook.delete();
      throw new Error(`bad token ${token}, or ${hook.token}`);
    },
    {},
    Permission.ManageWebhooks,
  );
  alice.post(general, { content: "webhook" });
  await discord.waitForMessage(general, "Log in");
});

it("fails on a crash on the second of two shards", async () => {
  const { alice, general, discord } = await boot(
    (message) => {
      const error = new TypeError(
        `no settings on shard ${message.guild.shardId}`,
      );
      console.error(error);
      throw error;
    },
    { shards: 2 },
  );
  alice.post(general, { content: "hello" });
  await discord.waitForIdle();
});

it("does more than a log holds", async () => {
  const { alice, general } = await boot(() => {});
  for (let i = 0; i < 230; i++) alice.post(general, { content: `post ${i}` });
  expect(1).toBe(2);
});

it.fails("fails as it says it does", async () => {
  await boot(() => {});
  expect(1).toBe(2);
});

it("passes", async () => {
  await boot(() => {});
});

it("fails on crashes in timers, an hour and two after its start", async () => {
  const { alice, general, discord } = await boot((message) => {
    if (message.content !== "remind me") return;
    setTimeout(async () => {
      await message.channel.send("Reminder");
      throw new TypeError("no next reminder");
    }, 3_600_000);
    setTimeout(() => {
      throw new RangeError("no reminder left");
    }, 7_200_000);
    setTimeout(() => void message.channel.send("Still here"), 10_800_000);
  });
  alice.post(general, { content: "remind me" });
  await discord.skipTime(4 * 3_600_000);
  alice.post(general, { content: "thanks" });
  await discord.waitForIdle();
});
