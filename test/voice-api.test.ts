import { Readable } from "node:stream";
import {
  createAudioPlayer,
  createAudioResource,
  EndBehaviorType,
  joinVoiceChannel,
  StreamType,
} from "@discordjs/voice";
import {
  Client,
  Events,
  GatewayIntentBits,
  type GuildMember,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

/** A music bot's /play: join the member's voice channel and play an already-encoded track. */
function musicBot(options: ConstructorParameters<typeof Client>[0]) {
  const client = new Client(options);
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const channel = (interaction.member as GuildMember).voice.channel;
    if (!channel)
      return void (await interaction.reply("Join a voice channel first."));
    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: channel.guild.id,
      adapterCreator: channel.guild.voiceAdapterCreator,
    });
    const player = createAudioPlayer();
    connection.subscribe(player);
    const frames = Array.from({ length: 25 }, () =>
      Buffer.from([0xfc, 0xff, 0xfe, 0x01]),
    );
    player.play(
      createAudioResource(Readable.from(frames), {
        inputType: StreamType.Opus,
      }),
    );
    await interaction.reply(`Playing in ${channel.name}`);
  });
  return client;
}

it("hears a music bot play in the member's voice channel", async () => {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const general = discord.textChannel(server, "general");
  const lobby = discord.voiceChannel(server, "lobby");
  const alice = discord.member(server, "alice");
  const client = musicBot({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    ...discord.clientOptions,
  });
  await discord.start(client, {
    commands: [{ name: "play", description: "Play a song" }],
    permissions: Permission.ViewChannel | Permission.Connect | Permission.Speak,
  });

  alice.joinVoice(lobby);
  await alice.runCommand(general, "play");
  await discord.waitForSound(lobby);

  expect(discord.botVoiceChannel(server)?.id).toBe(lobby.id);
});

it("says Discord ignored the bot joining a channel it can't connect to", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("g");
  const lobby = discord.voiceChannel(server, "lobby");
  discord.deny(lobby, "bot", Permission.Connect);
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    ...discord.clientOptions,
  });
  await discord.start(client);

  // Act
  const connection = joinVoiceChannel({
    channelId: lobby.id,
    guildId: server.id,
    adapterCreator: client.guilds.cache.get(server.id)!.voiceAdapterCreator,
  });

  // Assert
  await expect(discord.waitForSound(lobby)).rejects.toThrow(
    "Discord ignored the bot joining lobby, where it lacks View Channel and Connect",
  );
  connection.destroy();
});

it("says why it didn't hear the bot", async () => {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const lobby = discord.voiceChannel(server, "lobby");
  await discord.start(
    new Client({
      intents: [GatewayIntentBits.Guilds],
      ...discord.clientOptions,
    }),
  );

  await expect(discord.waitForSound(lobby)).rejects.toThrow(
    "didn't hear the bot in lobby within 2s: the bot has no voice connection in that server",
  );
  expect(discord.botVoiceChannel(server)).toBeNull();
});

/** A bot whose /record joins the member and says how much of their voice it heard. */
async function recorder(join: { selfDeaf?: boolean }) {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const general = discord.textChannel(server, "general");
  const lobby = discord.voiceChannel(server, "lobby");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    ...discord.clientOptions,
  });
  const heard: Buffer[] = [];
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const member = interaction.member as GuildMember;
    const { receiver } = joinVoiceChannel({
      channelId: member.voice.channelId!,
      guildId: member.guild.id,
      adapterCreator: member.guild.voiceAdapterCreator,
      ...join,
    });
    receiver.speaking.once("start", (userId) => {
      const voice = receiver.subscribe(userId, {
        // Longer than a busy machine pauses, or the recording ends mid-sentence.
        end: { behavior: EndBehaviorType.AfterSilence, duration: 800 },
      });
      voice.on("data", (packet: Buffer) => heard.push(packet));
      voice.once("end", () => void interaction.followUp(`Heard <@${userId}>`));
    });
    await interaction.reply("Listening");
  });
  await discord.start(client, {
    commands: [{ name: "record", description: "Record" }],
    permissions:
      Permission.ViewChannel | Permission.Connect | Permission.SendMessages,
  });
  return { discord, server, general, lobby, alice, heard };
}

it("lets a member speak to a bot that records", async () => {
  // Arrange
  const { discord, general, lobby, alice, heard } = await recorder({
    selfDeaf: false,
  });
  const audio = Array.from({ length: 10 }, (_, i) =>
    Buffer.from([0xfc, 0xff, 0xfe, i]),
  );
  alice.joinVoice(lobby);
  await alice.runCommand(general, "record");

  // Act
  await alice.speak(audio);

  // Assert
  await discord.waitForMessage(general, `Heard <@${alice.id}>`);
  const spoken = heard.filter((packet) => packet.length === 4);
  expect(spoken.length).toBeGreaterThan(5);
  expect(spoken).toEqual(audio.slice(-spoken.length));
});

it("says why the bot can't hear a member", async () => {
  // Arrange
  const { discord, server, general, lobby, alice } = await recorder({});
  const mia = discord.member(server, "mia");
  const bob = discord.member(server, "bob");
  discord.deny(lobby, bob, Permission.Speak);
  mia.joinVoice(discord.voiceChannel(server, "music"));
  bob.joinVoice(lobby);

  // Act
  const outside = alice.speak();
  await expect(outside).rejects.toThrow("they aren't in voice");
  alice.joinVoice(lobby);
  await alice.runCommand(general, "record");

  // Assert
  await expect(alice.speak()).rejects.toThrow("given selfDeaf: false");
  await expect(bob.speak()).rejects.toThrow("they don't have Speak in lobby");
  await expect(mia.speak()).rejects.toThrow(
    "the bot has no voice connection in music",
  );
});
