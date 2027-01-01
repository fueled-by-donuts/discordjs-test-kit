/** A studio bot that gives its server a high-quality voice channel, where the boosts allow it. */
import { ChannelType, Client, GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function studio(options: { boostLevel?: 1 | 2 | 3 }) {
  const discord = await createDiscord();
  const server = discord.guild("Studio", options);
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(client, { permissions: Permission.ManageChannels });
  return client.guilds.cache.get(server.id)!;
}

it.each([
  [undefined, 96_000, 0],
  [1, 128_000, 2],
  [2, 256_000, 7],
  [3, 384_000, 14],
] as const)(
  "at boost level %s, a voice channel goes up to %i bits a second",
  async (boostLevel, highest, boosts) => {
    // Arrange
    const guild = await studio({ ...(boostLevel && { boostLevel }) });

    // Act
    const booth = await guild.channels.create({
      name: "Booth",
      type: ChannelType.GuildVoice,
      bitrate: guild.maximumBitrate,
    });
    const edited = await booth.setBitrate(highest);

    // Assert
    expect(guild.premiumTier).toBe(boostLevel ?? 0);
    expect(guild.premiumSubscriptionCount).toBe(boosts);
    expect(edited.bitrate).toBe(highest);
    await expect(booth.setBitrate(highest + 1)).rejects.toMatchObject({
      code: 50035,
    });
  },
);
