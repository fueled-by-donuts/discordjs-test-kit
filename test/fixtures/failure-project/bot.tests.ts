import { Events } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../../../src/index.js";
import { commands, createBot } from "./bot.js";

async function boot({ listens = false } = {}) {
  const discord = await createDiscord();
  const server = discord.guild("My Server");
  const general = discord.textChannel(server, "general");
  const owner = discord.owner(server);
  const alice = discord.member(server, "alice");
  const client = createBot(discord.clientOptions);
  if (listens) client.on(Events.Error, () => {});
  await discord.start(client, {
    commands,
    permissions:
      Permission.BanMembers |
      Permission.KickMembers |
      Permission.ManageChannels |
      Permission.AddReactions,
  });
  return { discord, general, owner, alice };
}

it("bans", async () => {
  const { general, owner, alice } = await boot();
  const reply = await owner.runCommand(general, "ban", { member: alice });
  expect(reply.content).toBe("Banned.");
});

it("kicks", async () => {
  const { general, owner, alice } = await boot();
  const reply = await owner.runCommand(general, "kick", { member: alice });
  expect(reply.content).toBe("Kicked.");
});

it("posts the rules", async () => {
  const { discord, general, owner } = await boot();
  await owner.runCommand(general, "rules");
  await discord.waitForIdle();
  await owner.runCommand(general, "notice");
  await discord.waitForIdle();
});

it("opens a ticket", async () => {
  const { general, alice } = await boot();
  const reply = await alice.runCommand(general, "ticket");
  expect(reply.content).toBe("Your ticket is open.");
});

it("shows the panel it set up", async () => {
  const { general, owner } = await boot();
  await owner.runCommand(general, "setup");
  await owner.runCommand(general, "panel");
});

it("reads the pins", async () => {
  const { general, alice } = await boot();
  await alice.runCommand(general, "pins");
});

it("changes the topic", async () => {
  const { general, owner } = await boot();
  const reply = await owner.runCommand(general, "topic");
  expect(reply.content).toBe("Changed.");
});

it("reacts", async () => {
  const { discord, general, alice } = await boot();
  alice.post(general, { content: "!react" });
  await discord.waitForIdle();
});

it("reacts, with a bot that listens for errors", async () => {
  const { discord, general, alice } = await boot({ listens: true });
  alice.post(general, { content: "!react" });
  await discord.waitForIdle();
});
