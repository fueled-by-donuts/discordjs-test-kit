import { afterAll, expect, it } from "vitest";
import { createDiscord, Permission } from "../../../src/index.js";
import { commands, createBot } from "./bot.js";

const log = () => {};
process.on("unhandledRejection", log);
afterAll(() => void process.off("unhandledRejection", log));

/** A bot that logs the rejections it doesn't catch, and goes on. */
it("posts the rules, then reacts", async () => {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const general = discord.textChannel(server, "general");
  const owner = discord.owner(server);
  const client = createBot(discord.clientOptions);
  await discord.start(client, {
    commands,
    permissions: Permission.AddReactions,
  });
  expect(client.listenerCount("error")).toBe(0);
  await owner.runCommand(general, "rules");
  await discord.waitForIdle();
  owner.post(general, { content: "!react" });
  await discord.waitForIdle();
});
