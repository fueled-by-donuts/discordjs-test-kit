import { on, once } from "node:events";
import {
  ApplicationCommandPermissionType,
  AuditLogEvent,
  ChannelType,
  GatewayIntentBits,
  MessageType,
  type APIEmbed,
  type APIChannel,
  type APIMessage,
  type APIPartialEmoji,
  type APIUser,
} from "discord-api-types/v10";
import type { ApplicationCommandDataResolvable, Client } from "discord.js";
import { onTestFailed, onTestFinished, type RunnerTask } from "vitest";
import { recordAudit } from "./internal/audit.js";
import {
  BotErrors,
  crashed,
  crashLine,
  errorLine,
  errorText,
  misuseCode,
  type BotError,
} from "./internal/bot-errors.js";
import { resetClock, startClock } from "./internal/clock.js";
import { setCommandPermissions } from "./internal/command-permissions.js";
import {
  deleteExpression,
  renameExpression,
  uploadExpression,
} from "./internal/expressions.js";
import { Failures } from "./internal/failures.js";
import { isForum } from "./internal/forums.js";
import { createInvite } from "./internal/invites.js";
import { addLinkPreview } from "./internal/link-previews.js";
import {
  createDiscordMock,
  matches,
  quote,
  readable,
  shown,
  type BotEdit,
  type BotMessage,
  type DiscordMock,
  type FileUpload,
  type InteractionRun,
  type Position,
  type UserMessage,
} from "./internal/mock.js";
import {
  buy,
  cancelSubscription,
  createSku,
  endSubscription,
  refund,
} from "./internal/monetization.js";
import { computePermissions, Permission } from "./internal/payloads.js";
import {
  runningCheck,
  writeRecord,
  type Problem,
} from "./internal/permission-check.js";
import { setPresence, type PresenceInput } from "./internal/presence.js";
import type { RestResponse } from "./internal/rest.js";
import {
  highestRole,
  moderateMemberRole,
  moderateNewRole,
  moderateRole,
  moderateRoleDeletion,
  moderateRolePosition,
} from "./internal/roles.js";
import {
  createScheduledEvent,
  deleteScheduledEvent,
  editScheduledEvent,
  setInterest,
} from "./internal/scheduled-events.js";
import { acceptRules, requireAcceptedRules } from "./internal/screening.js";
import { shardOf } from "./internal/snowflake.js";
import { speak } from "./internal/voice.js";
import { userCreatesWebhook } from "./internal/webhooks.js";

export { respond } from "./internal/rest.js";
export type { RestResponse } from "./internal/rest.js";
export { Permission };
export type {
  BotEdit,
  BotMessage,
  FileUpload,
  Position,
  UserMessage,
} from "./internal/mock.js";

declare const kind: unique symbol;
declare const inGuild: unique symbol;

/**
 * What every handle carries in its type: what it is, and which guild it belongs to, so a test
 * can't pass one guild's channel to another guild's member.
 */
interface Handle<Kind extends string, G extends string> {
  readonly id: string;
  readonly name: string;
  readonly [kind]: Kind;
  readonly [inGuild]: G;
}

/** A guild (a server). `G` is its name, so handles made in it can't be used in another. */
export type Guild<G extends string = string> = Handle<"guild", G>;
/** A channel category. Pass it as a text channel's category. */
export type Category<G extends string = string> = Handle<"category", G>;
/** A text channel. */
export type TextChannel<G extends string = string> = Handle<"text", G>;
/** A voice channel: members join it with `member.joinVoice`. */
export type VoiceChannel<G extends string = string> = Handle<"voice", G>;
/** A stage channel, made with `discord.stageChannel`. */
export type StageChannel<G extends string = string> = Handle<"stage", G>;
/** A forum: members open posts in it with `member.postInForum`. */
export type Forum<G extends string = string> = Handle<"forum", G>;
/** A thread, such as a forum post. */
export type Thread<G extends string = string> = Handle<"thread", G>;
/** Anywhere members write: a text channel, a thread, or the chat of a voice or stage channel. */
export type ChatChannel<G extends string = string> =
  | TextChannel<G>
  | Thread<G>
  | VoiceChannel<G>
  | StageChannel<G>;
/** Where members run commands: a channel, or `"DM"` for their direct messages with the bot. */
export type CommandPlace<G extends string = string> = ChatChannel<G> | "DM";
/** A role. Members pick it in a role select. */
export type Role<G extends string = string> = Handle<"role", G>;
/** A custom emoji, which members upload with `member.addEmoji`. */
export type Emoji<G extends string = string> = Handle<"emoji", G>;
/** An emoji as a message shows it: `message.reactions[0].emoji`. */
export type ShownEmoji = APIPartialEmoji & { readonly [kind]?: never };
/** A guild sticker, which members upload with `member.addSticker`. */
export type Sticker<G extends string = string> = Handle<"sticker", G>;
/** A scheduled event, which members create with `member.createEvent`. */
export type ScheduledEvent<G extends string = string> = Handle<"event", G>;
/** Something the app sells, made with `discord.sku`. */
export type Sku = Handle<"sku", string>;
/** What a member can pick in a user, role, mentionable or channel select. */
export type Pickable<G extends string = string> =
  | Member<G>
  | Role<G>
  | Category<G>
  | TextChannel<G>
  | VoiceChannel<G>
  | Forum<G>
  | Thread<G>;
/**
 * A message as Discord stores it. The object is live: edits, reactions and updates show up on it.
 * `G` is the server it was sent in, so one server's member can't click another server's message.
 * A DM belongs to no server, so the types don't check whose DM it is.
 */
export type Message<G extends string = string> = APIMessage & {
  readonly [inGuild]: G;
};

/** What to pick, and in which row's menu, counted from 1. */
export interface InMenu<G extends string = string> {
  row: number;
  pick:
    | string
    | RegExp
    | (string | RegExp)[]
    | Pickable<NoInfer<G>>
    | Pickable<NoInfer<G>>[];
}

/**
 * What the member enters in the form (modal) the bot opens, by each field's label: text for a text
 * input; an option's label (or several) for a select, radio group or checkbox group; true or
 * false for a checkbox; a color as `"#5865F2"` for a color picker; members, roles or channels for those selects; a file (or several) for a
 * file upload. Pass it as the last argument of the action that opens the form; the action then
 * resolves with the bot's answer to the submitted form.
 * @example await alice.click(panel, "Report", { Reason: "spam", Who: bob, Severity: "High" });
 */
export type Form<G extends string = string> = Record<
  string,
  | string
  | string[]
  | boolean
  | Pickable<G>
  | Pickable<G>[]
  | FileUpload
  | FileUpload[]
>;

/** One autocomplete suggestion: `name` is what the member sees, `value` what the command receives. */
export interface Choice {
  name: string;
  value: string | number;
}

/**
 * What a slash command option can be given: a value; a handle where the option is a user, role or
 * channel (a member or a role for a mentionable); or a file where it's an attachment.
 * @example await alice.runCommand(general, "upload", { file: { name: "a.txt", data: new TextEncoder().encode("hi"), contentType: "text/plain" } });
 */
export type OptionValue<G extends string = string> =
  | string
  | number
  | boolean
  | Member<G>
  | Role<G>
  | Category<G>
  | TextChannel<G>
  | VoiceChannel<G>
  | StageChannel<G>
  | Forum<G>
  | Thread<G>
  | FileUpload;

