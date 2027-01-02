# Changelog

## Unreleased

36 more open-source bots were run on the kit, which makes 200.

### New

- `alice.runCommand("DM", "my-data")`: a member runs a command in their direct messages with the bot. `typeInOption` and the two context-menu methods take `"DM"` too. No test could do it before.
- The bot can search members as Discord's Members page does (`POST /guilds/:id/members-search`): by name, id, roles, join date, or the invite they came through.
- An invite the bot makes can give roles to whoever joins with it (`role_ids`).
- The bot can pause a Community server's invites with `guild.disableInvites()`, and turn Community on.
- On a server with `boostLevel: 2` or `3`, a role takes an icon or an emoji, and the server takes a banner. `guild.features` lists what the level gives.
- In a Community server, the bot can create a media channel, and turn a text channel into an announcement channel and back.
- The bot can mark a channel as a spoiler.
- `npx discordjs-test-kit check-failures` runs your tests once for each kind of request your bot sends, with Discord failing that one, and lists the tests where the bot then crashes or leaves a member without an answer.

### May fail tests that passed

- A command whose `contexts` leave servers out can't be run in a server, as on Discord.
- A forum can require a tag only when it has one every member can use. Otherwise it's refused with 40066, as on Discord.

## 0.14.0

74 more open-source bots were run on the kit. Channel names, numbers sent as text, and objects sent where a text goes now get the answer a real Discord server gave to the same requests. A member can speak in voice, a link can show its preview, a server can be boosted, and the kit takes the components Discord released on December 17.

### New

- `await alice.speak()`: a member speaks in the voice channel they're in, so a bot that records or transcribes voice can be tested. The error says when the bot joined deafened, which `joinVoiceChannel` does unless it's given `selfDeaf: false`.
- The bot can schedule an event that repeats (`recurrenceRule`). When it ends, it's scheduled again for its next date, as on Discord, so a bot that waits for `Completed` never sees it.
- The bot can let a member past the verification level (`member.setFlags(GuildMemberFlags.BypassesVerification)`), set its own banner, and edit its app's tags and install settings.
- The components Discord released on December 17: overflow menus, collapsibles, color pickers in forms and thumbnail sizes. `alice.click(panel, "Archive")` presses an overflow menu's item by its label, and a form's color picker takes `"#5865F2"`. The kit refused a message that had them.
- `alice.select(settings, { row: 2, pick: mutedRole })` picks in one of several menus that offer the same, such as two role menus in a settings panel. No test could do it before.
- A member can post stickers: `alice.post(channel, { stickers: [mod.addSticker("wave")] })`.
- `discord.linkPreview("https://example.com/post/1", { title: "My cat" })`: the preview Discord shows under a message with that link, a moment after it's sent. Link-fixing bots wait for it, and a bot that logs edits hears it as a `messageUpdate` that changes no text.
- `discord.guild(name, { boostLevel: 2 })` makes a boosted server, whose voice channels can have the bitrate Discord allows at that level. A bot that asked for 256 kbps was always refused.
- The bot can make new members accept the server's rules first (`PATCH /guilds/:id/member-verification`). Members who join after that are `pending` until `alice.acceptRules()`.
- The bot can set an AutoMod rule on members' names (`MemberProfile`) in a Community server. It's kept and listed; a member who takes a name it matches fails the test, because what Discord does to them isn't supported yet.
- Another bot, made with `bot: true`, can post buttons and containers (`components`), and edit its embeds and components: `statusBot.editMessage(alert, { embeds })`.

### May fail tests that passed

- A text channel, an announcement channel and a forum get the name Discord gives them: `"Alice's Room!"` becomes `alices-room`. A bot that later looks for the channel by the name it asked for never finds it on Discord, and now doesn't in a test either.
- An embed whose color is `"#ff0000"` or `"0xff"` is refused, as on Discord. `EmbedBuilder` turns `"#ff0000"` into a number; a plain object doesn't.
- A command with a `channel_types` Discord doesn't have, or a single one outside a list, is refused.
- Message flags that aren't a number are refused.
- An object or a list where a text goes, such as an embed's `description: { … }`, is refused, as on Discord. The kit showed "[object Object]".
- A deleted role is gone from every channel's permissions, and the bot hears `channelUpdate` for each before `roleDelete`. A bot that logs channel edits now logs these, as on Discord.
- The bot hears `guildUpdate` when the system channel, or another channel the server's settings name, is deleted.
- The bot hears nothing of a scheduled event in a voice channel it can't see.
- A reply shows the message it answers as it is now, and `null` once that's deleted. It kept the old copy, and editing the reply put that copy back in the bot's cache.
- `bulkDelete()` resolves before the bot gets `messageDeleteBulk`, as on the test server, 43 times out of 43. The kit sent the event first. A test that reads what the bot does on that event right after the bulk delete has to wait for it, for instance with `discord.waitForMessage`.
- When a role is deleted, the bot first gets `guildMemberUpdate` for each member who had it (with the GuildMembers intent), so `role.members` is empty in `roleDelete`. The kit sent `roleDelete` only.

### Fixes

- `deferReply({ withResponse: true })` gives the bot the "thinking…" message, as Discord does. A bot that read `response.resource.message` after deferring, to measure its ping for one, crashed or stayed silent in a test and works on Discord.
- A number or a boolean the bot sends as text, such as a slowmode of `"5"` from `process.env`, a button's `disabled: "false"` or a command's `required: "true"`, is read as Discord reads it.
- A link such as `ftp://example.com` gets the one error Discord gives it; the kit gave two.
- The bot can set how long a text channel's new threads stay open, and their slowmode.
- A test that clicks on the bot's own discord.js `Message` is told to use `discord.waitForMessage`; it said the message was deleted.
- When the bot defers and goes quiet, the message says it may be waiting on a timer or another service.
- The kit needs `ws` 8.23.4 or later, which fixes security holes that let a peer crash or stall the server.
- Listing a server's invites no longer fails the test after a channel with an invite was deleted. The channel's invites go with it.
- A channel has the time of its last pin (`lastPinTimestamp`) when the bot fetches it.
- A message whose thread was deleted has no thread any more, so `message.hasThread` is `false`. Fetching it put the deleted thread back in the bot's cache.
- A stage that was live when its channel was deleted is no longer listed to a bot that restarts.
- A bot that joins a public thread gets the thread with its own membership, as it already did for a private one.
- Tested with discord.js 14.29.
- A bot that keeps its own `isReady` flag on its client (`client.isReady = false`) can start. The kit called discord.js's method of that name, which the flag hides; discord.js itself never calls it.

