/**
 * @discordjs/rest sleeps through a 429 with no request open, so the bot looks idle although it's
 * about to go on. Members on Discord see the bot finish a little later; the kit's waits do too.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type ClientOptions,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission, respond } from "../src/index.js";

const NEWS = "/channels/:id/messages";
const EDIT = "/webhooks/:id/:token/messages/:message";

/**
 * `/panel` shows a button that defers, then edits the panel, and one that takes its answer back to give a
 * private one. `!post` posts to the channel, and `!remind` does a minute later.
 */
async function start(rest: Partial<ClientOptions["rest"]> = {}) {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
    rest: { ...discord.clientOptions.rest, ...rest },
  });
  client.on(Events.MessageCreate, async (message) => {
    if (message.content === "!post" && message.channel.isSendable())
      await message.channel.send("posted").catch(() => {});
    if (message.content === "!remind")
      setTimeout(() => void message.reply("reminder"), 60_000);
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isButton() && interaction.customId === "buy") {
      await interaction.deferReply();
      await interaction.deleteReply();
      await interaction.followUp({
        content: "sold out",
        flags: MessageFlags.Ephemeral,
      });
    } else if (interaction.isButton()) {
      await interaction.deferUpdate();
      await interaction.editReply("open");
    } else if (interaction.isChatInputCommand())
      await interaction.reply({
        content: "closed",
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId("open")
              .setLabel("Open")
              .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
              .setCustomId("buy")
              .setLabel("Buy")
              .setStyle(ButtonStyle.Primary),
          ),
        ],
      });
  });
  await discord.start(client, {
    commands: [{ name: "panel", description: "Show the panel" }],
    permissions: Permission.SendMessages,
  });
  /** Limits a route, for good unless `clears`. */
  const limit = (
    path: string,
    method: string,
    seconds: number,
    clears = true,
  ) => {
    const recover = discord.answerWith(
      method,
      path,
      respond.rateLimited({ retryAfter: seconds }),
    );
    if (clears) setTimeout(recover, (seconds * 1000) / 2);
  };
  const posts = () => discord.messages(general).map((m) => m.content);
  return { discord, general, alice, limit, posts };
}

it("shows a pressed button's edit once the rate limit it met is over", async () => {
  const { general, alice, limit } = await start();
  const panel = await alice.runCommand(general, "panel");
  limit(EDIT, "PATCH", 1);

  const after = await alice.click(panel, "Open");

  expect(after.content).toBe("open");
});

it("isn't idle while a message of the bot's waits out a rate limit", async () => {
  const { discord, general, alice, limit, posts } = await start();
  limit(NEWS, "POST", 1);

  alice.post(general, { content: "!post" });
  await discord.waitForIdle();

  expect(posts()).toEqual(["!post", "posted"]);
});

it("finds a message that comes after a rate limit longer than the 2s it waits", async () => {
  const { discord, general, alice, limit } = await start();
  limit(NEWS, "POST", 2.2);

  alice.post(general, { content: "!post" });
  const found = await discord.waitForMessage(general, "posted");

  expect(found.content).toBe("posted");
});

it("sits out a rate limit that never clears only once", async () => {
  const { discord, general, alice, limit, posts } = await start();
  limit(NEWS, "POST", 0.5, false);
  alice.post(general, { content: "!post" });
  const started = performance.now();

  await discord.waitForIdle();

  expect(performance.now() - started).toBeLessThan(2_000);
  expect(posts()).toEqual(["!post"]);
});

it("doesn't sit out a rate limit the bot gets as an error", async () => {
  const { discord, general, alice, limit, posts } = await start({
    rejectOnRateLimit: ["/channels"],
  });
  limit(NEWS, "POST", 9, false);
  alice.post(general, { content: "!post" });
  const started = performance.now();

  await discord.waitForIdle();

  expect(performance.now() - started).toBeLessThan(4_000);
  expect(posts()).toEqual(["!post"]);
});

it("shows the private answer that replaces a deleted reply once its rate limit is over", async () => {
  const { general, alice, limit } = await start();
  const panel = await alice.runCommand(general, "panel");
  limit("/webhooks/:id/:token", "POST", 1);

  const answer = await alice.click(panel, "Buy");

  expect(answer.content).toBe("sold out");
});

it("isn't idle through a rate limit longer than the 2s idle usually takes", async () => {
  const { discord, general, alice, limit, posts } = await start();
  limit(NEWS, "POST", 2.2);

  alice.post(general, { content: "!post" });
  await discord.waitForIdle();

  expect(posts()).toEqual(["!post", "posted"]);
});

it("ends a skip once the rate limit on what a timer sent is over", async () => {
  const { discord, general, alice } = await start();
  alice.post(general, { content: "!remind" });
  await discord.waitForIdle();
  // Not `limit`: its timer is the test's, so the skip would move it.
  discord["mock"].use(
    "POST",
    NEWS,
    () => respond.rateLimited({ retryAfter: 0.5 }),
    { once: true },
  );

  await discord.skipTime(60_000);

  expect(discord.messages(general).at(-1)!.content).toBe("reminder");
});

it("doesn't sit out a rate limit longer than 10s", async () => {
  const { discord, general, alice, limit } = await start();
  limit(NEWS, "POST", 60, false);
  alice.post(general, { content: "!post" });

  await discord.waitForIdle();
  const found = discord.waitForMessage(general, "posted");

  await expect(found).rejects.toThrow("within 2s");
});