/** A user who has joined a guild. The test acts as them. */
export interface Member<G extends string = string> extends Handle<"member", G> {
  /**
   * Runs `/command` in `channel`, typed as a user would: `"report"`, or `"admin-config set"` for a
   * subcommand. Resolves with the reply once it's visible, after any defer.
   * @example
   * ```ts
   * const reply = await mod.runCommand(modChannel, "timeout", { member: alice, minutes: 10 });
   * expect(reply.content).toBe("Timed out Alice for 10 minutes.");
   *
   * // A subcommand is typed with a space, as in the Discord app:
   * await owner.runCommand(adminChannel, "config set", { channel: logChannel });
   * // A command that opens a form takes what the member types last, by field label:
   * await alice.runCommand(generalChannel, "feedback", {}, { Topic: "Docs" });
   * // In a direct message with the bot:
   * await alice.runCommand("DM", "my-data");
   * ```
   */
  runCommand(
    channel: CommandPlace<G>,
    command: string,
    options?: Record<string, OptionValue<G>>,
    form?: Form<G>,
  ): Promise<Message<G>>;
  /**
   * Types `typed` into `option` of `/command`, with `filled` already entered, and resolves with the
   * choices the bot suggests (its autocomplete answer). Run the command with a choice's value after.
   * @example
   * ```ts
   * const choices = await alice.typeInOption(generalChannel, "docs", "query", "Promise.al");
   * expect(choices.map((choice) => choice.name)).toContain("Promise.all");
   * await alice.runCommand(generalChannel, "docs", { query: choices[0]!.value });
   * ```
   */
  typeInOption(
    channel: CommandPlace<G>,
    command: string,
    option: string,
    typed: string | number,
    filled?: Record<string, OptionValue<G>>,
  ): Promise<Choice[]>;
  /**
   * Right-clicks `member` while in `channel` and picks `command` from the Apps menu: a user
   * command (registered with type User). Resolves with the reply once it's visible.
   * @example
   * ```ts
   * const card = await alice.runUserCommand(generalChannel, "View Profile", bob);
   * expect(card.embeds[0]?.title).toBe("Bob");
   * ```
   */
  runUserCommand(
    channel: CommandPlace<G>,
    command: string,
    member: Member<G>,
    form?: Form<G>,
  ): Promise<Message<G>>;
  /**
   * Right-clicks `message` while in `channel` and picks `command` from the Apps menu: a message
   * command (registered with type Message). Resolves with the reply once it's visible.
   * @example
   * ```ts
   * const spam = bob.post(generalChannel, { content: "free nitro, click here" });
   * const reply = await alice.runMessageCommand(generalChannel, "Report message", spam, { Reason: "Scam link" });
   * expect(reply.content).toBe("Thanks, the moderators will look at it.");
   * ```
   */
  runMessageCommand(
    channel: CommandPlace<G>,
    command: string,
    message: Message<G>,
    form?: Form<G>,
  ): Promise<Message<G>>;
  /**
   * Presses the button labelled `button` on `message` (or showing that emoji, when it has no label).
   * When several look the same, as on a game's board, say where it is: `{ row, column }`, counted
   * from 1. A select menu takes a row too, and so does the button beside a Components V2 section.
   * An item of an overflow menu is pressed by its label too, without opening the menu first, or as
   * `{ row, column, item: "Archive" }` when several menus have one.
   * Resolves with the message visible afterwards: the same one when the bot updates it in place.
   * @example
   * ```ts
   * const panel = await owner.runCommand(rolesChannel, "roles");
   * const reply = await alice.click(panel, "Announcements");
   * expect(reply.content).toBe("Added Announcements.");
   *
   * // The bot edited the message in place: the object you hold shows it.
   * await alice.click(leaderboard, "Next");
   * expect(leaderboard.embeds[0]?.footer?.text).toBe("Page 2 of 3");
   *
   * // Every tile looks the same: press the third one in the second row.
   * await alice.click(board, { row: 2, column: 3 });
   * ```
   */
  click<H extends G>(
    message: Message<H>,
    button: string | RegExp | Position,
    form?: Form<G>,
  ): Promise<Message<H>>;
  /**
   * Picks the option labelled `label` from the select menu on `message`, or several labels for a
   * multi-select (between its min_values and max_values). Resolves with the message
   * visible afterwards: the same one when the bot updates it in place.
   * @example
   * ```ts
   * const reportMenu = await bob.runCommand(matchesChannel, "report");
   * await bob.select(reportMenu, "I won");
   * await bob.select(reportMenu, "5-2");
   * expect(reportMenu.embeds.at(-1)?.title).toBe("Match Reported!");
   *
   * // A multi-select takes several labels:
   * await alice.select(gamesMenu, ["Diablo II", "Path of Exile"]);
   * ```
   */
  select<H extends G>(
    message: Message<H>,
    label: string | RegExp | (string | RegExp)[],
    form?: Form<G>,
  ): Promise<Message<H>>;
  /**
   * Picks members, roles or channels in the user, role, mentionable or channel select on `message`
   * that offers them, one or several (between its min_values and max_values). Resolves like the
   * label form.
   * @example await alice.select(setupPanel, [modRole, adminRole]);
   */
  select<H extends G>(
    message: Message<H>,
    picks: Pickable<G> | Pickable<G>[],
    form?: Form<G>,
  ): Promise<Message<H>>;
  /**
   * When several menus offer the same, such as two role menus in a settings panel, says which one:
   * its `row`, counted from 1 as for `click`.
   * @example
   * ```ts
   * await owner.select(settings, { row: 1, pick: modRole });
   * await owner.select(settings, { row: 2, pick: mutedRole });
   * ```
   */
  select<H extends G>(
    message: Message<H>,
    where: InMenu<G>,
    form?: Form<G>,
  ): Promise<Message<H>>;
  /**
   * Posts in `channel`. Files are served by the mock, so the bot can download them.
   * @example
   * ```ts
   * alice.post(generalChannel, { content: "!ping" });
   * await discord.waitForMessage(generalChannel, "pong");
   * ```
   */
  post(channel: ChatChannel<G>, message: UserMessage): Message<G>;
  /**
   * Sends the bot a direct message. The bot needs the DirectMessages intent (and Partials.Channel)
   * to hear it, as on Discord. Read its answer with `discord.waitForDM(member, …)`.
   * @example alice.dm({ content: "!help" }); await discord.waitForDM(alice, /commands/);
   */
  dm(message: UserMessage): Message<never>;
  /**
   * Opens a post in `forum`: a thread whose first message is `post`, with the forum's tags named in `tags`.
   * @example
   * ```ts
   * const { thread } = alice.postInForum(helpForum, {
   *   title: "Bot won't start",
   *   content: "It crashes on login",
   *   tags: ["Question"],
   * });
   * await discord.waitForMessage(thread, "Did you set DISCORD_TOKEN?");
   * ```
   */
  postInForum(
    forum: Forum<G>,
    post: UserMessage & { title: string; tags?: string[] | undefined },
  ): { thread: Thread<G>; message: Message<G> };
  /**
   * Starts a thread named `name` in `where`, or from a message there. `private` starts one that only
   * its members and moderators see. The bot hears `threadCreate`, as long as it can see the thread.
   * @example
   * ```ts
   * const thread = alice.startThread(general, "Login help");
   * alice.post(thread, { content: "It crashes on login" });
   * await discord.waitForMessage(thread, "Did you set DISCORD_TOKEN?");
   * ```
   */
  startThread(
    where: TextChannel<G> | Message<G>,
    name: string,
    options?: { private?: boolean },
  ): Thread<G>;
  /**
   * Reacts to `message`, with an emoji or with one of the server's own: the emoji `addEmoji` returned,
   * or its name as typed in the app, `":pog:"`. To join a reaction the message already has, pass its
   * emoji: `message.reactions[0].emoji`. The bot hears `messageReactionAdd` with GuildMessageReactions.
   * @example
   * ```ts
   * alice.react(rulesMessage, "✅");
   * await discord.waitForDM(alice, "You're verified");
   * ```
   */
  react(message: Message<G>, emoji: string | Emoji<G> | ShownEmoji): void;
  /** Takes back their reaction to `message`; the bot hears `messageReactionRemove`. */
  unreact(message: Message<G>, emoji: string | Emoji<G> | ShownEmoji): void;
  /**
   * Votes in the poll on `message` for the answer labelled `answer`, or several where the poll
   * allows it. The bot hears `messagePollVoteAdd` with GuildMessagePolls. Voting again needs `unvote`
   * first, as in the Discord app.
   * @example alice.vote(poll, "Pizza");
   */
  vote(message: Message<G>, answer: string | string[]): void;
  /** Takes back their vote; the bot hears `messagePollVoteRemove`. */
  unvote(message: Message<G>): void;
  /**
   * Makes `stage` live with `topic`. They need Manage Channels, Mute Members and Move Members there;
   * the bot hears `stageInstanceCreate`.
   * @example mod.startStage(townHall, "Q&A");
   */
  startStage(stage: StageChannel<G>, topic: string): void;
  /** Ends the live stage; the bot hears `stageInstanceDelete`. */
  endStage(stage: StageChannel<G>): void;
  /**
   * Starts typing in `channel`. The bot hears `typingStart` with GuildMessageTyping.
   * @example alice.startTyping(general);
   */
  startTyping(channel: ChatChannel<G>): void;
  /**
   * Turns off DMs from server members, as a privacy setting: the bot's DMs to them fail with 50007.
   * @example alice.closeDMs(); await alice.runCommand(general, "remind-me"); // the bot should say it can't DM
   */
  closeDMs(): void;
  /**
   * Sets their status, and what they're doing if `activity` is given, or `activities` for several
   * things at once. The bot hears
   * `presenceUpdate` in each server they share, with the GuildPresences intent. Everyone starts
   * offline.
   * @example alice.setPresence({ status: "online", activity: { name: "Diablo II", type: ActivityType.Playing } });
   */
  setPresence(presence: PresenceInput): void;
  /**
   * Sets their server nickname; null goes back to their name. The bot hears `guildMemberUpdate`.
   * @example
   * ```ts
   * alice.setNickname("Al");
   * const card = await bob.runUserCommand(generalChannel, "View Profile", alice);
   * expect(card.embeds[0]?.title).toBe("Al");
   * ```
   */
  setNickname(nick: string | null): void;
  /**
   * Changes their display name, shown in every server where they have no nickname; null goes back
   * to their username. The bot hears it as a member update in each server they share, which
   * discord.js also emits as `userUpdate`.
   * @example alice.setDisplayName("Alicia"); // a bot that stores display names should update
   */
  setDisplayName(name: string | null): void;
  /**
   * Accepts the server's rules, for a member who joined with `acceptedRules: false`, or after the bot
   * made new members accept its rules. The bot hears `guildMemberUpdate`, with `pending` now false.
   * @example
   * ```ts
   * const alice = discord.member(server, "Alice", { acceptedRules: false });
   * alice.acceptRules();
   * await discord.waitForMessage(generalChannel, "Welcome, Alice!");
   * ```
   */
  acceptRules(): void;
  /**
   * Buys `sku` in the Discord app. The bot hears `entitlementCreate`, and their interactions carry the
   * entitlement from then on. A server subscription is for this member's server, and everyone's
   * interactions there carry it. For a subscription the bot also hears `subscriptionCreate` and
   * `subscriptionUpdate`. It renews each month: `skipTime` past the date sends `subscriptionUpdate`.
   * @example
   * ```ts
   * const premium = discord.sku("Premium", "server subscription");
   * alice.buy(premium);
   * await alice.runCommand(general, "backup"); // the bot sees that the server paid
   * ```
   */
  buy(sku: Sku): void;
  /**
   * Cancels a subscription they bought. The bot hears `subscriptionUpdate`, and they keep what they paid
   * for until the month is over: only then does the bot hear `entitlementUpdate`.
   * @example
   * ```ts
   * alice.cancelSubscription(premium);
   * await discord.skipTime(31 * 24 * 60 * 60 * 1000); // the month is over
   * ```
   */
  cancelSubscription(sku: Sku): void;
  /**
   * Leaves the guild. The bot hears `guildMemberRemove` with GuildMembers.
   * @example
   * ```ts
   * alice.leaveGuild();
   * await discord.waitForMessage(logChannel, "Alice left");
   * ```
   */
  leaveGuild(): void;
  /**
   * Edits their own `message`'s text, announced to the bot as MESSAGE_UPDATE.
   * @example
   * ```ts
   * const message = alice.post(generalChannel, { content: "hello" });
   * alice.editMessage(message, "hello world");
   * await discord.waitForMessage(logChannel, "edited");
   * ```
   */
  editMessage(message: Message<G>, content: string): void;
  /**
   * Deletes `message`, announced to the bot as MESSAGE_DELETE. Someone else's needs Manage Messages,
   * and the audit log then shows who deleted it.
   * @example
   * ```ts
   * const message = alice.post(generalChannel, { content: "oops" });
   * alice.deleteMessage(message);
   * await discord.waitForMessage(logChannel, "deleted");
   * ```
   */
  deleteMessage(message: Message<G>): void;
  /**
   * Kicks `member` from the Discord app: needs Kick Members and a higher role. The bot sees them
   * leave and, with View Audit Log, the audit log entry naming who did it.
   * @example mod.kick(alice, "spam"); // a bot that logs kicks should name mod
   */
  kick(member: Member<G>, reason?: string): void;
  /**
   * Bans `member` from the Discord app: needs Ban Members and a higher role. Like `kick`.
   * @example
   * ```ts
   * mod.ban(alice, "raiding");
   * await discord.waitForMessage(modLogChannel, /Alice was banned by Mod/);
   * ```
   */
  ban(member: Member<G>, reason?: string): void;
  /**
   * Gives `member` the role from the Discord app: needs Manage Roles and a role above it. The bot
   * hears `guildMemberUpdate` with GuildMembers and, with View Audit Log, the audit log entry naming
   * who did it.
   * @example
   * ```ts
   * mod.giveRole(alice, vip);
   * await discord.waitForMessage(generalChannel, "Alice is now a VIP");
   * ```
   */
  giveRole(member: Member<G>, role: Role<G>): void;
  /**
   * Removes the role from `member`, like `giveRole`.
   * @example mod.removeRole(alice, vip); // a bot that checks for the role should refuse her now
   */
  removeRole(member: Member<G>, role: Role<G>): void;
  /**
   * Edits a role from the Discord app: needs Manage Roles and a role above it. `permissions` replace
   * the ones it has, and only permissions the member has can be added. The bot hears `roleUpdate`.
   * @example owner.editRole(vip, { name: "VIP+", permissions: Permission.AttachFiles, mentionable: true });
   */
  editRole(
    role: Role<G>,
    changes: {
      name?: string | undefined;
      permissions?: bigint | undefined;
      /** Whether anyone can ping it. Otherwise that needs Mention Everyone. */
      mentionable?: boolean | undefined;
    },
  ): void;
  /**
   * Moves a role right above or below another one, or the bot's highest role (`"bot"`). Needs Manage
   * Roles, a role above it, and a place for it below their own highest. The bot hears `roleUpdate` for each role whose position changed.
   * @example owner.moveRole(vip, { above: "bot" }); // the bot can't hand out vip any more
   */
  moveRole(
    role: Role<G>,
    where:
      | { above: Role<G> | "bot"; below?: never }
      | { below: Role<G> | "bot"; above?: never },
  ): void;
  /**
   * Creates a role from the Discord app, at the bottom of the list: needs Manage Roles, and only
   * permissions they have. Without `permissions` it has the ones everyone has. The bot hears
   * `roleCreate`.
   * @example raider.createRole("admin", Permission.BanMembers); // an anti-raid bot should delete it
   */
  createRole(name: string, permissions?: bigint): Role<G>;
  /**
   * Deletes a role from the Discord app: needs Manage Roles and a role above it. Everyone who had it
   * loses it. The bot hears `roleDelete`.
   */
  deleteRole(role: Role<G>): void;
  /**
   * Creates a text channel from the Discord app, which needs Manage Channels. The bot hears
   * `channelCreate` and, with View Audit Log, the audit log entry naming who did it.
   * @example
   * ```ts
   * for (const name of ["raid-1", "raid-2", "raid-3"]) raider.createChannel(name);
   * await discord.waitForMessage(modLogChannel, "Raider made 3 channels");
   * ```
   */
  createChannel(name: string, category?: Category<G>): TextChannel<G>;
  /**
   * Deletes a channel or a category from the Discord app, which needs Manage Channels in it. The bot
   * hears `channelDelete` and, with View Audit Log, the audit log entry naming who did it.
   * @example raider.deleteChannel(generalChannel); // an anti-raid bot should take their roles
   */
  deleteChannel(
    channel:
      | TextChannel<G>
      | VoiceChannel<G>
      | StageChannel<G>
      | Forum<G>
      | Category<G>,
  ): void;
  /**
   * Creates a webhook in `channel` from the Discord app, which needs Manage Webhooks there. The bot
   * hears `webhooksUpdate` with GuildWebhooks and, with View Audit Log, the audit log entry naming who
   * did it.
   */
  createWebhook(channel: TextChannel<G>, name: string): void;
  /**
   * Renames the guild, which needs Manage Server (the owner has it). The bot hears `guildUpdate`.
   * @example discord.owner(server).renameGuild("SIN 2"); // a bot that shows the guild name should follow
   */
  renameGuild(name: string): void;
  /**
   * Locks `thread` without archiving it, which needs Manage Threads in its channel. Once it's
   * archived, only members with Manage Threads can reopen it. The bot hears `threadUpdate`.
   * @example mod.lockThread(post.thread); // a bot that tracks locked threads should follow
   */
  lockThread(thread: Thread<G>): void;
  /**
   * Joins a voice or stage channel, or moves there from another one. The bot hears `voiceStateUpdate`
   * with GUILD_VOICE_STATES. Needs Connect there, which `@everyone` has unless an overwrite denies it.
   * @example alice.joinVoice(lobby); // a bot that logs voice activity should post
   */
  joinVoice(channel: VoiceChannel<G> | StageChannel<G>): void;
  /**
   * Leaves voice. The bot hears `voiceStateUpdate` with GuildVoiceStates.
   * @example
   * ```ts
   * alice.joinVoice(lobby);
   * alice.leaveVoice();
   * await discord.waitForMessage(logChannel, "Alice left Lobby");
   * ```
   */
  leaveVoice(): void;
  /**
   * Speaks in the voice channel they're in, for a bot that records or transcribes voice. Resolves once
   * it's all sent. Without `audio` it's a second of a tone; `audio` is a list of Opus packets of 20 ms
   * each. The bot has to be in that channel and not deafened: `joinVoiceChannel` deafens it unless it's given
   * `selfDeaf: false`.
   * @example
   * ```ts
   * alice.joinVoice(lobby);
   * await alice.runCommand(general, "record");
   * await alice.speak();
   * await discord.waitForMessage(general, "Recorded Alice");
   * ```
   */
  speak(audio?: Uint8Array[]): Promise<void>;
  /**
   * Creates an invite to `channel` and returns its code; the bot hears `inviteCreate` when it has
   * Manage Channels there. Pass the code to `discord.member(…, { invite })` for someone to join.
   * @example const code = alice.createInvite(general, { maxUses: 1 });
   */
  createInvite(
    channel: TextChannel<G>,
    options?: { maxUses?: number | undefined },
  ): string;
  /**
   * Creates a scheduled event starting at `start`, in voice or stage channel `where` or at a place
   * outside Discord named by the string. Needs Create Events, and in the channel View Channel and
   * Connect, or for a stage Manage Channels, Mute Members and Move Members.
   * The bot hears `guildScheduledEventCreate` with GUILD_SCHEDULED_EVENTS. A place event ends an
   * hour after it starts.
   * @example const raid = alice.createEvent("Raid night", lobby, new Date("2026-12-01T20:00Z"));
   */
  createEvent(
    name: string,
    where: VoiceChannel<G> | StageChannel<G> | string,
    start: Date,
  ): ScheduledEvent<G>;
  /**
   * Changes an event's name, description or start; the bot hears `guildScheduledEventUpdate`.
   * Someone else's event needs Manage Events.
   */
  editEvent(
    event: ScheduledEvent<G>,
    changes: {
      name?: string | undefined;
      description?: string | undefined;
      start?: Date | undefined;
    },
  ): void;
  /** Deletes an event; the bot hears `guildScheduledEventDelete`. Like `editEvent`. */
  deleteEvent(event: ScheduledEvent<G>): void;
  /**
   * Marks an event Interested; the bot hears `guildScheduledEventUserAdd` with
   * GUILD_SCHEDULED_EVENTS. Marking it twice does nothing.
   */
  markInterested(event: ScheduledEvent<G>): void;
  /** Takes back Interested; the bot hears `guildScheduledEventUserRemove`. */
  unmarkInterested(event: ScheduledEvent<G>): void;
  /**
   * Uploads a custom emoji named `name` (2-32 characters), which needs Create Expressions. The bot
   * hears `emojiCreate` with GUILD_EXPRESSIONS (GuildExpressions).
   * @example const pog = mod.addEmoji("pog"); // a bot that logs emoji changes should post
   */
  addEmoji(name: string): Emoji<G>;
  /**
   * Uploads a sticker named `name` (2-30 characters), like `addEmoji`; the bot hears `stickerCreate`.
   * @example alice.post(general, { stickers: [mod.addSticker("wave")] });
   */
  addSticker(name: string): Sticker<G>;
  /**
   * Renames an emoji or sticker; the bot hears `emojiUpdate` or `stickerUpdate`. Someone else's needs
   * Manage Expressions.
   */
  renameExpression(expression: Emoji<G> | Sticker<G>, name: string): void;
  /** Deletes an emoji or sticker; the bot hears `emojiDelete` or `stickerDelete`. Like `renameExpression`. */
  deleteExpression(expression: Emoji<G> | Sticker<G>): void;
}