## 0.13.0

The audit log has what an anti-raid bot listens for: channels, roles, webhooks, invites, threads, pins and overwrites. A test can play the raider, or a customer who buys, cancels and gets a refund. 36 more open-source bots were run on the kit, and most of what they turned up was checked against a real Discord server.

### New

- `raider.createChannel(name)`, `raider.deleteChannel(channel)`, `raider.createRole(name, permissions)`, `raider.deleteRole(role)` and `raider.createWebhook(channel, name)`: a member does it from the Discord app, with the permissions they have, and the audit log names them.
- The audit log has entries for channels, overwrites, roles, webhooks, invites and threads created, edited and deleted, for pins, and for moving or disconnecting someone in voice, whoever does it.
- The bot can search a server's messages, set a Community server's welcome screen and onboarding, pause invites and DMs with `guild.setIncidentActions()`, list integrations, and schedule an event on a stage.
- `alice.setPresence({ status: "online", activities: [game, customStatus] })`: a member does several things at once, each with its `details` and `state`.
- `alice.createEvent(name, stage, start)` takes a stage.
- `discord.sku("Premium", "server subscription")` makes something the app sells. `alice.buy(premium)`, `alice.cancelSubscription(premium)`, `discord.refund(alice, premium)` and `discord.endSubscription(alice, premium)` send the bot the events Discord documents, and `skipTime` renews or ends the subscription.
- The bot can list Discord's own sticker packs, limit an invite to a list of people, and post to a webhook in Slack's format.
- The bot hears `guildIntegrationsUpdate` when another bot joins or leaves.
- `npx discordjs-test-kit instructions` prints the guide to writing a bot's tests for the installed version, for you or your coding agent.

### May fail tests that passed

- The bot's message to someone who shares no server with it is refused with 50278, as on Discord. A bot that kicks or bans someone and then messages them never reaches them: it has to send the message first.
- `client.login()` resolves before `clientReady`, as on Discord. A bot that adds its `clientReady` listener after `await client.login()` now hears it, and one that reads its servers right after `login()` finds them not loaded yet: `client.user` is set, `client.isReady()` is false.
- AutoMod regexes are read as the Rust ones Discord takes. `\p{L}` matched the letters "p{L}", and `\bпривет\b` matched nothing. A pattern Discord refuses, such as `\Z` or `[\w-_]`, is refused.
- A member can't click, react to or edit a message that was deleted.
- A message the bot deletes on its own is no longer in the audit log, as on Discord. A bulk delete still is.
- Repeats merge, as on Discord. When a moderator deletes three messages from the same person in a channel within five minutes, that's one entry with a `count` of 3, and the bot hears `guildAuditLogEntryCreate` once.
- Fetching a server's full member list a second time within 30 seconds is refused with a `GatewayRateLimitError`, as on Discord. A bot that calls `guild.members.fetch()` in each command fails on the second one: it can read `guild.members.cache` after the first.
- A premium button whose SKU isn't one of the test's is refused, once the test makes one with `discord.sku`.
- `fetchAuditLogs()` without a `type` finds more entries than before.

### Fixes

- A button's `style` sent as text, such as `"5"`, was refused.
- Commands registered from a saved file that has an `id` field kept that id, so with an empty one each command replaced the one before. A new command always gets an id of its own. In a full list, an `id` has to be a registered command's, and renames it.
- `autocomplete` on a user, channel, role or yes/no option is left out, as on Discord.
- Asking for something with an empty id, such as `client.fetchWebhook("")` when a server has no webhook set, is refused with 404, as on Discord. It failed the test as a request the kit doesn't know.
- An emoji with an empty `id` in a button or a menu is refused for its id.
- When a command's option gets a value that isn't one of its choices, the error lists the values to use, not only the names members see.
- Clicking on a message that isn't there says so, where it was a TypeError.
- A bot that asks for every member without the `GuildMembers` intent gets no answer, as on Discord, and the failed test says that's why. `failOnBotErrors: false` lets such a bot be tested; it couldn't be before.
- When a test fills a form and the bot didn't open one, the error says what the bot answered instead, such as "Slow down".

## 0.12.0

Tests can click a button by row and column. A bot that waits out a rate limit is no longer taken for one that has finished. About 950 requests were sent to a real Discord server to compare its answers with the kit's: values at and past each limit, ids nothing has, and requests with two problems at once. The kit now answers as Discord did.

### May fail tests that passed

Discord refuses these, so the kit does too:

- Scheduled events: one that starts in the past or more than five years ahead, that ends before it starts, a location over 100 characters or a description over 1,000, and any edit of an event that's completed or canceled (180000).
- An invite to a category or a thread (10003).
- A direct message channel with the bot itself (50007), or with nobody (50033, it was 10013).
- An overwrite for a role or a member that doesn't exist (10009).
- Moving two channels to another category in one request (40009), a category into a category, and giving a category or a voice channel a topic by editing it.
- Editing a notice such as "renamed the thread" or "pinned a message", or a poll's result, and deleting "renamed the thread" (50021).
- A slowmode over 21,600 seconds on a new thread or post.
- A webhook in a category, or named "everyone".
- A sound that isn't one, such as `Buffer.from("fake")` (50110).
- A role with two or three colors (670006), unless the test makes the server with `discord.guild("SIN", { gradientRoles: true })`.
- Giving someone @everyone.
- A `limit` outside its range in a list, such as `messages.fetch({ limit: 101 })`, a search for members without a text, and a voter list for an answer the poll can't have.
- The same id twice in `allowedMentions`, or an id that isn't one.
- AutoMod: an empty keyword, an alert to a channel that can't take it, and an exempt role or channel that doesn't exist.
- The server's widget while it's off (50004).

