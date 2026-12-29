import { Client, GatewayIntentBits, type TextChannel } from "discord.js";
import { it } from "vitest";
import { createDiscord } from "../../../src/index.js";

it("posts at startup", async () => {
  const discord = await createDiscord();
  const general = discord.textChannel(discord.guild("My Server"), "general");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(client);
  const channel = client.channels.cache.get(general.id) as TextChannel;
  // As a bot that runs out of memory: nothing of this test is left to say so.
  await channel.send("up").catch(() => process.kill(process.pid, "SIGKILL"));
});