/** Another bot in the server, made with `discord.member(…, { bot: true })`. */
export interface BotMember<G extends string = string> extends Member<G> {
  /**
   * Posts in `channel` as any member does, or with embeds and components, which only a bot can send.
   * @example
   * ```ts
   * const statusBot = discord.member(server, "Status", { bot: true });
   * statusBot.post(alertsChannel, { embeds: [{ title: "API down" }] });
   * ```
   */
  post(channel: ChatChannel<G>, message: BotMessage): Message<G>;
  /**
   * Edits its own `message`: the text, or its embeds and components. What `edit` leaves out stays.
   * The bot hears MESSAGE_UPDATE.
   * @example
   * ```ts
   * const alert = statusBot.post(alertsChannel, { embeds: [{ title: "API down" }] });
   * statusBot.editMessage(alert, { embeds: [{ title: "API back up" }] });
   * ```
   */
  editMessage(message: Message<G>, edit: string | BotEdit): void;
}

/** How `discord.member` makes someone join. */
interface Joining<G extends string> {
  nickname?: string | undefined;
  permissions?: bigint | undefined;
  roles?: Role<NoInfer<G>>[] | undefined;
  invite?: string | undefined;
  inactiveDays?: number | undefined;
  accountAgeDays?: number | undefined;
  acceptedRules?: boolean | undefined;
  bot?: boolean | undefined;
  addedBy?: Member<NoInfer<G>> | undefined;
}

const FIND_TIMEOUT_MS = 2000;

/** The console before any test silences it. */
const printError = console.error.bind(console);

/** How long the bot must have sent nothing before the test's end shuts it down: longer than between two requests in a row. */
const LAST_REQUESTS_MS = 20;

/** What Discord writes by itself, in the name of whoever caused it. No bot sent these. */
const BY_DISCORD = [
  MessageType.RecipientAdd,
  MessageType.RecipientRemove,
  MessageType.ChannelNameChange,
  MessageType.ChannelPinnedMessage,
  MessageType.ThreadCreated,
  MessageType.ThreadStarterMessage,
];

/**
 * discord.js has said "clientReady" since 14.22 (its Events.js), so with an older one `start` would wait for
 * ever. The version is in the User-Agent every client sends (its Options.js).
 */
function refuseOldDiscordJs(client: Client) {
  const agent = client.options.rest?.userAgentAppendix ?? "";
  const [, version, minor] = /discord\.js\/(14\.(\d+)\S*)/.exec(agent) ?? [];
  if (version && Number(minor) < 22)
    throw new Error(
      `discordjs-test-kit: the bot runs discord.js ${version}, and the kit needs 14.26.4 or newer. Update it, or look for a second copy in node_modules`,
    );
}

/**
 * discord.js's `Client#isReady`, read from the fields it reads: a bot may keep an `isReady` flag of
 * its own on its client, which discord.js never calls.
 */
function isReady(client: Client): boolean {
  const ws = client.ws as unknown as { destroyed: boolean; status: number };
  return !ws.destroyed && ws.status === 0; // Status.Ready
}

interface PlacedGuild {
  id: string;
  name: string;
  shard: number;
}

/** The bot says how many shards it runs only once it starts, so a server may not be where the test put it. */
function requireOnShard(client: Client, { id, name, shard }: PlacedGuild) {
  const count = client.options.shardCount ?? 1;
  if (shard >= count)
    throw new Error(
      `discordjs-test-kit: ${name} is on shard ${shard}, but the bot runs ${count} ${count === 1 ? "shard" : "shards"}, counted from 0. A bot with \`shards: "auto"\` runs as many as createDiscord({ shards }) says`,
    );
  if (shardOf(id, count) !== shard)
    throw new Error(
      `discordjs-test-kit: ${name} can't be put on shard ${shard} of ${count} unless the test says how many there are: createDiscord({ shards: ${count} })`,
    );
}

/**
 * Under a ShardingManager, discord.js reports each shard to the parent process and asks it for the
 * others' values (ShardClientUtil). In a test the parent is the test runner: it never answers, so
 * `client.shard.broadcastEval` would hang. The manager says it's there with SHARDING_MANAGER; without
 * it, `client.shard` is a stand-in the test made, which works.
 */
function refuseShardingManager(client: Client) {
  if (client.shard && process.env.SHARDING_MANAGER)
    throw new Error(
      "discordjs-test-kit: the bot runs under discord.js's ShardingManager, which puts each shard in a process of its own, out of the test's reach. Start the bot's own client instead, without making a ShardingManager in the test. To test several shards, give that client `shards` or `shardCount`",
    );
}

/**
 * A fake Discord for one test. Build the server, `start` your bot, act as members, then read what
 * the bot did. It shuts down when the test ends, and fails the test if the bot sent a request the kit
 * doesn't model, or crashed.
 */
class Discord {
  private client?: Client;
  /** The servers a test put on a shard. */
  private readonly placed: PlacedGuild[] = [];
  /** Messages the bot created or edited since the latest action: the ones `waitForMessage` and `waitForDM` look at. */
  private readonly written = new Set<APIMessage>();
  private readonly markAction = () => {
    this.written.clear();
    const { failures } = this.mock.rest;
    if (!failures || !this.client?.isReady()) return;
    failures.action++;
    this.botErrors.forgetPrinted();
  };
  /** Writes what the test did to the world in the log. */
  private log(method: string, ...args: unknown[]) {
    this.mock.journal.action("discord", method, args);
  }
  private acted(method: string, ...args: unknown[]) {
    this.log(method, ...args);
    this.markAction();
  }
  private readonly botErrors: BotErrors;
  private readonly crashes: Problem[] = [];

  constructor(
    private readonly mock: DiscordMock,
    private readonly quietTimeMs: number,
    private readonly failOnBotErrors: boolean,
  ) {
    startClock();
    this.botErrors = new BotErrors((found) => {
      const { how, error } = found;
      const what = how ? crashLine(found) : error.message;
      if (!this.isFailureHandled(found))
        this.crashes.push({
          what: how ? `the bot crashed: ${what}` : what,
          refused: this.lastFailure() ?? this.mock.journal.lastRefusal(),
        });
      this.mock.journal.crash(what);
      // A crash counts as activity, so `waitForBotError` looks again.
      this.mock.activity.emit("change");
    });
    mock.onMistake = (what) => this.botErrors.mistake(what);
    // A member's webhook never posts here, so what one posts under its own name is the bot's doing.
    const record = (message: APIMessage) => {
      if (message.author.id === mock.state.bot.id || message.webhook_id)
        this.written.add(message);
    };
    mock.state.on("messageCreate", record);
    mock.state.on("messageUpdate", record);
  }

  /** The request the Failure check failed since the latest action, or after `action`. */
  private lastFailure(action?: number): string | undefined {
    const { journal, rest } = this.mock;
    const request = rest.failures?.failedAfter(action);
    return request && journal.requestLine(request);
  }

  /**
   * Whether an error found while a route fails says nothing about the bot: no request failed since the
   * latest action, so it follows from what an earlier failure left undone; the bot listens for errors and
   * goes on; or it edits an answer that couldn't be sent, and a member who got none is reported anyway.
   */
  private isFailureHandled({ error, how, survived }: BotError): boolean {
    const { failures } = this.mock.rest;
    if (!failures?.failing) return false;
    if (!failures.failedAfter()) return true;
    const isLogged = how?.startsWith("logged");
    return isLogged
      ? misuseCode(error) === "InteractionNotReplied"
      : how !== undefined && survived;
  }

  /**
   * The bot token this Discord accepts: give it to a bot that reads its token itself, or to a
   * deploy script that registers commands before the bot starts. Its first part is the application
   * id in base64, as a real token's is.
   */
  get token(): string {
    return this.mock.token;
  }

  /**
   * Spread into your bot's `new Client()` options so it connects to this mock.
   * @example const client = new Client({ intents: [GatewayIntentBits.Guilds], ...discord.clientOptions });
   */
  get clientOptions(): { rest: { api: string } } {
    return this.mock.clientOptions;
  }