And these get another refusal than before:

- A bad field is reported (50035) before a missing permission (50013), so a message that's too long is told as such even where the bot can't send.
- An id nobody has is Unknown User (10013). It was Unknown Member (10007), which is still what someone outside the server gets.
- Starting a thread without the permission to: 50001, it was 50013.
- A webhook with a wrong token: 50027, it was 10015.
- Publishing a message outside an announcement channel: 50001, it was 50024.
- Pinning a message that doesn't exist is still 10008, with the status 400.
- Muting or moving someone who isn't in voice: 40032, even when the bot lacks the permission.
- Unbanning someone nobody knows: 10013, it was 10026.
- The problems in a refused request are each named, as in `name[BASE_TYPE_BAD_LENGTH]: Must be between 2 and 32 in length.` Many said only "Invalid Form Body".

These no longer do anything:

- An empty name for a scheduled event, which keeps the name it has, and a cover that isn't a picture, which leaves the event without one.
- A tag the forum doesn't have, a reply in a post's first message, and a new `poll` in an edit, which are left out.
- A GIF of a single frame makes an emoji that isn't `animated`.
- Deleting a voice channel deletes its scheduled events, without telling the bot.

### Added

- `alice.click(board, { row: 2, column: 3 })` presses a button by where it is, counted from 1, for a game's board or any message whose buttons look the same. A select menu takes a row, and so does the button beside a Components V2 section. If there's no button there, the error lists the rows.
- `discord.guild(name, { gradientRoles: true })` makes a server whose roles can have two colors, or Discord's holographic three, as on a boosted server.
- The skill and the testing guide say how to check that a test can fail, with breaks that got past every test on real bots.
- Scheduled events: a GIF as cover, removing the cover, and moving an event between a voice channel and a place.
- Thread members with their server member, `thread.members.fetch({ withMember: true })`.

### Fixed

- A command registered to one server says so: `interaction.commandGuildId` is that server's id. It was always null.
- A bot that defers and then waits out a rate limit of 2 seconds or more no longer fails with "went quiet for 2s". The kit waits for the limit to end first.
- Discord takes these, and the kit refused them: joining, leaving or adding someone to an archived thread, an AutoMod message of up to 300 characters, a channel's topic of up to 4,096 characters when it's created, replying to a poll's result, an invite to a channel the bot can't view, and deleting an overwrite that isn't there.
- Searching the server's members through the gateway ignores case.
- After an invite with `unique`, the next one with the same settings gives that invite again, not the oldest.
- Several bad requests, such as an unreadable permission or date, crashed the kit instead of being refused.
- Every other wait now sits out a rate limit too, up to 10 seconds: `waitForIdle`, `click`, `select`, `waitForMessage` and the other `waitFor` methods. They took a bot that was waiting to retry for one that had finished, so a click could return the message before the bot's edit. A limit you leave in place for good is waited out once.
- The 10 seconds a bot gets to answer after deferring no longer include the time Discord made it wait for rate limits.
- `channel.messages.fetch({ around: id })` returns the messages on each side of that one. It returned the channel's latest messages.

## 0.11.0

A crash in the bot now fails the test, and a failed test prints what happened. Tests can skip the bot's timers and dates, run it on several shards, and check what breaks without each permission.

### May fail tests that passed

- A crash in the bot, even one it logged: an error nobody caught, or a `TypeError`, a `ReferenceError`, a `RangeError` or discord.js's "already been sent or deferred" that it passed to `console`. A refusal from Discord, a service that's down or a plain `Error` can still be logged. To expect a crash, `await discord.waitForBotError(/already been sent/)`; to turn this off, `createDiscord({ failOnBotErrors: false })`.
- `skipTime` moves the bot's own timers and `Date`, not only its collectors. A test that skips time now also gets what the bot's loops, reminders and scheduled jobs do in that time.
- After a skip of more than 15 minutes, the bot can't edit or follow up its reply to an earlier command or click: Invalid Webhook Token (50027), as on Discord. A menu that says "Timed out" after 15 minutes or more fails on Discord too.
- `start` refuses a bot under discord.js's `ShardingManager`, or whose test sets `SHARDING_MANAGER` itself. Start the bot's own client instead, where `client.shard` is `null`. For a bot that only starts when `client.shard` exists, delete `process.env.SHARDING_MANAGER` between making the client and `discord.start`.
- A skip that would fire more than 100,000 timers throws, such as a week of a loop that runs every second. Skip less at a time.

Discord refuses these, so the kit does too:

- A nickname over 32 characters.
- Deleting a thread the bot started while a message is in it, the notice of a new name included, without Manage Threads (50013). A forum post's first message doesn't count. Manage Channels isn't enough, for anyone's thread.
- Pinning in the chat of a voice or stage channel (50019).
- Pinning or publishing a message without Read Message History (50001).

And these get another refusal than before:

- Without Read Message History, fetching a message is Missing Access (50001), not 50013. So is publishing or posting in a forum without Send Messages.
- A message sent to a category or a forum is refused with 50008. It used to crash the kit.
- A nickname that's too long or a timeout over 28 days is refused as such (50035) even when the bot lacks the permission.

### Added

