import { Client, Events, GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../src/index.js";

it("lets the code after login() run before the bot is ready, as on Discord", async () => {
  const discord = await createDiscord();
  discord.guild("First");
  discord.guild("Second");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  const order: string[] = [];
  client.once(Events.ClientReady, () => {
    order.push(`ready in ${client.guilds.cache.size} servers`);
  });
  const login = client.login.bind(client);
  client.login = async (token) => {
    const answer = await login(token);
    order.push("logged in");
    return answer;
  };

  await discord.start(client);

  expect(order).toEqual(["logged in", "ready in 2 servers"]);
});

it("keeps a server made while the bot connects, once", async () => {
  const discord = await createDiscord();
  discord.guild("First");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  const joined: string[] = [];
  client.on(Events.GuildCreate, (guild) => joined.push(guild.name));
  const login = client.login.bind(client);
  client.login = async (token) => {
    const answer = await login(token);
    discord.guild("Second");
    return answer;
  };

  await discord.start(client);
  await discord.waitForIdle();

  expect(client.guilds.cache.map((guild) => guild.name)).toEqual([
    "First",
    "Second",
  ]);
  expect(joined).toEqual(["Second"]);
});

it("starts a bot that keeps an isReady flag of its own on its client", async () => {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  const bot = client as unknown as { isReady: boolean };
  bot.isReady = false;
  client.once("clientReady", () => void (bot.isReady = true));
  client.on("messageCreate", async (message) => {
    if (bot.isReady && message.content === "!ping") await message.reply("pong");
  });
  await discord.start(client);
  alice.post(general, { content: "!ping" });
  await discord.waitForMessage(general, "pong");
});