  /**
   * A server. `community: true` makes it a Community server, the only kind where a bot can create a
   * stage, announcement or media channel, or pause the invites. One with a stage from `discord.stageChannel` is a Community server already.
   *
   * `gradientRoles: true` lets roles there have two colors, or Discord's holographic three, as on a
   * boosted server. Without it Discord refuses them (670006).
   *
   * `boostLevel: 1`, `2` or `3` is the server's Boost level. Its voice channels can then have a bitrate
   * of up to 128, 256 or 384 kbps instead of 96. From level 2 the server takes a banner and its roles take icons.
   *
   * `shard` is the shard that gets the server and its events, for a bot that runs several, counted
   * from 0. Without it the server's id decides, as on Discord, and two servers made in the same
   * millisecond land on the same shard. It works with up to 16 shards, or with the number
   * `createDiscord({ shards })` says.
   * @example const server = discord.guild("SIN");
   * @example const server = discord.guild("SIN", { community: true });
   * @example const boosted = discord.guild("Boosted", { gradientRoles: true });
   * @example const studio = discord.guild("Studio", { boostLevel: 2 });
   * @example const second = discord.guild("Second", { shard: 1 });
   */
  guild<const G extends string>(
    name: G,
    options: {
      community?: boolean;
      gradientRoles?: boolean;
      boostLevel?: 1 | 2 | 3;
      shard?: number;
    } = {},
  ): Guild<G> {
    const { shard } = options;
    if (shard !== undefined && (!Number.isInteger(shard) || shard < 0))
      throw new Error(
        `discordjs-test-kit: shard must be a whole number, 0 or more, not ${String(shard)}`,
      );
    const { id } = this.mock.createGuild(name, options);
    if (shard !== undefined) {
      const placed = { id, name, shard };
      if (this.client && isReady(this.client))
        requireOnShard(this.client, placed);
      this.placed.push(placed);
    }
    return handle(id, name);
  }

  /**
   * A category, to group text channels under.
   * @example
   * ```ts
   * const ladderCategory = discord.category(server, "Ladder");
   * const challengesChannel = discord.textChannel(server, "challenges", ladderCategory);
   * ```
   */
  category<G extends string>(guild: Guild<G>, name: string): Category<G> {
    return handle(this.mock.createCategory(this.g(guild), name).id, name);
  }

  /** A text channel. @example const challengesChannel = discord.textChannel(server, "challenges", ladderCategory); */
  textChannel<G extends string>(
    guild: Guild<G>,
    name: string,
    category?: Category<NoInfer<G>>,
  ): TextChannel<G> {
    const parent = category
      ? this.mock.state.requireChannel(category.id)
      : undefined;
    return channelHandle(
      this.mock.createTextChannel(this.g(guild), name, { parent }),
    );
  }

  /**
   * An announcement channel: the bot can crosspost its posts to the channels that follow it.
   * @example const news = discord.announcementChannel(server, "patch-notes");
   */
  announcementChannel<G extends string>(
    guild: Guild<G>,
    name: string,
  ): TextChannel<G> {
    return channelHandle(
      this.mock.createAnnouncementChannel(this.g(guild), name),
    );
  }

  /**
   * A voice channel, which members join with `joinVoice`.
   * @example const lobby = discord.voiceChannel(server, "Lobby");
   */
  voiceChannel<G extends string>(
    guild: Guild<G>,
    name: string,
  ): VoiceChannel<G> {
    return handle(this.mock.createVoiceChannel(this.g(guild), name).id, name);
  }

  /** A stage channel in `guild`, which a moderator makes live with `startStage`. */
  stageChannel<G extends string>(
    guild: Guild<G>,
    name: string,
  ): StageChannel<G> {
    return handle(this.mock.createStageChannel(this.g(guild), name).id, name);
  }

  /**
   * A role in `guild` with no permissions, for members to pick in a role select or to give with
   * `member(…, { roles })` or `member.giveRole`. Roles stack in the order you make them, each above
   * the last, so make one the bot must hand out before `start`: the bot's own role then sits above
   * it. To change that, see `member.moveRole`.
   * @example
   * ```ts
   * const announcements = discord.role(server, "Announcements");
   * const dave = discord.member(server, "Dave", { roles: [discord.role(server, "moderator")] });
   * await discord.start(client, { commands, permissions: Permission.ManageRoles });
   * ```
   */
  role<G extends string>(guild: Guild<G>, name: string): Role<G> {
    return handle(this.mock.createRole(this.g(guild), name, 0n).id, name);
  }

  /** A forum offering these tags to its posts. @example discord.forum(server, "help", ["Solved"]) */
  forum<G extends string>(
    guild: Guild<G>,
    name: string,
    tags: string[] = [],
  ): Forum<G> {
    return channelHandle(this.mock.createForum(this.g(guild), name, tags));
  }

  /**
   * Another bot in `guild`. Its posts carry `author.bot` and can have embeds. The audit log shows it
   * added by `addedBy`, the server's owner unless you say. It takes the other options a member does.
   * @example const statusBot = discord.member(server, "Status", { bot: true });
   */
  member<G extends string>(
    guild: Guild<G>,
    name: string,
    options: Joining<G> & { bot: true },
  ): BotMember<G>;
  /**
   * A new user who has joined `guild`. `nickname` is their server nickname. `permissions` gives them
   * a role holding those permissions, for a moderator or admin who isn't the owner. `roles` gives
   * them roles made with `discord.role`, for a bot that checks roles by name. `invite` is the
   * code they join through, from `member.createInvite`: its uses go up, as invite trackers expect.
   * `inactiveDays` is how long since Discord last saw them, for prune; everyone else was seen now.
   * `accountAgeDays` is how old their Discord account is, for a bot that turns new ones away; without
   * it, the account was made just now. `acceptedRules: false` is for a server that makes new members accept its rules first: the bot
   * sees them join with `pending` true, and they can't do anything there until `acceptRules()`.
   * `bot: true` makes another bot.
   * @example const alice = discord.member(server, "Alice");
   * @example const mod = discord.member(server, "Mod", { permissions: Permission.ModerateMembers });
   * @example const carol = discord.member(server, "Carol", { invite: alice.createInvite(general) });
   * @example const dave = discord.member(server, "Dave", { roles: [discord.role(server, "moderator")] });
   * @example const erin = discord.member(server, "Erin", { accountAgeDays: 400 });
   */
  member<G extends string>(
    guild: Guild<G>,
    name: string,
    options?: Joining<G>,
  ): Member<G>;
  member<G extends string>(
    guild: Guild<G>,
    name: string,
    options: Joining<G> = {},
  ): Member<G> {
    const user = this.mock.createUser(name, {
      bot: options.bot,
      ageDays: options.accountAgeDays,
    });
    const record = this.g(guild);
    const joining = {
      nick: options.nickname,
      pending:
        options.acceptedRules === undefined
          ? undefined
          : !options.acceptedRules,
    };
    if (options.invite === undefined)
      this.mock.addMember(record, user, joining);
    else this.mock.joinWithInvite(record, options.invite, user, joining);
    if (options.permissions !== undefined)
      this.mock.createRole(record, `${name}'s role`, options.permissions, [
        user,
      ]);
    // audit-log events: BOT_ADD (28), "Bot user was added to server", by whoever authorized it.
    if (options.bot)
      recordAudit(this.mock, record, {
        action_type: AuditLogEvent.BotAdd,
        user_id: options.addedBy?.id ?? record.ownerId,
        target_id: user.id,
      });
    for (const role of options.roles ?? [])
      this.mock.giveRole(record, user, role.id);
    if (options.inactiveDays !== undefined)
      record.lastSeen.set(
        user.id,
        Date.now() - options.inactiveDays * 86_400_000,
      );
    return this.actorFor(guild, user);
  }

  /**
   * The member who owns `guild`. They have every permission, so they can run admin commands.
   * @example
   * ```ts
   * const owner = discord.owner(server);
   * const reply = await owner.runCommand(adminChannel, "config set", { channel: logChannel });
   * expect(reply.content).toBe("Logs go to #logs now.");
   * ```
   */
  owner<G extends string>(guild: Guild<G>): Member<G> {
    return this.actorFor(
      guild,
      this.mock.state.requireUser(this.g(guild).ownerId),
    );
  }

  /**
   * Logs `client` in (it must have been built with `clientOptions`), waits for ready, and registers
   * `commands` the way a deploy script would. The client is destroyed when the test ends. A bot that
   * logs itself in, on import or in its framework's setup, does so with `discord.token`; `start`
   * then waits for it instead of logging in again.
   *
   * `permissions` are what the bot's invite link grants: the bot gets a role with them in every
   * guild, including one built after `start`. Without it, it has only @everyone's. `appOwner`
   * makes a member the application's owner, `client.application.owner`.
   *
   * A bot can run several shards in this process, with `shards` or `shardCount` in its client options.
   * A client made under discord.js's `ShardingManager`, which runs each shard in a process of its own,
   * is refused.
   * @example await discord.start(bot.client, { commands, permissions: Permission.SendMessages });
   */
  async start(
    client: Client,
    options: {
      commands?: readonly ApplicationCommandDataResolvable[] | undefined;
      permissions?: bigint | undefined;
      appOwner?: Member | undefined;
    } = {},
  ): Promise<void> {
    refuseOldDiscordJs(client);
    refuseShardingManager(client);
    this.log("start", {
      permissions: options.permissions,
      commands: options.commands?.length,
    });
    this.client = client;
    this.mock.rest.waitsOutRateLimits = !client.options.rest?.rejectOnRateLimit;
    const { failures } = this.mock.rest;
    if (failures)
      failures.retries = client.options.rest?.retries ?? failures.retries;
    this.written.clear();
    this.botErrors.watchClient(client);
    if (options.appOwner) this.mock.developerId = options.appOwner.id;
    if (options.permissions !== undefined)
      this.mock.grantBot(options.permissions);
    // client.token alone doesn't say the bot logged in: discord.js copies DISCORD_TOKEN into it
    // when the client is built. Its gateway manager (`ws._ws`) exists only once login() has
    // started (WebSocketManager#connect).
    const loggingIn =
      isReady(client) ||
      // oxlint-disable-next-line no-underscore-dangle -- discord.js's own field; CI's oldest-version job runs this
      (client.ws as unknown as { _ws?: unknown })._ws != null;
    if (loggingIn && client.token !== this.mock.token)
      throw new Error(
        "discordjs-test-kit: the bot logged in with a token that isn't discord.token, so it isn't talking to this fake Discord",
      );
    if (!isReady(client)) {
      const ready = once(client, "clientReady");
      if (!loggingIn)
        await this.botErrors.whileRunning(() => client.login(this.mock.token));
      await ready;
    }
    for (const guild of this.placed) requireOnShard(client, guild);
    if (options.commands)
      await client.application!.commands.set(options.commands);
  }

  /**
   * Answers every `method path` request with `response` instead of the kit's own answer, until you call the
   * function it returns. `:name` segments match anything; a literal id fails only that channel, message
   * or member.
   * @example const recover = discord.answerWith("GET", "/attachments/:channel/:id/:name", respond.serverError(503));
   */
  answerWith(method: string, path: string, response: RestResponse): () => void {
    this.log("answerWith", method, path, response.status);
    return this.mock.use(method, path, () => response);
  }

  /**
   * Discord drops the bot's connection for long enough that its session expires. Nothing that
   * happens until `reconnect` reaches the bot as an event: Discord doesn't replay a lost session.
   * REST keeps working. A short drop that resumes is invisible to a bot, so it has no method.
   * @example
   * ```ts
   * discord.disconnect();
   * alice.post(generalChannel, { content: "!ping" }); // the bot never hears this one
   * await discord.reconnect();
   * ```
   */
  disconnect(): void {
    if (!this.client)
      throw new Error("discordjs-test-kit: disconnect needs a started bot");
    this.log("disconnect");
    this.mock.gateway.goDown();
  }

  /**
   * Discord is back after `disconnect`: the bot identifies again and receives every guild anew.
   * Resolves once discord.js reports the shard ready, or every shard when the bot runs several. That
   * takes up to 6.5s after the bot's last identify: @discordjs/ws waits 5s between identifies, plus
   * up to 1.5s (SimpleIdentifyThrottler),
   * so a test that reconnects needs a longer timeout. The bot hears `shardReady`, not `clientReady`:
   * discord.js emits `clientReady` once per client (WebSocketManager.checkShardsReady), so setup
   * done there doesn't run again.
   * @example
   * ```ts
   * it("answers again after an outage", { timeout: 10_000 }, async () => {
   *   discord.disconnect();
   *   await discord.reconnect();
   *   alice.post(generalChannel, { content: "!ping" });
   *   await discord.waitForMessage(generalChannel, "pong");
   * });
   * ```
   */
  async reconnect(): Promise<void> {
    if (!this.client)
      throw new Error("discordjs-test-kit: reconnect needs a started bot");
    this.log("reconnect");
    const waiting = new Set(this.client.ws.shards.keys());
    const ready = on(this.client, "shardReady");
    this.mock.gateway.comeBack();
    for await (const [shard] of ready) {
      waiting.delete(shard);
      if (!waiting.size) return;
    }
  }