- `await discord.skipTime(ms)` moves the bot's whole clock, so a test can check cooldowns, reminders, loops and scheduled jobs without waiting. `Date` moves, and the bot's `setTimeout` and `setInterval` calls that come due fire in order, node-cron's and other schedulers' too. The bot changes nothing.
- A failed test prints what happened in it: what members did, the events the bot was sent, its requests with Discord's answers, and its crashes, with names instead of ids.
- `npx discordjs-test-kit check-permissions` runs your tests once without each permission they give the bot, and reports where it then crashes or leaves a member without an answer.
- Bots that run several shards in one process, with `shards: "auto"`, `shardCount` or a list of `shards`. Each server and its events go to the shard Discord would pick, and direct messages go to shard 0. `createDiscord({ shards: 2 })` sets how many Discord recommends, and `discord.guild("Second", { shard: 1 })` picks a server's shard. `ShardingManager` starts other processes, so `start` refuses a bot under it and says why.
- The bot can create an announcement channel, in a Community server.

### Fixed

- On a busy machine, the kit could decide the bot had gone quiet while a request was still on its way. A click then landed too early, or `skipTime` returned before the bot's edit. The kit now knows about a request as soon as the bot makes it.
- A bot can react without Read Message History.
- Renaming a thread to an empty name is accepted and keeps the name it has. The kit refused it.
- `fetchPinned()` without Read Message History returns nothing. The kit refused it.
- A thread's `messageCount` goes down when a message in it is deleted.

## 0.10.0

What a bot sends is checked as Discord checks it. The kit's answers to more than 250 messages and commands were compared with a real Discord server's. Twenty-four more open-source bots were run on it to find what was missing.

### May fail tests that passed

Discord refuses these, so the kit does too:

- Components: a select menu with no options, two components with the same `custom_id`, a button without a `custom_id` or a label, a label or placeholder that's too long, a row that's empty or too full.
- Embeds and polls: a field without a name or a value, a text over its limit, an embed with nothing in it, a poll without a question.
- Links that aren't links, such as `undefined`, `example.com/x.png` or `https://example`, in an embed, a button or a picture.
- Commands: a bad name, a description that's missing or too long, a required option after an optional one, two of the same name, more than 100 slash commands, or 15 user or message commands.
- An id that isn't one, such as `channel.messages.fetch("undefined")`, is refused with 50035. It used to be a 404.
- A new emoji whose image isn't one, such as `Buffer.from("fake")`, or whose name isn't letters, digits and underscores.
- A role's name over 100 characters.
- Emojis in a form Discord doesn't take, in a reaction or a button: `👍` followed by a variation selector (`"👍\uFE0F"`), a joined one without its own (`"🧔\u200D♂"`), `"©\uFE0F"`, a skin tone on something that has none, or two letters that aren't a flag.
- AutoMod rules with no action, a regex Discord can't run, or a second rule of a kind that allows one.

These are about the test itself:

- The role that holds a bot's `permissions` is now its own, as on Discord: `managed` is true, and nobody can give it to a member or take it.

### Added

- The bot can edit the server: verification level, AFK and system channels, language, description, icon and more. It gets `guildUpdate` and the audit log entry.
- AutoMod's spam and word list rules can be created and listed. They never block anything in a test.
- `guild.members.fetch({ withPresences: true })`.
- `guild.roles.botRoleFor(client.user)`, `guild.premiumSubscriptionCount`, `guild.maximumMembers`, and what `client.application.fetch()` says about the app: how many servers it's in and which intents it has.
- Emojis up to 2 MB, a server's or the app's.
- The bot's own profile in a server: `guild.members.editMe({ avatar, banner, bio })`.
- A bot that's moved or disconnected in voice hears it as on Discord. Its connection closes, and a move gives it a new voice server. If it was alone when it was disconnected, `@discordjs/voice` joins again.
- A bot can ask for its voice channels' status and start time over the gateway (opcode 43).

### Fixed

- The letters 🇦 to 🇿 work as reactions and on buttons. The kit refused them, so a bot that asks "🇾 or 🇳?" broke.
- `member.react(message, message.reactions[0].emoji)` works with an ordinary emoji. It only did with a server's own.
- The answer to a message command points at that message, and has the type Discord gives it (`ContextMenuCommand`).
- A voice channel arrives with its status when the bot starts and when the channel changes. It was only in `voiceChannelStatusUpdate`.
- An emoji counts for one character in a text's length, as on Discord. The kit counted two and refused messages Discord takes.
- `fetchWelcomeScreen()` with Manage Server is a 404 for a server without one. It used to fail the test.
- A slash command's number choices sent as text (`"7"`) become numbers.
- A bot that deletes its deferred reply and then answers with a private follow-up has answered. The kit used to say the user saw nothing.
- A button press the bot defers in private and then takes back resolves with the message that was pressed. It used to throw.
- A cleared voice status is `""`, a number becomes text, and a text channel is refused with 50024.
- A number where Discord takes text, such as an embed field's value, becomes text.
- Attachments have `https:` urls, so a bot that downloads them with `node:https` works (Node 22.15 or later). Only the test's own process trusts them, not a child process.
- `message.interaction` says which command a reply answers, and who ran it. It was always missing, so a bot that checks who opened a menu turned everyone away. A reply to a button points at the button's message.
- Deleting a voice channel takes everyone out of it. They used to stay in a channel that was gone.
- Joining the voice channel it's already in no longer restarts the bot's connection.
- A bot joining a channel it can't connect to gets no answer, as on Discord, and `waitForSound` says why.
- A button that deletes its own message without answering the press ends the click. It used to fail with "The application did not respond", though the message was gone.
- Moving a member to a channel that isn't a voice channel is a 400, and muting or moving someone no longer sends `guildMemberUpdate`.
- Kicking or banning the last member in a voice channel ends its session and clears its status.
- `startThread` with a name that isn't text fails, instead of making a thread named after an object.

## 0.9.0

Permissions work as they do on Discord: in hidden channels, voice channels and threads, for members as for the bot. Twelve open-source bots were run on the kit to find where it was too kind. Most of what changed was checked against a real Discord server.

### May fail tests that passed

These bots work in the kit but not on Discord, so their tests now fail:

