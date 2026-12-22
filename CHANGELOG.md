# Changelog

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
- Listing who reacted without Read Message History, and listing archived private threads without Manage Threads, are refused with Missing Access (50001), not 50013.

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