  /**
   * An admin overrides who can use `command` in `guild` (Server Settings > Integrations): each
   * `target` is a member, a channel, or the guild itself for @everyone. The bot hears
   * `applicationCommandPermissionsUpdate` and can fetch them. Call it after `start`, once the
   * command is registered. Only an override naming a member changes whether they can run it here.
   * @example discord.setCommandPermissions(server, "ban", [{ target: mod, allow: true }]);
   */
  setCommandPermissions<G extends string>(
    guild: Guild<G>,
    command: string,
    overrides: {
      target: Member<NoInfer<G>> | TextChannel<NoInfer<G>> | Guild<NoInfer<G>>;
      allow: boolean;
    }[],
  ): void {
    const record = this.g(guild);
    const found = this.mock.state.findCommand(record.id, command);
    if (!found)
      throw new Error(
        `discordjs-test-kit: no command "${command}" in ${record.name}; call this after start`,
      );
    const { users, channels } = this.mock.state;
    this.acted("setCommandPermissions", guild, command, overrides);
    setCommandPermissions(
      this.mock,
      record,
      found.id,
      overrides.map(({ target, allow }) => ({
        id: target.id,
        type: users.has(target.id)
          ? ApplicationCommandPermissionType.User
          : channels.has(target.id)
            ? ApplicationCommandPermissionType.Channel
            : ApplicationCommandPermissionType.Role,
        permission: allow,
      })),
    );
  }

  /**
   * Something the app sells. A bot usually reads the SKU's id from its settings, so make it before the
   * bot starts and put `sku.id` there. A `"one-time purchase"` is kept for good, and a `"consumable"` can
   * be bought again once the bot consumes it.
   * @example
   * ```ts
   * const premium = discord.sku("Premium", "server subscription");
   * process.env.PREMIUM_SKU_ID = premium.id;
   * ```
   */
  sku(
    name: string,
    type:
      | "server subscription"
      | "member subscription"
      | "one-time purchase"
      | "consumable",
  ): Sku {
    return handle(createSku(this.mock.state, name, type).id, name);
  }

  /**
   * The preview Discord shows under a message that has `link`, in the bot's messages and the members'.
   * Without one, a link stays bare: the kit opens no page. As on Discord, the first message with the
   * link goes out without the preview, and the bot hears `messageUpdate` when it's there, with
   * `editedAt` still null. Later messages have it from the start.
   * @example
   * ```ts
   * discord.linkPreview("https://example.com/post/1", { title: "My cat", description: "Asleep" });
   * const post = alice.post(general, { content: "look https://example.com/post/1" });
   * await discord.waitForIdle();
   * expect(post.embeds[0]?.title).toBe("My cat");
   * ```
   */
  linkPreview(link: string, preview: APIEmbed | { toJSON(): APIEmbed }): void {
    addLinkPreview(
      this.mock,
      link,
      "toJSON" in preview ? preview.toJSON() : preview,
    );
  }

  /**
   * Discord refunds what `member` bought: the bot hears `entitlementDelete`.
   * @example discord.refund(alice, premium); // the bot should take the premium role back
   */
  refund(member: Member, sku: Sku): void {
    this.acted("refund", member, sku);
    refund(this.mock, ...purchase(this.mock, member, sku));
  }

  /**
   * Discord ends `member`'s subscription at once, as when their card keeps being refused. The bot hears
   * `entitlementUpdate`, with `endsAt` now in the past, and `subscriptionUpdate`. For one they canceled,
   * use `member.cancelSubscription`.
   * @example discord.endSubscription(alice, premium);
   */
  endSubscription(member: Member, sku: Sku): void {
    this.acted("endSubscription", member, sku);
    endSubscription(this.mock, ...purchase(this.mock, member, sku));
  }

  /**
   * The admins of `guild` kick the bot. It gets `guildDelete` and hears nothing from the guild
   * after, as on Discord; its members can no longer use its commands there.
   * @example discord.kickBot(server); // a bot that cleans up its settings on guildDelete should
   */
  kickBot(guild: Guild): void {
    this.acted("kickBot", guild);
    this.mock.removeBot(this.g(guild));
  }

  /**
   * A Discord outage takes `guild` away: the bot gets `guildUnavailable` and hears nothing from it
   * until `endOutage`, which brings `guildAvailable`. REST still answers during the outage.
   * @example discord.startOutage(server); discord.endOutage(server);
   */
  startOutage(guild: Guild): void {
    this.acted("startOutage", guild);
    this.mock.gateway.startOutage(this.g(guild));
  }

  /** Ends `startOutage`: the bot gets the guild again, with `guildAvailable`. */
  endOutage(guild: Guild): void {
    this.acted("endOutage", guild);
    this.mock.gateway.endOutage(this.g(guild));
  }

  /**
   * Takes `permission` from `who` (a member, a role, `"bot"` or `"everyone"`) in `channel`: a channel
   * overwrite denying it, announced as CHANNEL_UPDATE, which keeps what the target's overwrite
   * already allowed or denied. Discord then answers the bot there as it would: 50001 Missing Access
   * without View Channel, without Connect in a voice channel and without Send Messages in Threads in a
   * thread, else 50013. Without Embed Links, a message with text is sent and loses its embeds.
   * @example discord.deny(isoChannel, "bot", Permission.SendMessages);
   * @example discord.deny(staffChannel, "everyone", Permission.ViewChannel);
   */
  deny<G extends string>(
    channel:
      | TextChannel<G>
      | VoiceChannel<G>
      | StageChannel<G>
      | Forum<G>
      | Category<G>,
    who: Member<NoInfer<G>> | Role<NoInfer<G>> | "bot" | "everyone",
    permission: bigint,
  ): void {
    this.log("deny", channel, who, permission);
    this.overwrite(channel, who, { deny: permission });
  }

  /**
   * The opposite of `deny`: allows `permission` in `channel` for `who`, despite roles that don't
   * grant it.
   * @example discord.allow(staffChannel, mods, Permission.ViewChannel);
   */
  allow<G extends string>(
    channel:
      | TextChannel<G>
      | VoiceChannel<G>
      | StageChannel<G>
      | Forum<G>
      | Category<G>,
    who: Member<NoInfer<G>> | Role<NoInfer<G>> | "bot" | "everyone",
    permission: bigint,
  ): void {
    this.log("allow", channel, who, permission);
    this.overwrite(channel, who, { allow: permission });
  }

  private overwrite(
    channel: { id: string },
    who: Member | Role | "bot" | "everyone",
    perms: { allow?: bigint; deny?: bigint },
  ) {
    this.markAction();
    const record = this.mock.state.requireChannel(channel.id);
    const guildId = "guild_id" in record ? record.guild_id! : "";
    const target =
      who === "everyone"
        ? { id: guildId, type: 0 as const }
        : who === "bot"
          ? { id: this.mock.state.bot.id, type: 1 as const }
          : who instanceof MemberActor
            ? { id: who.id, type: 1 as const }
            : { id: who.id, type: 0 as const };
    // An overwrite replaces the target's earlier one: keep what it allowed or denied before.
    const existing = (
      "permission_overwrites" in record ? record.permission_overwrites : []
    )?.find((o) => o.id === target.id);
    const allow = BigInt(existing?.allow ?? 0) & ~(perms.deny ?? 0n);
    const deny = BigInt(existing?.deny ?? 0) & ~(perms.allow ?? 0n);
    if (who === "bot") this.mock.granted |= perms.allow ?? 0n;
    this.mock.setOverwrite(record, target, {
      allow: allow | (perms.allow ?? 0n),
      deny: deny | (perms.deny ?? 0n),
    });
  }

  /**
   * Time passes for the bot: `Date` moves `ms` forward, and what the bot set to happen in that time happens,
   * in order. That's `setTimeout`, `setInterval` and `node:timers/promises`, job schedulers such as node-cron,
   * and collectors, which end with `time` or `idle`. Each one reads the time it was due, and what it sends to
   * Discord lands before the next. A timer that isn't due yet has `ms` less to wait.
   *
   * Waits for the bot to go quiet before and after, for 100ms or `quietTimeMs`, whichever is longer. `Date`
   * is back to normal when the test ends. An interaction is over after 15 minutes, as on Discord: skip
   * past that, and the bot can't edit its reply any more.
   *
   * One skip fires 100,000 timers at most, then throws: about a day of a loop that runs every second. The clock is the whole process's, so don't use it in `test.concurrent`.
   *
   * These keep real time: the timers of database drivers, HTTP clients and discord.js itself, those set
   * before the test file imports the kit or by an earlier test, those `vi.useFakeTimers` replaced, and
   * `performance.now()`.
   * @example await discord.skipTime(60_000); expect(menu.content).toBe("Timed out.");
   * @example await discord.skipTime(24 * 60 * 60_000); await discord.waitForDM(alice, "Your reminder");
   */
  async skipTime(ms: number): Promise<void> {
    this.log("skipTime", ms);
    if (!Number.isFinite(ms) || ms < 0)
      throw new Error(
        `discordjs-test-kit: skipTime takes a number of milliseconds, 0 or more, not ${String(ms)}`,
      );
    const quietMs = Math.max(this.quietTimeMs, 100);
    // The bot may still be setting its timers after its reply, as a collector starts after it.
    await this.mock.waitForIdle({ quietMs });
    this.markAction();
    await this.mock.skipTime(ms, quietMs);
  }

  /** Discord archives `thread` for inactivity: it moves from the active list to the archived one. */
  autoArchive(thread: Thread): void {
    this.acted("autoArchive", thread);
    this.mock.archiveThread(this.mock.state.requireChannel(thread.id));
  }

  /**
   * Waits up to 2 seconds for the bot to start a thread from `message`, and resolves with it. A
   * thread started from a message shares its id, so this finds it whatever its name.
   * @example const thread = await discord.waitForThreadFrom(alice.post(helpChannel, { content: "help?" }));
   */
  async waitForThreadFrom<G extends string>(
    message: Message<G>,
  ): Promise<Thread<G>> {
    const channel = this.mock.state.requireChannel(message.channel_id);
    const started = () => {
      const thread = this.mock.state.channels.get(message.id);
      return thread && "thread_metadata" in thread
        ? handle<Thread<G>>(thread.id, thread.name ?? "")
        : undefined;
    };
    const now = started();
    if (now) return now;
    try {
      await this.mock.waitForMessage(
        (m) => m.id === message.id && !!started(),
        { timeoutMs: FIND_TIMEOUT_MS },
      );
    } catch {
      throw new Error(
        `discordjs-test-kit: the bot started no thread from ${shown(message)} in #${channel.name} within ${FIND_TIMEOUT_MS / 1000}s`,
      );
    }
    return started()!;
  }

  /**
   * Waits for a thread in `channel` whose name contains `name` (or matches it when it's a RegExp):
   * one the bot started, from a message or not. Resolves with the newest match; rejects after 2
   * seconds, naming the threads there.
   * @example const ticket = await discord.waitForThread(supportChannel, "ticket-alice");
   */
  async waitForThread<G extends string>(
    channel: TextChannel<G>,
    name: string | RegExp,
  ): Promise<Thread<G>> {
    const state = this.mock.state;
    const threads = () =>
      [...state.channels.values()].filter(
        (c) =>
          "parent_id" in c &&
          c.parent_id === channel.id &&
          "thread_metadata" in c,
      );
    const wanted = (c: { name?: string | null }) =>
      matches(c.name ?? "", name, { partial: true });
    const found =
      threads().findLast(wanted) ??
      (await this.mock
        .waitForThread((t) => threads().includes(t) && wanted(t), {
          timeoutMs: FIND_TIMEOUT_MS,
        })
        .catch(() => undefined));
    if (!found) {
      const names = threads().map((t) => `"${t.name}"`);
      throw new Error(
        `discordjs-test-kit: no thread in #${channel.name} matched ${quote(name)} within ${FIND_TIMEOUT_MS / 1000}s. ${names.length ? `Threads there: ${names.join(", ")}` : "It has no threads"}`,
      );
    }
    return handle(found.id, found.name ?? "");
  }

  /**
   * Waits for a text channel in `guild` whose name contains `name` (or matches it when it's a
   * RegExp), such as one the bot creates for a ticket. Resolves with the newest match; rejects after
   * 2 seconds, naming the server's text channels.
   * @example await alice.click(panel, "Open ticket"); const ticket = await discord.waitForTextChannel(server, "ticket-alice");
   */
  async waitForTextChannel<G extends string>(
    guild: Guild<G>,
    name: string | RegExp,
  ): Promise<TextChannel<G>> {
    const record = this.g(guild);
    return this.waitForNamed(name, `text channel in ${record.name}`, {
      all: () =>
        record.channelIds
          .map((id) => this.mock.state.requireChannel(id))
          .filter((c) => c.type === ChannelType.GuildText),
      list: (names) =>
        names.length
          ? `Text channels there: ${names.map((n) => `#${n}`).join(", ")}`
          : "It has no text channels",
    });
  }