- Sending an embed takes Embed Links. Without it, a message with text loses its embeds, and one with nothing else is refused (50013). If your bot's invite grants it, add `Permission.EmbedLinks` to the `permissions` of `discord.start`.
- Writing in a thread takes Send Messages in Threads (50001), not Send Messages. Add `Permission.SendMessagesInThreads` too.
- A bot without Connect in a voice or stage channel is refused everything about it with Missing Access (50001): editing it, deleting it, even giving itself Connect back. That's what happens to a bot that denies Connect to @everyone and forgets itself.
- A bot that can't see a channel gets it named `___hidden___`, and no messages or events from it. The bot loses the channel when an admin, or the bot itself, denies View Channel to @everyone.
- A private thread is closed to a bot that isn't in it and lacks Manage Threads.
- In an archived thread, editing, deleting, reacting and removing reactions are refused (50083). In a locked one, so is writing without Manage Threads (50001). A bot that locks its own thread without Manage Threads can't unlock it.
- In a forum, a second pinned post is refused (30047). So is a thread that archives after anything but 60, 1,440, 4,320 or 10,080 minutes (50035).
- A thread's slowmode takes Manage Threads. Changing a thread someone else started without it is refused with Missing Access (50001), not 50013, and so is giving your own post a tag only moderators give.
- Reacting with something that isn't an emoji is refused with Unknown Emoji (10014).
- A timed-out member, or bot, keeps only View Channel and Read Message History.
- Components V2, such as a Text Display or a Container, are refused without `MessageFlags.IsComponentsV2` (50035).
- A bot can create a stage channel only in a Community server (50024): `discord.guild("SIN", { community: true })`.
- A voice channel's user limit goes to 99 and its bitrate from 8,000 to 96,000, and a channel's position starts at 0. Anything else is refused (50035).

These are about the test itself:

- A member's action throws when they lack the permission for it where they act: posting, reacting, using a command, pressing a button, creating an invite. They can also react, attach files, start threads and create invites without being given the permission, as on a new server.
- A member can't join a full voice channel, unless they have Move Members.
- `start` refuses discord.js older than 14.22, which used to hang.
- A bug in the kit itself fails the test. The bot used to get a 500, which many bots ignore.

What a bot or a test reads can differ from before:

- A channel made in a category starts with the category's permissions, and follows them until its own change.
- Starting a thread, renaming it, adding a member to it and pinning a message leave Discord's own messages in the channel or thread, and the bot hears `messageCreate` for them. `waitForMessage` skips them.
- Overwrites the bot sends back unchanged don't count, so a bot can edit a channel whose overwrites hold permissions it lacks. A change to one it lacks is still refused.

### Added

- `alice.startThread(channel, "Login help")`, from a channel or a message, public or private.
- `discord.waitForVoiceChannel(server, name)`: a handle for the room a bot makes.
- `discord.waitForForum(server, name)`, and a forum's tags and defaults, set and edited by the bot.
- The chat of voice and stage channels: members post, run commands and click there, and the bot writes there.
- `discord.member(server, "Erin", { accountAgeDays: 400 })`, for a bot that turns new accounts away.
- `discord.deny` and `discord.allow` take voice and stage channels.
- A member reacts with the server's own emoji, and deletes someone else's message with Manage Messages.
- Webhooks write in threads (`threadId`) and start forum posts (`threadName`, `appliedTags`), and have their own picture.
- A channel's position, and a voice channel's user limit, bitrate, region and video quality, set and edited by the bot.
- A thread's slowmode, `invitable`, and pinning a forum post.

### Fixed

- Actions a test starts together, such as two clicks at once, land together. The second used to wait until the bot was done with the first.
- An AutoMod rule that doesn't exist is a 404. It used to fail the test.
- Deleting a channel deletes its webhooks.
- A webhook's token has the length Discord gives it, which discord.js checks in a webhook's url.

## 0.8.0

The kit keeps what a bot puts on a message. It used to drop files, stickers, pings, nonces, text to speech and forwards, and answer as if they had been sent. Most of what it answers now was checked against a real Discord server.

### May fail tests that passed

These bots work in the kit but not on Discord, so their tests now fail:

- Sending a file takes Attach Files (50013), in an edit too. If your bot's invite grants it, add `Permission.AttachFiles` to the `permissions` of `discord.start`.
- A message with nothing in it, or only spaces, is refused (50006) by every call that sends or edits one.
- An embed with nothing to show is refused (50035): an empty one, or one with only a color, a timestamp or a link. So is one whose `url` or image isn't a url.
- A sticker that is neither the server's nor one of Discord's own is refused (50081), and so is a sticker in an edit (50080).
- A file over 20 MiB is refused (40005). More than 10 files, a description over 1,024 characters and `attachments` naming a file that isn't there are 50035.
- `allowedMentions` is refused (50035) when it lists users or roles and has their type in `parse` too, has an unknown type, or lists over 100 ids.
- Components V2 are refused (50035) with no components, an `attachment://` naming no file, or a File showing any other url.
- A webhook message is refused (50035) when its `username` contains "discord" or "clyde" or is over 80 characters, or its `avatarURL` isn't a web address.
- A nonce over 25 characters is refused (50035).
- Replying without Read Message History is refused with 160002, not 50013.
- Moving a role above the bot's is refused with status 400, not 403. The code is still 50013.

