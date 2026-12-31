/** What Discord answers when a bot sends an empty id, such as a setting nobody filled in (test guild, 2026-12-31). */
import { once } from "node:events";
import { Client, Events, GatewayIntentBits, Routes } from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";

let mock: DiscordMock;
let client: Client;

beforeEach(async () => {
  mock = await createDiscordMock();
  mock.createGuild("g");
  client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
});

afterEach(async () => {
  await client.destroy();
  await mock.close();
});

it("answers 404 to an empty id, which a bot catches", async () => {
  // discord.js asks for "/webhooks/", as a bot does whose settings have no webhook yet.
  const missing = await client.fetchWebhook("").catch((e: unknown) => e);

  expect(missing).toMatchObject({ status: 404, code: 0 });
  // Before another part of the path, that part is read as the id.
  await expect(client.rest.get("/webhooks//token")).rejects.toThrow(
    'webhook_id[NUMBER_TYPE_COERCE]: Value "token" is not snowflake.',
  );
});

it("refuses a button's empty emoji id", async () => {
  const guild = client.guilds.cache.first()!;
  mock.grantBot(1n << 3n);
  const channel = await guild.channels.create({ name: "general" });

  await expect(
    client.rest.post(Routes.channelMessages(channel.id), {
      body: {
        components: [
          {
            type: 1,
            components: [
              { type: 2, style: 1, custom_id: "a", emoji: { id: "" } },
            ],
          },
        ],
      },
    }),
  ).rejects.toThrow('emoji.id[NUMBER_TYPE_COERCE]: Value "" is not snowflake.');
});