  /**
   * Waits for a voice channel in `guild` whose name contains `name` (or matches it when it's a
   * RegExp), such as the room a bot makes for whoever joins. Resolves with the newest match; rejects
   * after 2 seconds, naming the server's voice channels.
   * @example alice.joinVoice(lobby); const room = await discord.waitForVoiceChannel(server, "Alice's room");
   */
  async waitForVoiceChannel<G extends string>(
    guild: Guild<G>,
    name: string | RegExp,
  ): Promise<VoiceChannel<G>> {
    const record = this.g(guild);
    return this.waitForNamed(name, `voice channel in ${record.name}`, {
      all: () =>
        record.channelIds
          .map((id) => this.mock.state.requireChannel(id))
          .filter((c) => c.type === ChannelType.GuildVoice),
      list: (names) =>
        names.length
          ? `Voice channels there: ${names.join(", ")}`
          : "It has no voice channels",
    });
  }

  /**
   * Waits for a forum in `guild` whose name contains `name` (or matches it when it's a RegExp), such
   * as one the bot creates, so members can post in it. Resolves with the newest match; rejects after 2
   * seconds, naming the server's forums.
   * @example const help = await discord.waitForForum(server, "help"); alice.postInForum(help, { title: "Broken", content: "?" });
   */
  async waitForForum<G extends string>(
    guild: Guild<G>,
    name: string | RegExp,
  ): Promise<Forum<G>> {
    const record = this.g(guild);
    return this.waitForNamed(name, `forum in ${record.name}`, {
      all: () =>
        record.channelIds
          .map((id) => this.mock.state.requireChannel(id))
          .filter(isForum),
      list: (names) =>
        names.length ? `Forums there: ${names.join(", ")}` : "It has no forums",
    });
  }

  /**
   * Waits for a role in `guild` whose name contains `name` (or matches it when it's a RegExp), such
   * as one the bot creates, so a moderator can give, edit or move it. Resolves with the newest match;
   * rejects after 2 seconds, naming the server's roles.
   * @example const red = await discord.waitForRole(server, "Red"); discord.owner(server).moveRole(red, { above: "bot" });
   */
  async waitForRole<G extends string>(
    guild: Guild<G>,
    name: string | RegExp,
  ): Promise<Role<G>> {
    const record = this.g(guild);
    return this.waitForNamed(name, `role in ${record.name}`, {
      all: () =>
        [...record.roles.values()].filter((role) => role.id !== record.id),
      list: (names) =>
        names.length ? `Roles there: ${names.join(", ")}` : "It has no roles",
    });
  }

  /** The newest of `all()` whose name matches, once there is one. The error ends with `list`. */
  private async waitForNamed<H>(
    name: string | RegExp,
    what: string,
    {
      all,
      list,
    }: {
      all: () => { id: string; name?: string | null }[];
      list: (names: string[]) => string;
    },
  ): Promise<H> {
    const named = () => all().map((one) => ({ ...one, name: one.name ?? "" }));
    const found = await this.mock
      .waitFor(
        () =>
          named().findLast((one) => matches(one.name, name, { partial: true })),
        { timeoutMs: FIND_TIMEOUT_MS },
      )
      .catch(() => undefined);
    if (found) return handle(found.id, found.name);
    throw new Error(
      `discordjs-test-kit: no ${what} matched ${quote(name)} within ${FIND_TIMEOUT_MS / 1000}s. ${list(named().map((one) => one.name))}`,
    );
  }

  /**
   * Waits for the bot to play sound in `channel` over a voice connection (@discordjs/voice, or
   * anything that speaks Discord's voice protocol): silence frames don't count. Rejects after 2
   * seconds, saying where the bot's voice connection is. Its client needs the GuildVoiceStates
   * intent, as on Discord.
   * @example await alice.runCommand(general, "play", { song: "intro" }); await discord.waitForSound(lobby);
   */
  async waitForSound(channel: VoiceChannel | StageChannel): Promise<void> {
    const server = this.mock.voiceServer;
    const playing = () =>
      [...server.sessions.values()].some(
        (s) => s.channelId === channel.id && s.soundPackets > 0,
      );
    if (playing()) return;
    const heard = await new Promise<boolean>((resolve) => {
      const listen = () => {
        if (!playing()) return;
        clearTimeout(timer);
        server.off("sound", listen);
        resolve(true);
      };
      const timer = setTimeout(() => {
        server.off("sound", listen);
        resolve(false);
      }, FIND_TIMEOUT_MS);
      server.on("sound", listen);
    });
    if (heard) return;
    const record = this.mock.state.requireChannel(channel.id);
    const session = server.sessions.get(
      "guild_id" in record ? (record.guild_id ?? "") : "",
    );
    const refused = server.refusals.get(
      "guild_id" in record ? (record.guild_id ?? "") : "",
    );
    const where =
      refused?.channelId === channel.id
        ? refused.why
        : !session
          ? "the bot has no voice connection in that server"
          : session.channelId !== channel.id
            ? `the bot is in ${this.mock.state.requireChannel(session.channelId).name}`
            : !session.secretKey
              ? "the bot's voice connection never got ready"
              : "the bot is connected there but sent no sound";
    throw new Error(
      `discordjs-test-kit: didn't hear the bot in ${channel.name} within ${FIND_TIMEOUT_MS / 1000}s: ${where}`,
    );
  }

  /** The voice or stage channel the bot is in, in `guild`, or null. */
  botVoiceChannel<G extends string>(
    guild: Guild<G>,
  ): VoiceChannel<G> | StageChannel<G> | null {
    const voice = this.mock.state.voiceStates
      .get(guild.id)
      ?.get(this.mock.state.bot.id);
    if (!voice?.channel_id) return null;
    const channel = this.mock.state.requireChannel(voice.channel_id);
    return handle(channel.id, channel.name ?? "");
  }

  /**
   * Every message everyone in `channel` can see, oldest first. One only a single member can see (an
   * ephemeral one) isn't there: `waitForMessage` finds those too, and an action resolves with it when
   * it's the bot's reply.
   * @example
   * ```ts
   * alice.post(generalChannel, { content: "!ping" });
   * await discord.waitForMessage(generalChannel, "pong");
   * await discord.waitForIdle();
   * expect(discord.messages(generalChannel).map((m) => m.content)).toEqual(["!ping", "pong"]);
   * ```
   */
  messages<G extends string>(channel: ChatChannel<G>): Message<G>[] {
    return this.mock.historyIn(channel.id) as Message<G>[];
  }

  /**
   * The bot's DMs with `member`, oldest first. To wait for one, use `waitForDM`.
   * @example
   * ```ts
   * alice.dm({ content: "!help" });
   * await discord.waitForDM(alice, /commands/);
   * expect(discord.dms(alice)).toHaveLength(2); // Alice's !help and the bot's answer
   * ```
   */
  dms(member: Member): Message<never>[] {
    return this.mock.messagesIn(
      this.mock.state.dmChannel(member.id).id,
    ) as Message<never>[];
  }

  /**
   * Waits for a message the bot created or edited in `channel` (or a thread) since the latest
   * action (a member's action, `start` or `autoArchive`). Its text must contain `text`, or match it
   * when it's a RegExp; the text is the content plus each embed's title, description, fields and
   * footer. Resolves with the newest match already written, else the first one to land; rejects
   * after 2 seconds, showing the last messages. To check the bot did nothing more, or nothing at
   * all, `await discord.waitForIdle()` first.
   * @example await discord.waitForMessage(leaderboardChannel, /Bobby/);
   */
  async waitForMessage<G extends string>(
    channel: ChatChannel<G>,
    text: string | RegExp,
  ): Promise<Message<G>> {
    return (await this.waitForWritten(
      channel.id,
      `#${channel.name}`,
      text,
    )) as Message<G>;
  }

  /**
   * Waits for a direct message the bot sent `member`, like `waitForMessage` does in a channel.
   * @example alice.dm({ content: "!help" }); await discord.waitForDM(alice, /commands/);
   */
  async waitForDM(
    member: Member,
    text: string | RegExp,
  ): Promise<Message<never>> {
    return (await this.waitForWritten(
      this.mock.state.dmChannel(member.id).id,
      `${member.name}'s DMs`,
      text,
    )) as Message<never>;
  }

  private async waitForWritten(
    channelId: string,
    place: string,
    text: string | RegExp,
  ): Promise<APIMessage> {
    const wanted = (m: APIMessage) =>
      m.channel_id === channelId &&
      !BY_DISCORD.includes(m.type) &&
      matches(readable(m), text, { partial: true });
    const match = this.mock
      .messagesIn(channelId)
      .findLast((m) => this.written.has(m) && wanted(m));
    if (match) return match;
    try {
      return await this.mock.waitForMessage(wanted, {
        timeoutMs: FIND_TIMEOUT_MS,
      });
    } catch {
      const last = this.mock
        .messagesIn(channelId)
        .slice(-3)
        .map((m) => shown(m));
      throw new Error(
        `discordjs-test-kit: no message in ${place} written since the last action matched ${quote(text)} within ${FIND_TIMEOUT_MS / 1000}s. ${last.length ? `Last ${last.length}: ${last.join(", ")}` : "It has no messages"}`,
      );
    }
  }

  /**
   * Waits until the bot has gone quiet: no request to Discord open and nothing new for it for 100ms.
   * Use it before asserting the bot sent exactly one reply, or none. A bot that works longer than
   * 100ms before its first request looks done, so wait on `waitForMessage` for what it should send.
   * @example alice.post(generalChannel, { content: "hello" }); await discord.waitForIdle(); expect(discord.messages(generalChannel)).toHaveLength(1);
   */
  waitForIdle(): Promise<void> {
    return this.mock.waitForIdle();
  }

  /**
   * Waits up to 2 seconds for an error the bot should have, and resolves with it: one it didn't
   * catch, or one it logged that only a bug raises, such as a `TypeError` or discord.js's "already
   * replied". Its name and message must contain `text`, or match it when it's a RegExp. The errors
   * it matches don't fail the test; any other does. An error that nothing caught, in a bot without
   * `client.on("error", …)`, ends the bot's process on a real server, and vitest fails the run for it
   * whatever the test expects.
   * @example
   * ```ts
   * alice.post(generalChannel, { content: "!stats" });
   * await discord.waitForBotError(/already been sent or deferred/);
   * ```
   */
  async waitForBotError(text: string | RegExp): Promise<Error> {
    const wanted = (error: Error) =>
      matches(errorText(error), text, { partial: true });
    const found = await this.mock
      .waitFor(() => this.botErrors.expect(wanted), {
        timeoutMs: FIND_TIMEOUT_MS,
      })
      .catch(() => undefined);
    if (found) return found;
    const others = this.botErrors.all.map(({ error }) => errorLine(error));
    throw new Error(
      `discordjs-test-kit: no error of the bot's matched ${quote(text)} within ${FIND_TIMEOUT_MS / 1000}s. ${others.length ? `It had: ${others.join(", ")}` : "It had none"}`,
    );
  }

  /** For `check-permissions`: what the bot got wrong in this test. */
  // oxlint-disable-next-line no-unused-private-class-members -- the `discord` fixture calls it by name
  private async record(folder: string, task: RunnerTask) {
    await this.mock.waitForIdle().catch(() => {});
    const { journal, rest } = this.mock;
    const unanswered = (this.client ? await this.mock.unanswered() : []).filter(
      ({ run }) => {
        if (!rest.failures?.failing) return true;
        const failed = rest.failures.failedAfter(run.action);
        // An answer that fails leaves the bot nothing to answer with, and is no other interaction's doing.
        return failed && !this.mock.answersInteraction(failed.path);
      },
    );
    const names: string[] = [];
    for (let at: RunnerTask | undefined = task; at; at = at.suite)
      names.unshift(at.name);
    writeRecord(folder, {
      test: [task.file.name, ...names].join(" > "),
      granted: String(this.mock.granted),
      routes: [...(rest.failures?.routes ?? [])],
      problems: [
        ...this.crashes,
        ...unanswered.map(({ run, reason }) => ({
          what: `${journal.interactionCalled(run.id)} got no answer: ${reason}`,
          refused:
            this.lastFailure(run.action) ?? journal.lastRefusal(run.createdAt),
        })),
      ].map((problem) => ({ ...problem, what: journal.safe(problem.what) })),
    });
  }