A test also fails now when the bot sends a field the kit doesn't model, such as a `sharedClientTheme` or the bot's own server banner. The failure names it: `unhandled requests: a message's shared_client_theme`. [What's missing](site/src/content/docs/reference/missing.md) lists these fields.

What a bot or a test reads can differ from before:

- Messages say whom they ping: `mentions`, `mention_everyone` and `mention_roles` were empty on the bot's messages, unless it was a reply. `allowedMentions` counts, and pinging @everyone, or a role that isn't mentionable, takes Mention Everyone. In a member's post, `mentions` no longer has a user named in code or one outside the server.
- `discord.messages(channel)` is what everyone in the channel sees. A reply only one member can see is no longer in it: `waitForMessage` finds it, and `runCommand` or `click` resolves with it when it's the bot's reply.
- Text loses the spaces around it.
- An attachment has the name and type Discord gives it: spaces in the name become `_`, and a text file is `text/plain; charset=utf-8`. The type goes by the name's ending. Without one, or with one Discord gives no type, such as `.jsonl`, `contentType` is null.
- A role the bot creates takes position 1 and the others keep theirs, where they used to move up by one. Of two roles on one position, the older ranks higher.
- The bot's own role edits and moves are in the audit log.
- Suppressing a message's embeds, or publishing it, leaves its `editedTimestamp` alone. `message.edit({})` fires no `messageUpdate`.
- `embeds: null` or `components: null` in an edit leaves them as they are.
- A forum post's `messageCount` leaves out its first message.
- `interaction.attachmentSizeLimit` is 20 MiB, not 10.
- `client.user.setAvatar()` with a broken picture takes the avatar away. It used to set it.
- A person's `post` with a field people can't send, such as `embeds`, throws. It used to drop the field.
- A member who left the server can't create an invite.

### Added

- Files and `allowedMentions`, on every message a bot writes: in a channel, a thread, a DM or a forum post, through a webhook, or answering an interaction. Files keep their descriptions and spoilers, embeds and components can show them by `attachment://`, and a test can download them from their `url`.
- Stickers, in channels, threads, DMs and forum posts.
- `message.forward()`, and a nonce with `enforceNonce`: sent twice, the second answer is the first message.
- Text to speech, a webhook message's own `avatarURL`, and a poll sent through a webhook.
- Roles, changed by a moderator in the Discord app: `mod.giveRole(alice, vip)`, `mod.removeRole(alice, vip)`, `mod.editRole(vip, { name, permissions, mentionable })` and `owner.moveRole(vip, { above: "bot" })`.
- `discord.waitForRole(server, name)`: a handle for a role the bot creates.
- Servers that make new members accept their rules: `discord.member(server, "Alice", { acceptedRules: false })` joins with `pending` true, and `alice.acceptRules()` makes it false.
- Another bot's embeds: `discord.member(server, "Status", { bot: true }).post(channel, { embeds })`.
- The app's icon: `client.application.edit({ icon })`. It becomes the bot's avatar too, as on Discord.

### Fixed

- A forum post keeps the slowmode the bot gives it (`rateLimitPerUser`).
- A member mentioned in a private thread is added to it by an edit, another member's message or the bot's answer to a command or click, not only by a new message from the bot.
- `click` and `runCommand` end when the bot closes what they were about. A click whose message the bot deletes, alone or with its channel, resolves with the message as it last was. It used to reject with "unknown message".
- Answering an interaction whose message is gone is refused with Unknown Message (10008), and one whose channel is gone with Unknown Channel (10003). They used to be a 500, as was a `null` in a list of embeds, components or files.
- `skipTime` waits for what the bot does when a collector ends. It could return before the bot's edit, so a test failed now and then. It waits at least 100ms on each side now, whatever `quietTimeMs` is.
- `role.color` is the role's color. It stayed 0 for a role given `colors`, which the bot can also set as `color` over REST.

## 0.7.2

These changes make the kit answer the way Discord does, checked against a real Discord server.

### May fail tests that passed

The bot now receives events that Discord sends and the kit left out. A test that counts events, or a bot that logs them, may see more than before:

- Pinning or unpinning a message fires `messageUpdate`, besides `channelPinsUpdate`.
- Changing a server's widget settings fires `guildUpdate`.

### Fixed

- A bot can move a lower role onto the position of its own highest role. The role lands just below the bot's. It used to be refused with Missing Permissions (50013).
- Editing a channel with `lock_permissions`, as discord.js's `setParent` does, no longer needs Manage Roles.
- A fetched server includes its widget settings.
- An incoming webhook has its `url`, and a message sent through a webhook the bot created has the bot's `application_id`.
- A keyword AutoMod rule has all of its lists, empty when the bot didn't set them. Creating a rule that blocks messages answers with `custom_message: null` when the bot didn't set one.
- A template of a server without an icon leaves out `icon_hash`.

## 0.7.1

### Faster

- Each command, click and select waits up to 5ms less: the kit's waits end when they're due rather than on its next 5ms check. A test with three actions runs in 11ms instead of 21ms with `quietTimeMs: 0`, and in 318ms instead of 322ms with the default.

## 0.7.0

Coverage grew: the kit's tests now reach 197 of the 213 REST routes a bot can call (165 in 0.6.x) and 66 of the 79 gateway events (64). The types are stricter: a test needs no cast for what the kit hands back, and they compile under a bot's strictest tsconfig.

### May fail to compile

- Messages are typed by the server they were sent in, as channels and members already were. A member can no longer click, select, react to or run a message command on another server's message. A helper that types a channel as a bare `TextChannel` gets messages from "any server" back from `discord.messages(channel)` or `waitForMessage`, and a member can't use those: type the channel by its server, `TextChannel<"SIN">`.
- Installing with TypeScript older than 5.4 warns: the types need 5.4 (`NoInfer`), and on 5.3 with `skipLibCheck` the checks that keep one server's roles and channels out of another's silently stopped working.

### May fail tests that passed

These bots work in the kit but not on Discord, so their tests now fail, as checked against a real Discord server:

- Setting the bot's nickname through its own id, not `@me`, needs Manage Nicknames. Change Nickname alone is refused with 50013.
- A sticker upload answers 201. Sticker uploads and edits, application emoji uploads and edits, and guild emoji edits carry no `user`. A scheduled event edit, and its events, carry no `creator`.

### Added

- A bot can look up computed permissions for a member or a role, in a server or a channel. It can also list voice regions and Discord's default sounds, set a voice channel's status, read a server's onboarding, use the SKU, entitlement, subscription and linked-role metadata routes, change its nickname by its own id, and fetch its OAuth2 application.
- Community settings (welcome screen, vanity invite, integrations, member verification, raid actions) and the widget image answer what Discord answers a server without them. Adding a member with an OAuth2 token is refused with 50025.
- The bot receives the `VOICE_CHANNEL_START_TIME_UPDATE` and `VOICE_CHANNEL_STATUS_UPDATE` gateway events when a voice channel's first member joins and its last one leaves.
- `discord.start(client, { commands })` takes commands in every form `client.application.commands.set` does: a `SlashCommandBuilder`, discord.js's command data, or the JSON body.
- Every optional setting takes `undefined`, so a bot compiled with `exactOptionalPropertyTypes` can forward one.

### Fixed

- `discord.waitForThread`, `waitForThreadFrom` and `botVoiceChannel` return a handle typed by its server, so a member can post in the thread or join the channel without a cast.
- A click or select on a DM answers with a message typed as a DM.

## 0.6.1

### Fixed

- `discord.start(client)` refused a bot whose client picked up a `DISCORD_TOKEN` environment variable without logging in, saying it "logged in with a token that isn't discord.token". It logs that bot in again, as before 0.6.0.

## 0.6.0

Most of this release makes the kit answer the way Discord does, checked against a real Discord server.

### May fail tests that passed

These bots work in the kit but not on Discord, so their tests now fail:

- Setting a channel overwrite that allows or denies a permission the bot doesn't hold is refused with Missing Permissions (50013). It used to succeed.
- A bot deleting a member's message in their DMs is refused (50003). It used to succeed.
- Without the Message Content intent turned on for your app (see `privilegedIntents` below), messages the bot fetches arrive without their text, as gateway events already did.
- Listing who reacted without Read Message History, and listing archived private threads without Manage Threads, are refused with Missing Access (50001), not 50013, and so is giving your own post a tag only moderators give.

### Added

- New `createDiscord({ privilegedIntents })`: the privileged intents your app has turned on in the Developer Portal (all three by default).
- New `discord.waitForTextChannel(server, name)`: a handle for a text channel the bot creates, such as a ticket channel, so a test can post in it and read what the bot sends there.
- `discord.member(server, name, { roles })` gives the member roles made with `discord.role(server, name)`, for a bot that checks roles by name. `{ bot: true, addedBy }` logs who added another bot (the owner by default).
- New `member.unreact(message, emoji)`: a member takes back a reaction, and the bot hears `messageReactionRemove`.
- `discord.start(client)` works with a bot that logs itself in (on import, or in its framework's setup) using `discord.token`.
- Bans: `members.ban(user, { deleteMessageSeconds })` works and removes the member's messages from that window.
- Polls: the bot can edit a poll message's text and remove its buttons; the poll stays.
- Typing where the bot can't send messages (50001), an invite lasting over 7 days (50035) and a reply to a message that isn't in the channel (50035) answer as Discord does, instead of failing the test as unsupported.
- The audit log records renaming the server and adding a bot.

### Changed

- Running a command waits for the bot to go quiet first, as a click does, so work the bot left running after its last reply has finished. While the bot has registered no commands yet, it waits up to 2 seconds for them.
- The wait for the bot to go quiet counts only time the test could run, so a busy machine no longer makes the kit click before the bot listens, and it counts from the bot's last activity, so a bot already quiet isn't kept waiting. Discord's 3-second deadline to answer an interaction stays real time.
- Channel names lose the spaces around them. Uploading an emoji or a soundboard sound answers 201. The bot hears `guildMemberUpdate` for its own nickname change without the Guild Members intent.
- Roles carry `description`, guild previews `home_header`, and scheduled events `sku_ids` and `guild_scheduled_event_exceptions`. `GUILD_CREATE`'s roles, a member update's `deaf` and `mute`, an emoji upload's `user` and a created event's `creator` are left out, as Discord leaves them out.

### Fixed

- About one voice connection in 200 failed with "PEM routines::ASN1 lib", because the kit's voice server certificate sometimes had an invalid serial number.

## 0.5.0

### Changed

- Registering commands for a server the bot isn't in used to succeed. Discord refuses it, so the test now fails and names the request. Running a command afterwards says which registration was refused, instead of saying the bot never registered any.
- `client.user.setAvatar()` with a file or URL works: it used to fail with Invalid Form Body, because discord.js labels such images `image/jpg`.
- A member refused a command is told which permissions it needs by name (`ManageGuild`), not as a number, and an administrators-only command says so.

### Added

- Stickers: `client.fetchSticker(id)` and `sticker.fetch()`.
- Widget: `client.fetchGuildWidget()` and `guild.fetchWidget()`, showing public voice channels and online members.
- Guild preview: `client.fetchGuildPreview()` and `guild.fetchPreview()` for a guild the bot is in.
- Guild templates: `guild.createTemplate()`, `fetchTemplates()`, `client.fetchGuildTemplate()`, and a template's `sync()`, `edit()` and `delete()`.
- Soundboard: `voiceChannel.sendSoundboardSound()` plays one of the guild's sounds in the voice channel the bot is in, heard as `voiceChannelEffectSend`.
- Scheduled events: a cover image on `scheduledEvents.create()` and `event.edit()`.

## 0.4.0

More of Discord's API works when your bot calls it, instead of failing the test as unsupported:

- Members: `guild.members.list()` and `search()` (search used to come back as Unknown Member), `members.bulkBan()`, `members.me.setNickname()`, `roles.fetch(id)`, `roles.fetchMemberCounts()`, and `setPosition()` on roles and channels.
- Scheduled events: the bot can create, edit, start, end and delete events, and read who is interested. New: `member.markInterested(event)` and `member.unmarkInterested(event)`, which the bot hears as `guildScheduledEventUserAdd` and `guildScheduledEventUserRemove`.
- Stages: the bot can open, retitle and end a stage it moderates, bring a member up to speak or move them back to the audience, and raise its own hand. `member.joinVoice()` now takes a stage channel.
- Stickers: the bot can upload, edit and delete guild stickers. Application emojis: the bot can upload, list, rename and delete them.
- Soundboard: the bot can upload, list, edit and delete guild sounds, and hears each change. `client.guilds.fetchSoundboardSounds()` works.
- Threads: `threads.fetchArchived({ type: "private" })`, with or without `fetchAll`. The public list no longer includes private threads.
- Webhooks: moving a webhook to another channel, and fetching, editing or deleting a message it sent.
- Widget: `guild.fetchWidgetSettings()` and `setWidgetSettings()`, with Manage Server.
- The bot's account: `client.user.setUsername()` and `setAvatar()`, heard as `userUpdate`.
- Announcements: new `discord.announcementChannel(server, name)`. The bot can follow it into another channel and crosspost posts to its followers.
- Presence: new `member.setPresence({ status, activity })`. A bot with the GuildPresences intent hears `presenceUpdate`, and sees members who were already online when it connects.

## 0.3.0

- `discord.skipTime(ms)` ends every collector whose `time` or `idle` runs out within `ms`, so a test can let a menu time out. It needs no setup. The bot's own `setTimeout` calls don't fire.
- `createDiscord({ quietTimeMs })` sets how long the bot must be quiet before a click or pick goes through. The default stays 100. Lower it only for a bot that does nothing between sending a message and listening for its buttons; otherwise the click arrives before the bot listens.

## 0.2.0

Breaking: every name now says what the method does, what it returns and whether it waits. Methods that wait for the bot start with `waitFor`. Rename your calls with this table; nothing else in a test changes.

| 0.1                                    | 0.2                                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `discord.find(channel, text)`          | `discord.waitForMessage(channel, text)`                                                            |
| `discord.find(member, text)`           | `discord.waitForDM(member, text)`                                                                  |
| `discord.findThread(channel, name)`    | `discord.waitForThread(channel, name)`                                                             |
| `discord.thread(channel, message)`     | `discord.waitForThreadFrom(message)`                                                               |
| `discord.hearBot(channel)`             | `discord.waitForSound(channel)`                                                                    |
| `discord.idle()`                       | `discord.waitForIdle()`                                                                            |
| `member.run(…)`                        | `member.runCommand(…)`                                                                             |
| `member.runApp(channel, target, name)` | `member.runUserCommand(channel, name, member)`, `member.runMessageCommand(channel, name, message)` |
| `member.autocomplete(…)`               | `member.typeInOption(…)`                                                                           |
| `member.edit(…)`, `member.delete(…)`   | `member.editMessage(…)`, `member.deleteMessage(…)`                                                 |
| `member.nickname(…)`                   | `member.setNickname(…)`                                                                            |
| `member.displayName(…)`                | `member.setDisplayName(…)`                                                                         |
| `member.leave()`                       | `member.leaveGuild()`                                                                              |
| `member.invite(…)`                     | `member.createInvite(…)`                                                                           |
| `member.forumPost(…)`                  | `member.postInForum(…)`                                                                            |
| `discord.lock(thread)`                 | `member.lockThread(thread)`, which needs Manage Threads                                            |
| `discord.deny(channel, permission)`    | `discord.deny(channel, "bot", permission)`; the same for `allow`                                   |
| `discord.archive(thread)`              | `discord.autoArchive(thread)`                                                                      |
| `discord.outage(guild)`                | `discord.startOutage(guild)`                                                                       |
| `discord.commandPermissions(…)`        | `discord.setCommandPermissions(…)`                                                                 |
| `discord.fail(…)`                      | `discord.answerWith(…)`                                                                            |
| `discord.channel(…)`                   | `discord.textChannel(…)`                                                                           |
| `discord.close()`                      | Removed: the server closes when the test ends                                                      |

New and fixed:

- Slash command options of type role, mentionable, attachment, and voice or stage channel. A file is a `FileUpload`.
- Forms (modals) with string, user, role, mentionable and channel selects, radio groups, checkbox groups, checkboxes and file uploads.
- The bot can create voice, category, stage and forum channels, with a parent and permission overwrites.
- A deferred reply waits while the bot keeps working, and fails after 2s of silence or 10s in all, naming the bot's latest requests.
- `click` and `select` wait for the bot to go quiet first, so a collector the bot starts after replying hears the click. A deferred update resolves with the message as the bot leaves it.
- Roles made or given after the bot connects reach it, so `member.permissions` is right.
- Ephemeral replies stay out of channel history, so a purge deletes only the members' messages.
- Bots with `zlib-sync` installed can connect (zlib-stream compression); the deprecated pin routes answer for `@discordjs/core` bots; a bot can rewrite its application description.

## 0.1.1

Docs only; the code is unchanged.

- The README opens with a short test of a one-command bot, compares it with hand-rolled fakes, and lists bugs the fakes miss. The full action and rules tables moved to the docs site.
- The skill's example is written as arrange-act-assert, one action per test, and tells agents to write theirs that way.
- The README, the skill and the API docs say "server" and "unmodelled request" instead of internal terms.

## 0.1.0

First release. A stock discord.js 14 `Client` logs in to a fake Discord (REST and Gateway on `127.0.0.1`), and a test drives it through `createDiscord`.

- Servers, channels (text, voice, stage, forum, threads), roles, permission overwrites and members, with Discord's permission checks.
- Messages, edits, reactions, attachments, polls, typing, pins and history.
- Slash commands, autocomplete, buttons, selects (string and entity), modals, and the 3-second deadline.
- Moderation: kicks, bans, timeouts, prune, AutoMod rules, audit log entries.
- Scheduled events, emojis, stickers, stage instances and bot voice connections.
- Failures: `fail()` for 5xx and 429, `deny()` for a missing permission, `disconnect()` and `reconnect()` for the Gateway, server outages.
- Anything the kit doesn't model is a Gap, and a Gap fails the test.

Behaviour checked against a real test server is listed in `contract/`; everything else is modelled from Discord's docs.
