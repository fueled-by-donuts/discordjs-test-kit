// Type probes for the public API: each line marked @ts-expect-error is a misuse, and `npm run
// typecheck` fails if it compiles. Never run, only typechecked.
import {
  ApplicationCommandOptionType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  SlashCommandBuilder,
  type ApplicationCommandData,
} from "discord.js";
import { expectTypeOf } from "vitest";
import { createDiscord, Permission, type Message } from "../src/index.js";

const discord = await createDiscord();
const server = discord.guild("SIN");
const otherServer = discord.guild("Other");
const ladderCategory = discord.category(server, "Test Ladder");
const challengesChannel = discord.textChannel(
  server,
  "challenges",
  ladderCategory,
);
const otherChannel = discord.textChannel(otherServer, "elsewhere");
const alice = discord.member(server, "alice");
const carol = discord.member(otherServer, "carol");

// A category where a text channel goes
// @ts-expect-error
void alice.runCommand(ladderCategory, "join");
// A member where a channel goes
// @ts-expect-error
void alice.runCommand(carol, "join");
// A channel in another server
// @ts-expect-error
void alice.runCommand(otherChannel, "join");
// A user option from another server
// @ts-expect-error
void alice.runCommand(challengesChannel, "challenge", { opponent: carol });
// A category from another server
// @ts-expect-error
discord.textChannel(otherServer, "late", ladderCategory);
// A member posting an embed, which takes a bot
// @ts-expect-error
alice.post(challengesChannel, { embeds: [{ title: "x" }] });
const otherBot = discord.member(server, "Carl-bot", { bot: true });
const botPost = otherBot.post(challengesChannel, { embeds: [{ title: "x" }] });
otherBot.post(challengesChannel, {
  embeds: [new EmbedBuilder().setTitle("x")],
});
otherBot.editMessage(botPost, { embeds: [{ title: "y" }] });
// A member editing in an embed, which takes a bot
// @ts-expect-error
alice.editMessage(botPost, { embeds: [{ title: "y" }] });
// Another bot is still a member
discord.member(server, "erin", { addedBy: otherBot });
// Posting in another server's channel
// @ts-expect-error
alice.post(otherChannel, { content: "hi" });
// Joining a text channel's voice
// @ts-expect-error
alice.joinVoice(challengesChannel);
// Joining another server's voice channel
// @ts-expect-error
alice.joinVoice(discord.voiceChannel(otherServer, "lobby"));
// Starting a thread in a voice channel
// @ts-expect-error
alice.startThread(discord.voiceChannel(server, "lobby"), "help");
// Overriding a command for a member of another server
// @ts-expect-error
discord.setCommandPermissions(server, "join", [{ target: carol, allow: true }]);
// Picking another server's role
// @ts-expect-error
void alice.select({} as never, discord.role(otherServer, "mods"));
// Mixing labels and picks in one select
// @ts-expect-error
void alice.select({} as never, ["5-2", discord.role(server, "mods")]);
// An event in another server's voice channel
// @ts-expect-error
alice.createEvent("x", discord.voiceChannel(otherServer, "lobby"), new Date());
// An event in a text channel
// @ts-expect-error
alice.createEvent("x", challengesChannel, new Date());
// Renaming another server's emoji
// @ts-expect-error
alice.renameExpression(carol.addEmoji("pog"), "x");
// Listening for the bot in a text channel
// @ts-expect-error
void discord.waitForSound(challengesChannel);
// A stage in another server
// @ts-expect-error
alice.startStage(discord.stageChannel(otherServer, "hall"), "Q&A");
// Starting a stage in a voice channel
// @ts-expect-error
alice.startStage(discord.voiceChannel(server, "lobby"), "Q&A");
// Denying the bot in a thread, which has no overwrites of its own
const post = alice.postInForum(discord.forum(server, "listings"), {
  title: "t",
});
// @ts-expect-error
discord.deny(post.thread, "bot", Permission.SendMessages);