  // oxlint-disable-next-line no-unused-private-class-members -- the `discord` fixture calls it by name
  private async close(): Promise<void> {
    // A bot often does more after the answer the test waited for, and may crash on it.
    if (this.client)
      await this.mock
        .waitForIdle({
          quietMs: LAST_REQUESTS_MS,
          timeoutMs: 500,
          throughRateLimits: false,
        })
        .catch(() => {});
    this.botErrors.stop();
    resetClock();
    const failures = this.failOnBotErrors
      ? this.botErrors.unexpected().map(crashed)
      : [];
    await this.client?.destroy();
    try {
      this.mock.assertNoUnhandledRequests();
    } catch (error) {
      failures.unshift(error as Error);
    }
    await this.mock.close();
    if (failures.length === 1) throw failures[0]!;
    // Vitest reports each error of an AggregateError as its own.
    if (failures.length) throw new AggregateError(failures);
  }

  private g(guild: Guild) {
    return this.mock.state.requireGuild(guild.id);
  }

  private actorFor<G extends string>(
    guild: Guild<G>,
    user: APIUser,
  ): Member<G> {
    const actor = new MemberActor(
      this.mock,
      this.markAction,
      this.quietTimeMs,
      guild.id,
      user.id,
      user.username,
    );
    const { journal } = this.mock;
    // What the test calls goes in the log; what one action calls on `this` doesn't.
    return new Proxy(actor, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        // Its own fields as they are, so two handles of a member still compare equal.
        if (
          typeof value !== "function" ||
          key === "constructor" ||
          Object.hasOwn(target, key)
        )
          return value;
        return (...args: unknown[]) => {
          journal.action(actor.name, String(key), args);
          return Reflect.apply(value, actor, args);
        };
      },
    }) as never;
  }
}

export type { Discord };

class MemberActor {
  constructor(
    private readonly mock: DiscordMock,
    private readonly markAction: () => void,
    private readonly quietTimeMs: number,
    readonly guildId: string,
    readonly id: string,
    readonly name: string,
  ) {}

  /**
   * A bot that registers its own commands while it starts may not have finished when the test acts.
   * While no command at all is registered where `channel` is, wait for the bot to register some,
   * up to the usual 2 seconds. One registered already means a wrong name fails at once.
   */
  private async untilCommandsRegistered(where: APIChannel) {
    const guildId = "guild_id" in where ? where.guild_id : undefined;
    const registered = () =>
      this.mock.state.commandsVisibleIn(guildId).length > 0;
    if (registered()) return;
    await this.mock
      .waitFor(() => (registered() ? where : undefined), {
        timeoutMs: FIND_TIMEOUT_MS,
      })
      .catch(() => undefined);
  }

  private commandPlace(place: CommandPlace): APIChannel {
    const { state } = this.mock;
    return place === "DM"
      ? state.dmChannel(this.id)
      : state.requireChannel(place.id);
  }

  async runCommand(
    channel: CommandPlace,
    command: string,
    options: Record<string, OptionValue> = {},
    form?: Form,
  ): Promise<APIMessage> {
    const where = this.commandPlace(channel);
    await this.untilCommandsRegistered(where);
    await this.botSettled();
    const values = optionIds(options);
    return this.answer(this.actor().slashCommand(where, command, values), form);
  }

  async typeInOption(
    channel: CommandPlace,
    command: string,
    option: string,
    typed: string | number,
    filled: Record<string, OptionValue> = {},
  ): Promise<Choice[]> {
    const where = this.commandPlace(channel);
    await this.untilCommandsRegistered(where);
    return this.actor()
      .autocomplete(where, command, option, typed, optionIds(filled))
      .suggestions();
  }

  async runUserCommand(
    channel: CommandPlace,
    command: string,
    member: Member,
    form?: Form,
  ): Promise<APIMessage> {
    const where = this.commandPlace(channel);
    await this.untilCommandsRegistered(where);
    await this.botSettled();
    const state = this.mock.state;
    return this.answer(
      this.actor().contextMenu(where, state.requireUser(member.id), command),
      form,
    );
  }

  async runMessageCommand(
    channel: CommandPlace,
    command: string,
    message: APIMessage,
    form?: Form,
  ): Promise<APIMessage> {
    const where = this.commandPlace(channel);
    await this.untilCommandsRegistered(where);
    await this.botSettled();
    const state = this.mock.state;
    return this.answer(
      this.actor().contextMenu(
        where,
        state.requireMessage(message.channel_id, message.id),
        command,
      ),
      form,
    );
  }

  async click(
    message: APIMessage,
    button: string | RegExp | Position,
    form?: Form,
  ): Promise<APIMessage> {
    await this.botSettled();
    return this.answer(this.actor().clickButton(message, button), form);
  }

  async select(
    message: APIMessage,
    what:
      | string
      | RegExp
      | Pickable
      | (string | RegExp)[]
      | Pickable[]
      | InMenu,
    form?: Form,
  ): Promise<APIMessage> {
    await this.botSettled();
    const { row, pick: picks } =
      typeof what === "object" && "pick" in what
        ? what
        : { row: undefined, pick: what };
    const list = Array.isArray(picks) ? picks : [picks];
    const labels = list.filter(
      (pick): pick is string | RegExp =>
        typeof pick === "string" || pick instanceof RegExp,
    );
    return this.answer(
      labels.length
        ? this.actor().selectOption(message, labels, row)
        : this.actor().pickEntities(
            message,
            (list as Pickable[]).map((pick) => pick.id),
            row,
          ),
      form,
    );
  }

  /**
   * A member reads a message before using its components, and types a command after reading the
   * last answer, so the bot has finished what it does after sending it, such as starting a component
   * collector or saving what the command started. A bot still busy after the idle wait gets the
   * action anyway, as a member wouldn't wait forever. Actions started together wait together: each
   * with its own wait, the first would keep the bot busy and the others would land after it's done.
   */
  private botSettled() {
    return (this.mock.settling ??= this.mock
      .waitForIdle({ quietMs: this.quietTimeMs })
      .catch(() => {})
      .finally(() => (this.mock.settling = undefined)));
  }

  /** The visible reply to an action, filling and submitting the form first when the bot opens one. */
  private async answer(run: InteractionRun, form?: Form): Promise<APIMessage> {
    await run.acknowledged();
    if (!form) return run.reply();
    if (!run.modal) {
      // Often why there's no form: "Slow down, try again in 10s".
      const said = await run.reply().then(
        (message) => (message === run.source ? "" : ` ${shown(message)}`),
        () => "",
      );
      throw new Error(
        `discordjs-test-kit: ${this.name} was given a form to fill, but the bot answered${said} without opening one`,
      );
    }
    return this.mock.as(this.user()).submitForm(run, form).reply();
  }

  post(channel: ChatChannel, message: BotMessage): APIMessage {
    return this.actor().sendMessage(
      this.mock.state.requireChannel(channel.id),
      message,
    );
  }

  /** Sends the bot a direct message. Read its answer with `discord.waitForDM(member, …)`. */
  dm(message: UserMessage): APIMessage {
    return this.actor().sendMessage(
      this.mock.state.dmChannel(this.id),
      message,
    );
  }

  postInForum(
    forum: Forum,
    post: UserMessage & { title: string; tags?: string[] | undefined },
  ): { thread: Thread; message: APIMessage } {
    const { thread, message } = this.actor().forumPost(
      this.mock.state.requireChannel(forum.id),
      post,
    );
    return { thread: handle(thread.id, post.title), message };
  }

  startThread(
    where: TextChannel | APIMessage,
    name: string,
    options: { private?: boolean } = {},
  ): Thread {
    const message = "channel_id" in where ? where : undefined;
    const thread = this.actor().startThread(
      this.mock.state.requireChannel(message?.channel_id ?? where.id),
      { name, isPrivate: !!options.private, ...(message ? { message } : {}) },
    );
    return handle(thread.id, name);
  }

  editMessage(message: APIMessage, edit: string | BotEdit): void {
    this.actor().editOwnMessage(message, edit);
  }

  deleteMessage(message: APIMessage): void {
    this.actor().deleteOwnMessage(message);
  }

  react(message: APIMessage, emoji: string | Emoji | ShownEmoji): void {
    this.actor().react(message, emojiText(emoji));
  }

  unreact(message: APIMessage, emoji: string | Emoji | ShownEmoji): void {
    this.actor().unreact(message, emojiText(emoji));
  }

  vote(message: APIMessage, answer: string | string[]): void {
    this.actor().vote(message, [answer].flat());
  }

  unvote(message: APIMessage): void {
    this.actor().removeVote(message);
  }

  startStage(stage: StageChannel, topic: string): void {
    this.actor().startStage(this.mock.state.requireChannel(stage.id), topic);
  }

  endStage(stage: StageChannel): void {
    this.actor().endStage(this.mock.state.requireChannel(stage.id));
  }

  startTyping(channel: ChatChannel): void {
    this.actor().startTyping(this.mock.state.requireChannel(channel.id));
  }

  closeDMs(): void {
    this.markAction();
    this.mock.state.closedDms.add(this.id);
  }

  setPresence(presence: PresenceInput): void {
    this.markAction();
    setPresence(this.mock, this.user(), presence);
  }

  setNickname(nick: string | null): void {
    this.markAction();
    this.mock.setNickname(this.guild(), this.user(), nick);
  }

  setDisplayName(name: string | null): void {
    this.markAction();
    this.mock.setDisplayName(this.user(), name);
  }

  acceptRules(): void {
    this.markAction();
    const guild = this.mock.state.requireGuild(this.guildId);
    acceptRules(this.mock, guild, this.user());
  }

  buy(sku: Sku): void {
    this.markAction();
    buy(this.mock, ...purchase(this.mock, this, sku));
  }

  cancelSubscription(sku: Sku): void {
    this.markAction();
    cancelSubscription(this.mock, ...purchase(this.mock, this, sku));
  }

  leaveGuild(): void {
    this.markAction();
    const guild = this.mock.state.requireGuild(this.guildId);
    this.mock.removeMember(guild, this.user());
  }

  kick(member: Member, reason?: string): void {
    this.markAction();
    this.mock.moderate(
      this.guild(),
      this.user(),
      this.userOf(member),
      "kick",
      reason,
    );
  }

  ban(member: Member, reason?: string): void {
    this.markAction();
    this.mock.moderate(
      this.guild(),
      this.user(),
      this.userOf(member),
      "ban",
      reason,
    );
  }

  giveRole(member: Member, role: Role): void {
    this.setRole(member, role, true);
  }

  removeRole(member: Member, role: Role): void {
    this.setRole(member, role, false);
  }

  private setRole(member: Member, role: Role, held: boolean) {
    this.markAction();
    moderateMemberRole(
      this.mock,
      this.guild(),
      this.user(),
      this.userOf(member),
      this.roleOf(role),
      held,
    );
  }

  editRole(
    role: Role,
    changes: {
      name?: string | undefined;
      permissions?: bigint | undefined;
      mentionable?: boolean | undefined;
    },
  ): void {
    this.markAction();
    moderateRole(
      this.mock,
      this.guild(),
      this.user(),
      this.roleOf(role),
      changes,
    );
  }

  moveRole(
    role: Role,
    { above, below }: { above?: Role | "bot"; below?: Role | "bot" },
  ): void {
    const other = above ?? below;
    if (!other)
      throw new Error(
        'discordjs-test-kit: moveRole needs { above } or { below }: a role, or "bot"',
      );
    this.markAction();
    moderateRolePosition(
      this.mock,
      this.guild(),
      this.user(),
      this.roleOf(role),
      above ? "above" : "below",
      other === "bot" ? this.botRole() : this.roleOf(other),
    );
  }

  createRole(name: string, permissions?: bigint): Role {
    this.markAction();
    const { id } = moderateNewRole(
      this.mock,
      this.guild(),
      this.user(),
      name,
      permissions,
    );
    return handle(id, name);
  }

  deleteRole(role: Role): void {
    this.markAction();
    moderateRoleDeletion(
      this.mock,
      this.guild(),
      this.user(),
      this.roleOf(role),
    );
  }

  createChannel(name: string, category?: Category): TextChannel {
    this.markAction();
    return channelHandle(
      this.mock.userCreatesChannel(
        this.user(),
        this.guild(),
        name,
        category && this.mock.state.requireChannel(category.id),
      ),
    );
  }

  deleteChannel(
    channel: TextChannel | VoiceChannel | StageChannel | Forum | Category,
  ): void {
    this.markAction();
    this.mock.userDeletesChannel(
      this.user(),
      this.mock.state.requireChannel(channel.id),
    );
  }

