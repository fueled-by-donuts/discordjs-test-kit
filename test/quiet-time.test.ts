/**
 * Before a member clicks or picks, the kit waits for the bot to go quiet for `quietTimeMs`, so a
 * collector the bot starts after a little work of its own hears the click. Lowering it speeds up a
 * test that clicks many times, and fails a bot whose work doesn't fit in it.
 */
import { Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
} from "discord.js";
import { expect, it, onTestFinished, vi } from "vitest";
import { createDiscord, type DiscordOptions } from "../src/index.js";
import { commands as panelCommands, createBot } from "./fixtures/bot.js";

const commands = [
  new SlashCommandBuilder()
    .setName("dashboard")
    .setDescription("Settings")
    .toJSON(),
];

/** Replies, works `workMs` away from Discord (a database query, say), then starts its collector. */
function createSlowCollectorBot(options: object, workMs = 50) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...options,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    let enabled = false;
    const view = () => ({
      content: `Welcome messages: ${enabled ? "on" : "off"}`,
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId("toggle")
            .setLabel("Toggle")
            .setStyle(ButtonStyle.Primary),
        ),
      ],
    });
    await interaction.reply(view());
    await sleep(workMs);
    const dashboard = await interaction.fetchReply();
    const collector = dashboard.createMessageComponentCollector();
    collector.on("collect", async (click) => {
      await click.deferUpdate();
      enabled = !enabled;
      await interaction.editReply(view());
    });
  });
  return client;
}

async function openDashboard(options?: DiscordOptions, workMs?: number) {
  const discord = await createDiscord(options);
  const server = discord.guild("Titan");
  const general = discord.textChannel(server, "general");
  const owner = discord.owner(server);
  await discord.start(createSlowCollectorBot(discord.clientOptions, workMs), {
    commands,
  });
  const dashboard = await owner.runCommand(general, "dashboard");
  return { owner, dashboard };
}

it("clicks once the bot has started its collector after a little work of its own", async () => {
  // Arrange
  const { owner, dashboard } = await openDashboard();

  // Act
  const after = await owner.click(dashboard, "Toggle");

  // Assert
  expect(after.content).toBe("Welcome messages: on");
});

it("clicks before the collector is up when quietTimeMs is shorter than the bot's work", async () => {
  // Arrange: a second of work, so a loaded machine can't delay the click past it.
  const { owner, dashboard } = await openDashboard({ quietTimeMs: 0 }, 1_000);

  // Act
  const click = owner.click(dashboard, "Toggle");

  // Assert
  await expect(click).rejects.toThrow("The application did not respond");
});

/** How long 10 clicks on the panel take, with `quietTimeMs` as given. */
async function tenClicks(options: DiscordOptions) {
  const discord = await createDiscord(options);
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  await discord.start(createBot(discord.clientOptions).client, {
    commands: panelCommands,
  });
  const panel = await alice.runCommand(general, "panel");
  const started = performance.now();
  for (let i = 0; i < 10; i++) await alice.click(panel, "+1");
  return { elapsed: performance.now() - started, content: panel.content };
}

it("clicks without waiting out the default 100ms when quietTimeMs is 0", async () => {
  // Act
  const waiting = await tenClicks({});
  const quick = await tenClicks({ quietTimeMs: 0 });

  // Assert: the 100ms waits add a second to the 10 clicks, however loaded the machine is.
  expect(quick.content).toBe("count 10");
  expect(waiting.elapsed - quick.elapsed).toBeGreaterThan(500);
}, 20_000);

it("refuses a quietTimeMs that isn't a number of milliseconds, 0 or more", async () => {
  await expect(createDiscord({ quietTimeMs: -1 })).rejects.toThrow(
    "quietTimeMs must be a number of milliseconds, 0 or more, not -1",
  );
  await expect(createDiscord({ quietTimeMs: Number.NaN })).rejects.toThrow(
    "not NaN",
  );
  await expect(
    createDiscord({ quietTimeMs: Number.POSITIVE_INFINITY }),
  ).rejects.toThrow("not Infinity");
});

it("runs a command once the bot has finished the work it left running after its last reply", async () => {
  // Arrange: /start replies, then saves the giveaway 50ms later, unawaited, as a giveaway bot does.
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  let saved = false;
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === "start") {
      await interaction.reply("Giveaway started");
      void sleep(50).then(() => (saved = true));
    } else await interaction.reply(saved ? "rerolled" : "no giveaway");
  });
  await discord.start(client, {
    commands: [
      { name: "start", description: "Start a giveaway" },
      { name: "reroll", description: "Reroll it" },
    ],
  });
  await alice.runCommand(general, "start");

  // Act
  const reply = await alice.runCommand(general, "reroll");

  // Assert
  expect(reply.content).toBe("rerolled");
});

/** Makes what the bot sends arrive 300ms later, three times the quiet spell. */
function slowRequests() {
  const emit = Server.prototype.emit as (
    this: Server,
    ...args: unknown[]
  ) => boolean;
  const late = vi.spyOn(Server.prototype, "emit").mockImplementation(function (
    this: Server,
    ...args: unknown[]
  ) {
    if (args[0] !== "request") return emit.apply(this, args);
    setTimeout(() => emit.apply(this, args), 300);
    return true;
  } as never);
  onTestFinished(() => late.mockRestore());
}

it("waits for a request that is slow to reach Discord, as on a busy machine", async () => {
  // Arrange
  const { owner, dashboard } = await openDashboard(undefined, 0);
  slowRequests();

  // Act
  const after = await owner.click(dashboard, "Toggle");

  // Assert
  expect(after.content).toBe("Welcome messages: on");
});

it("waits for a file that is slow to download", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  let downloaded: string | undefined;
  client.on(Events.MessageCreate, async (message) => {
    const file = await fetch(message.attachments.first()!.url);
    downloaded = await file.text();
  });
  await discord.start(client);
  slowRequests();

  // Act
  discord.member(server, "Alice").post(general, {
    files: [
      { name: "a.txt", data: Buffer.from("notes"), contentType: "text/plain" },
    ],
  });
  await discord.waitForIdle();

  // Assert
  expect(downloaded).toBe("notes");
});
