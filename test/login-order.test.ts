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