  createWebhook(channel: TextChannel, name: string): void {
    this.markAction();
    userCreatesWebhook(
      this.mock,
      this.user(),
      this.mock.state.requireChannel(channel.id),
      name,
    );
  }

  private roleOf(role: Role) {
    const found = this.guild().roles.get(role.id);
    if (!found)
      throw new Error(
        `discordjs-test-kit: ${this.guild().name} has no role ${role.name}: it was deleted, or it's another server's`,
      );
    return found;
  }

  private botRole() {
    const guild = this.guild();
    const role = highestRole(guild, this.mock.state.bot.id);
    if (role.id === guild.id)
      throw new Error(
        `discordjs-test-kit: the bot has no role in ${guild.name}: start it with permissions to give it one`,
      );
    return role;
  }

  createInvite(
    channel: TextChannel,
    options: { maxUses?: number | undefined } = {},
  ): string {
    this.markAction();
    const where = this.mock.state.requireChannel(channel.id);
    this.mock.requireMembership(
      this.user(),
      where,
      Permission.CreateInstantInvite,
      "create an invite",
    );
    return createInvite(this.mock, where, this.user(), {
      max_uses: options.maxUses,
    }).code;
  }

  joinVoice(channel: VoiceChannel | StageChannel): void {
    this.markAction();
    this.mock.joinVoice(
      this.guild(),
      this.user(),
      this.mock.state.requireChannel(channel.id),
    );
  }

  leaveVoice(): void {
    this.markAction();
    this.mock.joinVoice(this.guild(), this.user(), null);
  }

  async speak(audio?: Uint8Array[]): Promise<void> {
    this.markAction();
    await speak(this.mock, this.guild(), this.user(), audio);
  }

  lockThread(thread: Thread): void {
    const record = this.mock.state.requireChannel(thread.id);
    const parentId = "parent_id" in record ? record.parent_id : undefined;
    // Modifying a thread needs Manage Threads, except unarchiving an unlocked one:
    // docs.discord.food/resources/channel#modify-channel. A thread takes its parent's overwrites.
    const parent = this.mock.state.requireChannel(parentId ?? thread.id);
    if (
      !(
        computePermissions(this.mock.state, this.guild(), this.id, parent) &
        Permission.ManageThreads
      )
    )
      throw new Error(
        `discordjs-test-kit: ${this.name} can't lock ${thread.name} without Manage Threads`,
      );
    this.markAction();
    this.mock.lockThread(record, this.user());
  }

  renameGuild(name: string): void {
    const guild = this.guild();
    if (
      !(
        computePermissions(this.mock.state, guild, this.id) &
        Permission.ManageGuild
      )
    )
      throw new Error(
        `discordjs-test-kit: ${this.name} can't rename ${guild.name} without Manage Server`,
      );
    this.markAction();
    this.mock.renameGuild(guild, name, this.id);
  }

  createEvent(
    name: string,
    where: VoiceChannel | StageChannel | string,
    start: Date,
  ): ScheduledEvent {
    this.markAction();
    const event = createScheduledEvent(this.mock, this.guild(), this.user(), {
      name,
      start,
      place:
        typeof where === "string"
          ? { location: where }
          : { channel: this.mock.state.requireChannel(where.id) },
    });
    return handle(event.id, name);
  }

  editEvent(
    event: ScheduledEvent,
    changes: {
      name?: string | undefined;
      description?: string | undefined;
      start?: Date | undefined;
    },
  ): void {
    this.markAction();
    editScheduledEvent(
      this.mock,
      this.guild(),
      this.user(),
      this.eventOf(event),
      changes,
    );
  }

  deleteEvent(event: ScheduledEvent): void {
    this.markAction();
    deleteScheduledEvent(
      this.mock,
      this.guild(),
      this.user(),
      this.eventOf(event),
    );
  }

  markInterested(event: ScheduledEvent): void {
    this.markAction();
    setInterest(
      this.mock,
      this.guild(),
      this.user(),
      this.eventOf(event),
      true,
    );
  }

  unmarkInterested(event: ScheduledEvent): void {
    this.markAction();
    setInterest(
      this.mock,
      this.guild(),
      this.user(),
      this.eventOf(event),
      false,
    );
  }

  addEmoji(name: string): Emoji {
    this.markAction();
    const id = uploadExpression(
      this.mock,
      this.guild(),
      this.user(),
      "emoji",
      name,
    );
    return handle(id, name);
  }

  addSticker(name: string): Sticker {
    this.markAction();
    const id = uploadExpression(
      this.mock,
      this.guild(),
      this.user(),
      "sticker",
      name,
    );
    return handle(id, name);
  }

  renameExpression(expression: Emoji | Sticker, name: string): void {
    this.markAction();
    const guild = this.guild();
    renameExpression(
      this.mock,
      guild,
      this.user(),
      this.kindOf(expression),
      expression.id,
      name,
    );
  }

  deleteExpression(expression: Emoji | Sticker): void {
    this.markAction();
    const guild = this.guild();
    deleteExpression(
      this.mock,
      guild,
      this.user(),
      this.kindOf(expression),
      expression.id,
    );
  }

  private kindOf(expression: Emoji | Sticker) {
    const guild = this.guild();
    if (guild.emojis.has(expression.id)) return "emoji";
    if (guild.stickers.has(expression.id)) return "sticker";
    throw new Error(`discordjs-test-kit: ${expression.name} was deleted`);
  }

  private eventOf(event: ScheduledEvent) {
    const found = this.mock.state.scheduledEvents.get(event.id);
    if (!found)
      throw new Error(`discordjs-test-kit: event ${event.name} was deleted`);
    return found;
  }

  private actor() {
    this.markAction();
    return this.mock.as(this.user());
  }
  private user() {
    return this.mock.state.requireUser(this.id);
  }
  private userOf(member: Member) {
    return this.mock.state.requireUser(member.id);
  }
  /** The server they act in, which takes having accepted its rules. */
  private guild() {
    const guild = this.mock.state.requireGuild(this.guildId);
    requireAcceptedRules(guild, this.user());
    return guild;
  }
}

/** An emoji as the bot names it in a request. */
const emojiText = (emoji: string | Emoji | ShownEmoji) => {
  if (typeof emoji === "string") return emoji;
  return emoji.id ? `${emoji.name}:${emoji.id}` : emoji.name!;
};

/** Handles become the ids Discord sends for user, role and channel options; files stay files. */
function optionIds(options: Record<string, OptionValue>) {
  return Object.fromEntries(
    Object.entries(options).map(([name, value]) => [
      name,
      typeof value === "object" && "id" in value ? value.id : value,
    ]),
  );
}

/** Handles exist only in types; at run time they're the entity's id and name. */
/** What `sku` is, and who buys it from which server. */
function purchase(
  { state }: DiscordMock,
  buyer: Member | MemberActor,
  sku: Sku,
) {
  const found = state.skus.get(sku.id);
  if (!found)
    throw new Error(
      `discordjs-test-kit: "${sku.name}" isn't for sale in this test. Make it with discord.sku`,
    );
  const { id, guildId } = buyer as MemberActor;
  return [
    found,
    { user: state.requireUser(id), guild: state.requireGuild(guildId) },
  ] as const;
}

function handle<T>(id: string, name: string): T {
  return { id, name } as T;
}

/** By the name Discord gave it: "My Room" is "my-room" as a text channel. */
const channelHandle = <T>({
  id,
  name,
}: {
  id: string;
  name?: string | null;
}): T => handle(id, name ?? "");

/** Settings for `createDiscord`. */
export interface DiscordOptions {
  /**
   * How long, in milliseconds, the bot must stay quiet (no request to Discord open, nothing new sent
   * to it) before a member runs a command, clicks a button or picks from a select. It counts from
   * the bot's last activity, so a bot already quiet that long isn't kept waiting. Default: 100.
   *
   * A member reads a message before using it, so the bot has time to finish what it does after
   * replying, such as fetching its reply and starting a component collector on it. The kit can't see
   * work the bot does away from Discord, such as a database query or a timer: that work has to fit in
   * this window. Too low, and a click can land before the bot listens for it; the test then fails with
   * "The application did not respond", although the bot works on Discord.
   *
   * Lower it to speed up tests that click or pick many times, when the bot does nothing between
   * sending a message and listening for its buttons. 0 still waits for every open request and for
   * whatever reached the bot to be read.
   */
  quietTimeMs?: number | undefined;
  /**
   * The privileged intents your app has turned on in the Developer Portal. Default: all three.
   *
   * Leave one out to test the bot as it runs without it. Without Message Content, messages the bot
   * reads arrive with empty content, embeds, attachments and components, over the gateway and when
   * it fetches them, except in DMs, its own messages and messages that mention it. A bot that
   * connects asking for an intent left out here is refused, as Discord refuses it.
   * @example await createDiscord({ privilegedIntents: [GatewayIntentBits.GuildMembers] });
   */
  privilegedIntents?:
    | (
        | GatewayIntentBits.GuildMembers
        | GatewayIntentBits.GuildPresences
        | GatewayIntentBits.MessageContent
      )[]
    | undefined;
  /**
   * How many shards Discord recommends, which is how many a bot with `shards: "auto"` runs. Default: 1.
   * A bot that sets `shardCount` or lists its `shards` runs those instead.
   *
   * The shards run in the test's process and connect at once, where Discord has a small bot wait 5
   * seconds between them.
   * @example
   * ```ts
   * const discord = await createDiscord({ shards: 2 });
   * const second = discord.guild("Second", { shard: 1 });
   * await discord.start(new Client({ shards: "auto", intents, ...discord.clientOptions }));
   * ```
   */
  shards?: number | undefined;
  /**
   * Whether a crash in the bot fails the test. Default: true.
   *
   * A crash is an error the bot didn't catch, or one it logged with `console` that only a bug raises: a
   * `TypeError`, `ReferenceError` or `RangeError`, or discord.js saying it was misused, such as "The
   * reply to this interaction has already been sent or deferred". A refusal from Discord, an outside
   * service that's down or a plain `Error` can be logged without failing the test.
   *
   * To expect one crash, use `discord.waitForBotError` and leave this on.
   * @example await createDiscord({ failOnBotErrors: false });
   */
  failOnBotErrors?: boolean | undefined;
}

const PRIVILEGED = [
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildPresences,
  GatewayIntentBits.MessageContent,
];

/**
 * A fake Discord for the current test, on its own port, shut down when the test finishes.
 * @example const discord = await createDiscord();
 * @example const discord = await createDiscord({ quietTimeMs: 20 });
 */
export async function createDiscord(
  options: DiscordOptions = {},
): Promise<Discord> {
  const {
    quietTimeMs = 100,
    privilegedIntents = PRIVILEGED,
    shards = 1,
    failOnBotErrors = true,
  } = options;
  const notPrivileged = privilegedIntents.find((i) => !PRIVILEGED.includes(i));
  if (notPrivileged !== undefined)
    throw new Error(
      `discordjs-test-kit: privilegedIntents takes Guild Members, Guild Presences and Message Content only, not ${String(notPrivileged)}`,
    );
  if (
    typeof quietTimeMs !== "number" ||
    !Number.isFinite(quietTimeMs) ||
    quietTimeMs < 0
  )
    throw new Error(
      `discordjs-test-kit: quietTimeMs must be a number of milliseconds, 0 or more, not ${String(quietTimeMs)}`,
    );
  if (!Number.isInteger(shards) || shards < 1)
    throw new Error(
      `discordjs-test-kit: shards must be a whole number, 1 or more, not ${String(shards)}`,
    );
  const check = runningCheck();
  let discord: Discord | undefined;
  // Before the first await: after it, vitest may take another concurrent test for the current one.
  onTestFinished(
    async ({ task }) => {
      if (check) await discord?.["record"](check.folder, task);
      await discord?.["close"]();
    },
    // Waiting out an interaction nobody answers takes 3 seconds, and a deferred one a little more.
    check && 60_000,
  );
  // Vitest runs these after the ones above, and counts what `close` throws, so a test that only fails
  // there prints its log too (runTest in 4.1.2 and 5.1.0).
  onTestFailed(({ task }) => {
    if (discord && !task.fails) printError(discord["mock"].journal.print());
  });
  const mock = await createDiscordMock({
    shards,
    privilegedIntents: privilegedIntents.reduce((all, i) => all | i, 0),
    withheld: check?.withheld,
  });
  if (check?.failing !== undefined)
    mock.rest.failures = new Failures(check.failing || undefined);
  discord = new Discord(mock, quietTimeMs, failOnBotErrors);
  return discord;
}
