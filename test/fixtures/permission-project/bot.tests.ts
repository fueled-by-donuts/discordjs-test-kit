import { describe, expect, it } from "vitest";
import { createDiscord, Permission } from "../../../src/index.js";
import { commands, createBot } from "./bot.js";

/** The server is on the last of the bot's `shards`. */
async function boot(permissions: bigint, shards = 1) {
  const discord = await createDiscord({ shards });
  const server = discord.guild("My Server", { shard: shards - 1 });
  const general = discord.textChannel(server, "general");
  const owner = discord.owner(server);
  const alice = discord.member(server, "alice");
  const client = createBot(discord.clientOptions);
  await discord.start(client, { commands, permissions });
  return { discord, server, general, owner, alice };
}

describe("moderation", () => {
  it("bans", async () => {
    const { owner, general, alice } = await boot(Permission.BanMembers);
    const reply = await owner.runCommand(general, "ban", { member: alice });
    expect(reply.content).toBe("Banned.");
  });

  it("kicks", async () => {
    const { owner, general, alice } = await boot(Permission.KickMembers);
    const reply = await owner.runCommand(general, "kick", { member: alice });
    expect(reply.content).toBe("Kicked.");
  });
});

it("posts the rules", async () => {
  const { discord, general, alice } = await boot(0n, 2);
  await alice.runCommand(general, "rules");
  await discord.waitForMessage(general, "Be kind");
});

it("closes the channel an hour later, then kicks", async () => {
  const { discord, server, general, owner, alice } = await boot(
    Permission.ManageChannels | Permission.KickMembers,
  );
  const lobby = discord.textChannel(server, "lobby");
  await alice.runCommand(general, "close");
  await discord.skipTime(3_600_000);
  const reply = await owner.runCommand(lobby, "kick", { member: alice });
  expect(reply.content).toBe("Kicked.");
});
