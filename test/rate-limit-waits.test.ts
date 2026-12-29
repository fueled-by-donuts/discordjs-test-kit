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
  type ClientOptions,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission, respond } from "../src/index.js";

const NEWS = "/channels/:id/messages";
const EDIT = "/webhooks/:id/:token/messages/:message";

/** `/panel` shows a button that defers, then edits the panel. `!post` posts to the channel. */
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
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isButton()) {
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
