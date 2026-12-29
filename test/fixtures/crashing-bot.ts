import { Client, Events, GatewayIntentBits, type Message } from "discord.js";
import { createDiscord, type DiscordOptions } from "../../src/index.js";

/**
 * A bot that calls `onMessage` for each member's message, in a server with alice and #general, on the last of
 * its shards. It handles the client's `error` event quietly, as a bot that logs to a file does.
 */
export async function boot(
  onMessage: (message: Message<true>) => unknown,
  options: DiscordOptions = {},
  permissions?: bigint,
) {
  const discord = await createDiscord(options);
  const { shards = 1 } = options;
  const server = discord.guild("My Server", { shard: shards - 1 });
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    shards: "auto",
    ...discord.clientOptions,
  });
  const handled: unknown[] = [];
  client.on(Events.Error, (error) => handled.push(error));
  client.on(Events.MessageCreate, async (message) => {
    if (!message.author.bot) await onMessage(message as Message<true>);
  });
  await discord.start(client, { permissions });
  return { discord, server, general, alice, client, handled };
}
