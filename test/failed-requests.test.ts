import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { createDiscord, respond } from "../src/index.js";
import { FAILING, RECORDS } from "../src/internal/permission-check.js";
import { commands, createBot } from "./fixtures/bot.js";

// The kit writes a test's record after the test's own hooks.
const folder = mkdtempSync(join(tmpdir(), "kit-failures-"));
afterAll(() => rmSync(folder, { recursive: true }));

/** A bot run as the Failure check runs it while `route` fails. */
async function boot(route: string) {
  vi.stubEnv(RECORDS, folder);
  vi.stubEnv(FAILING, route);
  const discord = await createDiscord();
  vi.unstubAllEnvs();
  const server = discord.guild("My Server");
  const general = discord.textChannel(server, "general");
  const news = discord.textChannel(server, "news");
  const alice = discord.member(server, "alice");
  const { client } = createBot(discord.clientOptions);
  await discord.start(client, { commands });
  const announce = async () =>
    (await alice.runCommand(general, "announce", { channel: news })).content;
  const posts = () =>
    discord["mock"].rest.log
      .filter(
        ({ method, path }) =>
          `${method} ${path}` === `POST /channels/${news.id}/messages`,
      )
      .map(({ status }) => status);
  return { discord, news, client, announce, posts };
}

it("fails the first request to the route after each action, discord.js's retries included", async () => {
  // Arrange
  const { announce, posts } = await boot("POST /channels/:channelId/messages");

  // Act
  const first = await announce();
  const second = await announce();

  // Assert
  expect([first, second]).toEqual(["failed: 500", "failed: 500"]);
  expect(posts()).toEqual(Array(8).fill(500));
});

it("answers the same message sent again by the bot itself", async () => {
  // Arrange
  const { announce, news, client, posts } = await boot(
    "POST /channels/:channelId/messages",
  );
  await announce();

  // Act
  const channel = client.channels.cache.get(news.id);
  if (!channel?.isSendable()) throw new Error("no #news");
  const sent = await channel.send("📣 announcement");

  // Assert
  expect(sent.content).toBe("📣 announcement");
  expect(posts()).toEqual([500, 500, 500, 500, 200]);
});

it("leaves the bot's start alone, and a route the test answers itself", async () => {
  // Arrange
  const starting = await boot("PUT /applications/:appId/commands");
  const answered = await boot("POST /channels/:channelId/messages");
  answered.discord.answerWith(
    "POST",
    "/channels/:id/messages",
    respond.missingPermissions(),
  );

  // Act
  const started = await starting.announce();
  const refused = await answered.announce();

  // Assert
  expect(started).toBe("posted");
  expect(refused).toBe("failed: 50013");
});

it("notes the routes used after the first action, and leaves the app's own alone", async () => {
  // Arrange
  const { discord, announce, client } = await boot(
    "GET /applications/:appId/commands",
  );
  await announce();

  // Act
  const registered = await client.application!.commands.fetch();

  // Assert
  expect(registered.size).toBe(commands.length);
  const routes = [...discord["mock"].rest.failures!.routes];
  expect(routes).toContain("POST /interactions/:id/:token/callback");
  expect(routes.filter((one) => /applications|gateway/.test(one))).toEqual([]);
});