// Giving another server's role, or to another server's member
const vip = discord.role(server, "vip");
const otherRole = discord.role(otherServer, "vip");
// @ts-expect-error
alice.giveRole(alice, otherRole);
// @ts-expect-error
alice.giveRole(carol, vip);
// Moving a role above one in another server
// @ts-expect-error
alice.moveRole(vip, { above: otherRole });
// Moving a role to two places, or to none
// @ts-expect-error
alice.moveRole(vip, { above: "bot", below: "bot" });
// @ts-expect-error
alice.moveRole(vip, {});
// Editing what a role doesn't have here
// @ts-expect-error
alice.editRole(vip, { position: 3 });

// Not caught, by design: command names, whose literal type discord.js's builders erase.
void alice.runCommand(challengesChannel, "jion");

// A wait given as text
// @ts-expect-error
void createDiscord({ quietTimeMs: "50" });
// @ts-expect-error
void createDiscord({ failOnBotErrors: "no" });
// A misspelled setting
// @ts-expect-error
void createDiscord({ quietMs: 50 });

// An intent that isn't privileged, as an app's portal setting
// @ts-expect-error
void createDiscord({ privilegedIntents: [GatewayIntentBits.Guilds] });

// A channel the bot made in another server, used by this server's member
const ticket = await discord.waitForTextChannel(otherServer, "ticket");
// @ts-expect-error
void alice.post(ticket, { content: "hi" });

// A role from another server
// @ts-expect-error
discord.member(server, "dave", { roles: [discord.role(otherServer, "mod")] });

// A role the bot made in another server, given by this server's member
const color = await discord.waitForRole(otherServer, "Red");
// @ts-expect-error
alice.giveRole(alice, color);

// A thread the bot started from a member's message is in that member's server
const fromMessage = await discord.waitForThreadFrom(
  alice.post(challengesChannel, { content: "help" }),
);
alice.post(fromMessage, { content: "thanks" });
// @ts-expect-error
carol.post(fromMessage, { content: "hi" });

// Another server's message
const carolsMessage = carol.post(otherChannel, { content: "x" });
// @ts-expect-error
void alice.click(carolsMessage, "Accept");
// @ts-expect-error
void alice.click(carolsMessage, { row: 1, column: 1 });
// @ts-expect-error
alice.react(carolsMessage, "✅");
// @ts-expect-error
void alice.runMessageCommand(challengesChannel, "Report", carolsMessage);
// A message the bot sent in another server
const otherReply = await discord.waitForMessage(otherChannel, "x");
// @ts-expect-error
void alice.select(otherReply, "5-2");
void alice.select({} as never, { row: 2, pick: discord.role(server, "mods") });
// Another server's role in a row's menu
const elsewhere = discord.role(otherServer, "elsewhere");
// @ts-expect-error
void alice.select({} as never, { row: 2, pick: elsewhere });
// @ts-expect-error
alice.react(discord.messages(otherChannel)[0]!, "✅");
// A member's own DM, and the bot's answer to a click on it, belong to no server
const dmAnswer = await alice.click(
  await discord.waitForDM(alice, "x"),
  "Accept",
);
expectTypeOf(dmAnswer).toEqualTypeOf<Message<never>>();
const dm = alice.dm({ content: "x" });
expectTypeOf(dm).not.toBeNever();
alice.react(dm, "✅");
// A reaction's emoji as the message shows it, but no handle that isn't the server's own emoji
alice.react(dm, dm.reactions![0]!.emoji);
// @ts-expect-error
alice.react(dm, carol.addEmoji("pog"));
// @ts-expect-error
alice.react(dm, challengesChannel);
// @ts-expect-error
alice.unreact(dm, carol);
// A message held by its plain type still reads
const held: Message = await alice.runCommand(challengesChannel, "join");
void held.content;

// The bot's voice channel is in the server asked about
const botIn = discord.botVoiceChannel(server);
if (botIn) alice.joinVoice(botIn);
// @ts-expect-error
if (botIn) carol.joinVoice(botIn);

// Commands as discord.js builds them, as a builder or as its own command data
const client = new Client({ intents: [], ...discord.clientOptions });
const ping = new SlashCommandBuilder().setName("ping").setDescription("p");
const ban: ApplicationCommandData = {
  name: "ban",
  description: "b",
  options: [
    { name: "who", description: "w", type: ApplicationCommandOptionType.User },
  ],
};
await discord.start(client, { commands: [ping, ping.toJSON(), ban] });
// @ts-expect-error
await discord.start(client, { commands: [{ name: "ping" }] });
