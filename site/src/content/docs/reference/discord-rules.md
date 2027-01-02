---
title: Discord rules the kit enforces
description: Every Discord rule the kit follows, by area, and the known differences from Discord.
---

Look up an area to see what the kit does there, and which error your bot gets.

- **Inferred** means the rule comes from the docs and hasn't been checked against Discord.
- **Checked nightly** means a bot compares it with a real Discord server every night.
- **Not supported** means the test fails and names the request. See [What's missing](/reference/missing/).

A number such as 50013 is Discord's error code.

## Permissions

Checked nightly, except for what members do.

- Permissions come from @everyone, roles and channel overwrites.
- Without View Channel: 50001.
- Without Send Messages: 50013.
- Fetching, pinning or publishing a message without Read Message History: 50001.
- In a voice or stage channel, without Connect: 50001 on every request about it, except creating an invite.
- A timed-out member keeps only View Channel and Read Message History.
- An overwrite the bot writes can only change permissions the bot holds. What was there already doesn't count.
- Changing a category's overwrites changes the channels synced with it.
- The gateway sends a channel the bot can't view as `___hidden___`.
- A server has a human owner by default, because owners bypass every check.

## Intents

- Without `GUILD_MESSAGES`, the bot gets no `MESSAGE_CREATE`.
- Without `MESSAGE_CONTENT`, a message's content, embeds, attachments, components and poll are empty. DMs, messages that mention the bot and the bot's own messages keep them.
- Without `GUILD_PRESENCES`, `GUILD_CREATE` carries only the bot's own member, and there is no `PRESENCE_UPDATE`.
- With `GUILD_PRESENCES`, a member's `setPresence` sends `PRESENCE_UPDATE` in each shared server. Its user has only an id, which is all Discord guarantees.
- With `GUILD_PRESENCES`, `GUILD_CREATE` lists the members already online. Everyone starts offline.
- A privileged intent that isn't turned on in the portal closes the connection with 4014. `createDiscord({ privilegedIntents })` says which are on, all three by default.
- If Message Content isn't turned on in the portal, fetched messages lose their content too (one message, a page or pins), with the same exceptions.

## Commands

- `runCommand()`, `runUserCommand()` and `runMessageCommand()` only work for commands the bot registered with `PUT /applications/.../commands`.
- `runCommand("DM", …)` runs a global command in the bot's direct messages. A command whose `contexts` or `dm_permission` leave out servers or direct messages can't be run there.
- A command Discord would refuse is refused with 50035, for its name, description, options, choices or translations, or because two have the same name.
- More than 100 slash commands, or 15 user or message commands: 30032.
- Commands for a server the bot isn't in are not supported. Discord refuses them, but how isn't documented. Running such a command names the refused registration.
- Options are checked against the registered command: required, unknown, wrong type, choices.
- Autocomplete sends the typed option with `focused: true` and skips required options.
- The option must have `autocomplete` set, and the bot must answer with callback type 8.
- More than 25 autocomplete choices: 50035.
- The bot can create, get, edit and delete a single command, or send them all with the bulk `PUT`.
- Creating a command that exists updates it: 201 for a new one, 200 for an existing one.
- An unknown command id: 10063. Another app's commands: 10002. Commands in a server the bot isn't in: 50001.
- Renaming a command to a name already used is not supported.

## Interactions

- Not answered after 3 seconds: 10062.
- Edited or followed up after 15 minutes: 50027.
- Answered twice: 40060. The codes are from Discord's table; the HTTP status is inferred.
- A deferred reply shows as loading until it's edited. A `followUp` right after a defer edits the loading message.
- `deleteReply` removes the reply. A `runCommand` waiting on a deleted defer fails and says so.
- Updating a deleted message: 10008.
- Answering in a deleted channel: 10003 (inferred).
- Follow-ups can be fetched, edited and deleted by id. For ephemeral ones this is not supported, as in Discord's docs.
- Callback types 6 and 7 on a slash command are not supported.
- Ephemeral replies don't reach the gateway (inferred).
- A command's reply carries `interaction`, with the command's name and who ran it. That a form's answer and a follow-up don't carry it is inferred.
- The answer to a button points at the button's message.
- The answer to a message command points at that message.
- A command registered to one server carries that server's id (`commandGuildId`), and a global one carries none. This follows the docs and isn't checked. It's the server the command was sent to, whatever `guild_id` the body gives.

## Components

- Members press a button and pick an option by its label. It fails when no label matches, when several do, when the component is disabled, or when the button is a link.
- Members can also press a button by its row and column, counted from 1. A select menu takes a row too, and so does the button beside a section's text.
- An overflow menu's items are pressed by their label, without opening the menu first. It takes 1 to 8 items, only in a Components V2 message, and a row holds 5 menus, or buttons and menus.
- What's pressed on another bot's message goes to that bot, so the action throws.
- Only the member who ran the command can use the components of an ephemeral message.
- Nobody can use a message that was deleted: the action throws.
- User, role, mentionable and channel selects take members of the server, roles, and channels the member can view that fit the select's `channel_types`. What the picker offers is inferred.
- `resolved` is filled in as discord.js reads it.
- Components V2 (`IS_COMPONENTS_V2`) takes up to 40 components, nested ones included: 50035.
- Components V2 can't have `content`, `embeds`, `poll` or stickers beside them, and an edit can't take the flag off: 50035.
- A File component shows a file on the message by `attachment://`, never a url: 50035.
- `waitForMessage` reads the text of Text Displays.
- Discord's limits on each part answer 50035, worded as Discord does: a select with no options, two components with the same `custom_id`, a label that's too long, a button without a `custom_id`.
- A custom emoji's id isn't checked. The kit can't tell one Discord would refuse from one the test didn't create.
- A premium button's SKU has to be one the test made with `discord.sku`: 50035. A test that makes none can send any.
- A button's `style` can be sent as text: `"5"` is a link button.
- Components without an `id` get one, numbered from 1, each before what it holds. Ids the bot gave are skipped.

## Limits

Sending, editing, replying and following up over a limit gets 400 with 50035. A bad field is reported before a missing permission (50013), and after a channel the bot can't view (50001).

- Content: 2,000 characters.
- Embeds: 10 a message, 6,000 characters in total, and each needs something to show. Over the total, no other limit is reported.
- Embed title: 256 characters.
- Embed description: 4,096 characters.
- Embed fields: 25, with a name up to 256 characters and a value up to 1,024.
- Embed footer: 2,048 characters.
- Embed author: 256 characters.
- Buttons: 5 rows of 5, with a label up to 80 characters.
- `custom_id`: 100 characters.
- Select options: 25.
- A member's option value outside `min_value`, `max_value`, `min_length` or `max_length` is refused, as the Discord app does.

## Members

### Moderation

- The bot can get and edit a member (nickname, roles, timeout), kick, ban, unban and look up bans.
- Each action needs its permission: Manage Nicknames, Manage Roles, Moderate Members, Kick Members or Ban Members. Otherwise 50013.
- Nobody acts on the server's owner: 50013.
- The bot only acts on members and roles below its highest role: 50013.
- Admins can't be timed out: 50013.
- A timeout lasts up to 28 days.
- A nickname has up to 32 characters. More is 50035, checked before permissions.
- The bot's own nickname needs Change Nickname.
- Someone who isn't in the server: 10007. An id nobody has: 10013. Unknown role: 10011. Someone who isn't banned: 10026.
- A ban's `delete_message_seconds` (0 to 604,800) removes the member's messages from that time across the server, threads included. No message-delete events are sent, and whether Discord sends them isn't documented.
- A bulk ban needs Ban Members and Manage Server, and takes up to 200 ids.
- A bulk ban reports who failed: already banned, ranked above the bot, the owner, or the bot itself. If nobody was banned, it's 500000.

### Lists and profiles

- The bot lists members in order of id, with `limit` (1 to 1,000) and `after`.
- The bot searches members by the start of a username or nickname. Case doesn't matter.
- The bot searches members as the Members page does (`POST /guilds/:id/members-search`): by id, name, roles, when they joined, through which invite, and whether they accepted the rules. It needs the GuildMembers intent turned on in the portal: 50001 (checked on a real server). Who invited each member shows with Manage Server. Searching by `safety_signals` or `did_rejoin` is not supported.
- The bot can set its own avatar, banner and bio in the server. The bio has up to 300 characters.
- Member flags are not supported.

### Joining and leaving

- `discord.member(…, { acceptedRules: false })` joins with `pending` true, and can't do anything in the server until `acceptRules()`. That sends `GUILD_MEMBER_UPDATE` with `pending` false. This follows the docs and isn't checked.
- With Manage Server, the bot can make new members accept rules first (`PATCH /guilds/:id/member-verification`). Members who join after that are `pending` without `acceptedRules: false`. Only rules to agree to (`TERMS`) are supported, not questions staff read the answers to.
- The bot can leave a server (`DELETE /users/@me/guilds/:id`) or be kicked (`kickBot`). It gets `GUILD_DELETE`, then nothing from that server.
- Requests about a server the bot left: 50001 (inferred).

## Roles

- The bot creates, edits and deletes roles with Manage Roles, only below its highest role, and only with permissions it holds. Each sends a `GUILD_ROLE_*` event. Before a deletion's, `GUILD_MEMBER_UPDATE` comes for each member who had the role (with `GUILD_MEMBERS`; the bot's own comes without it).
- Giving someone @everyone: 10011.
- The role that holds the bot's `permissions` is its own (`guild.roles.botRoleFor(client.user)`). Nobody can give it or take it: 50013.
- A new role takes position 1, and the others keep theirs (checked nightly).
- When two roles share a position, the older one ranks higher.
- `GET` lists every role. The bot can also get one role, and how many members each role has, without @everyone.
- Moving roles needs Manage Roles. A move renumbers the server's roles from 1, and sends `GUILD_ROLE_UPDATE` for each one that changed.
- Moving a role above the bot's highest: 400 with 50013 (checked nightly).
- Members with Manage Roles give, remove, edit and move roles below their own highest.
- A role with two colors takes a server with gradient roles (`discord.guild(name, { gradientRoles: true })`). Otherwise 670006 (checked nightly). Three colors are supported only with Discord's holographic values.
- A role takes an icon or an emoji on a server with `boostLevel: 2` or `3`. Otherwise 50101.

## Channel overwrites

- Setting an overwrite only allows or denies permissions the bot holds in the server or the category, unless an overwrite on that channel gives it Manage Roles. Otherwise 50013 (checked nightly).
- Deleting an overwrite sends `CHANNEL_UPDATE`.

## Threads

### Starting and naming

- A thread's name has 1 to 100 characters: 50035.
- A thread archives after 60, 1,440, 4,320 or 10,080 minutes: 50035.
- Starting a thread needs Create Public Threads or Create Private Threads. Without it, 50001. The 201 and `THREAD_MEMBER_UPDATE` are checked nightly.
- A thread started from a message takes the message's id, and the message gets `HAS_THREAD`. A second start is 160004.
- A thread without a message is private by default, which only a text channel (`GUILD_TEXT`) allows.
- Renaming a thread to an empty name keeps the name it has.
- Starting a thread, renaming it, and adding or removing a member leave Discord's own messages in the channel or the thread.

### Members and posting

- The bot can add, remove, get and list thread members, with `THREAD_MEMBERS_UPDATE`.
- Reading thread members with `with_member` adds each one's server member.
- Posting in a thread needs Send Messages in Threads: 50001.
- A member can post in a private thread once they're added, by the bot or by a message there that pings them. The ping is inferred when it comes from a member's message or an interaction's answer.

### Editing, locking and archiving

- The bot edits a thread's name, archived, locked and auto-archive settings with Manage Threads, or as its creator.
- Slowmode needs Manage Threads, and goes up to 21,600 seconds: 50035.
- Acting on an archived thread: 50083. Joining, leaving and adding a member still work.
- The bot posting in an archived thread opens it again.
- Posting in a locked thread without Manage Threads: 50001.
- A thread's creator can lock it without Manage Threads. Every later change they make is refused: 50001, or 160005 when it's archived too.

### Deleting

- The bot can delete a thread it started while no message is left in it. Otherwise it needs Manage Threads, and Manage Channels isn't enough: 50013 (checked nightly).
- The notice of a new name counts as a message. A forum post's first message and a private reply don't (the reply is inferred).
- Deleting a thread sends `THREAD_DELETE`.

### Lists

- The public archive lists public and announcement threads.
- The private archive lists private threads, and needs Manage Threads too. Without it, 50001 Missing Access (checked nightly).
- The joined archive lists the private threads the bot is in, by id.
- Each archive carries the bot's thread members.
- When an overwrite or a role gives the bot access to a channel, it gets `THREAD_LIST_SYNC` with the channel's active threads it can reach.

## Forums

- `discord.forum(…, tags)` sets the tags, and members' posts take `tags` by name.
- The bot opens a post with Send Messages, otherwise 50001. Create Public Threads is ignored, as documented.
- A post needs a first message, which can carry files and stickers. An empty one is 50006.
- A post can have slowmode and `applied_tags`.
- A new post takes the forum's default slowmode.
- A post without a tag, where the forum requires one: 40067.
- A post has up to 5 tags. More is 50035. A tag the forum doesn't have is left out.
- Adding or removing a moderated tag needs Manage Threads: 50001.
- A post's `message_count` leaves its first message out (checked nightly).
- A reply on a post's first message is left out. A poll alone is an empty message (50006), and a poll beside a text is not supported.
- A forum has one pinned post: 30047. The limit is inferred.
- A forum has up to 20 tags, with names of up to 50 characters: 50035. Two tags with the same name: 40061.
- A tag's emoji must exist: 50035.

## Messages

Most of this is checked nightly.

### Text and embeds

- An embed, a poll or a link Discord would refuse is refused with 50035. Examples are a field without a name or a value, a title over 256 characters, more than 6,000 characters in all, or a link such as `https://example`.
- An emoji counts for one character.
- Text loses the spaces around it.
- A message with nothing in it is 50006, and so is an edit that empties one.
- A category or a forum takes no message: 50008.
- Text to speech without Send TTS Messages is sent as plain text.

### Pings

- `mentions`, `mention_roles` and `mention_everyone` are worked out from the text and `allowed_mentions`. An edit that changes the text works them out again.
- @everyone, @here and a role that isn't mentionable need Mention Everyone. Without it, the message is sent and doesn't ping them.
- Text in code pings nobody, and neither does a user outside the server.
- The same id twice in `allowed_mentions`, or an id that isn't one: 50035.
- A reply pings the author it answers, unless `replied_user` is false.
- An interaction's reply pings only users, unless `allowed_mentions` says otherwise, as documented.

### Link previews

- A link gets a preview only when the test gives it one: `discord.linkPreview("https://example.com/post/1", { title: "My cat" })`. The kit opens no page.
- The first message with the link goes out without the preview. A moment later the preview comes, with a `MESSAGE_UPDATE` that leaves `edited_timestamp` alone. Later messages have it from the start.
- An edit that takes the link out takes its preview away. `embeds: []` alone doesn't: the preview comes back.
- An embed of the message's own takes the preview's place, even once the text is edited.
- `message.suppressEmbeds(true)` hides the previews, and `false` brings them back.
- A link in `<angle brackets>`, in `||spoilers||` or in an embed has no preview. That one in `code` has none either is inferred.
- The author needs Embed Links. That a webhook or an answer to a command doesn't is inferred.

### Files and stickers

- Sending a file needs Attach Files, in an edit too: 50013.
- A message has up to 10 files: 50035.
- A file has up to 20 MiB: 413 with 40005.
- The kit serves a file under the name and type Discord gives it.
- A file uploaded in an edit replaces the ones there, unless the edit's `attachments` list them.
- A message has up to 3 stickers: 50035.
- A sticker is the server's own or one of Discord's. Any other is 50081.

### Replies, forwards and nonces

- A reply needs Read Message History: 160002.
- A reply can't answer a notice such as "pinned a message": 50035. It can answer a poll's result.
- With `fail_if_not_exists` false, a reply can answer a message that's gone.
- A forward has nothing else in the message: 160011.
- A forward needs Read Message History in the channel it comes from: 160009.
- A poll can't be forwarded: 50035.
- A forward can't be edited: 160013.
- A nonce has up to 25 characters, and comes back in the answer and in `MESSAGE_CREATE`.
- With `enforce_nonce`, reusing a nonce in the same channel within 5 minutes returns the first message and sends nothing.

### Lists

- A `limit` outside its range is 50035: 1 to 100 for messages, reactions and a poll's voters, 1 to 50 for pins, and 1 to 1,000 for members and bans.
- An empty member search: 50035.

### DMs

- A DM with the bot itself: 50007. With an id nobody has: 50033.
- A message to someone who shares no server with the bot, such as a member it just kicked or banned: 403 with 50278. The code and its text are documented. The 403 is what bot authors report.
- After `closeDMs()`, the bot's messages to that member fail with 50007. Some bot authors report 50278 there too, so a bot should expect both.

### Search

The bot searches a server's messages (`GET /guilds/:id/messages/search`). What a text finds was checked against Discord on 2026-12-30.

- The app needs the Message Content intent: 50001 without it.
- The words are looked for in order and near each other, in the text and the embeds. `slop` says how many words can be in between, 2 by default.
- A word is found whatever its English ending: `run` finds "running", and `walr` finds nothing. The kit's list of endings is shorter than Discord's.
- A channel's threads are searched with it. A channel that doesn't exist is 50001, and one the bot can't read is left out.
- `has` and `author_type` find any of the values given, and none of those with a `-` in front.
- A message is found as soon as it's sent. Discord takes a few seconds, and answers 202 until the server is indexed.
- `embed_type`, `embed_provider`, and sorting several results by relevance are not supported.

## Pins

- Pinning and unpinning need Pin Messages, not Manage Messages. Discord split the two on 2026-02-23.
- They also need Read Message History: 50001.
- The chat of a voice or stage channel takes no pin: 50019.
- A pin sends `CHANNEL_PINS_UPDATE`.
- Pins are listed newest first, 250 at most: 30003.

## Deleting messages

- Bulk delete works in server channels and needs Manage Messages.
- It takes 2 to 100 ids: 50035. Too few is checked.
- It skips unknown ids.
- Messages over two weeks old: 50034.
- A duplicate id: 50035.
- It sends one `MESSAGE_DELETE_BULK`, which reaches the bot after `bulkDelete()` has resolved. After any other request made on its own, the event comes first.
- Editing one of Discord's notices, such as "pinned a message", or a poll's result: 50021. So is deleting "renamed the thread" or the message a thread starts with, but a "pinned a message" notice can be deleted.
- In a DM, the bot deletes only its own messages. Another user's is 50003 (inferred).

## Reactions

- An emoji is taken in the forms Discord takes, down to the variation selector: `❤` and `❤️`, but not `👍` with one added. Otherwise 10014.
- One letter alone (`🇾`) is an emoji. Two that aren't a flag aren't: 10014.
- Reacting needs Add Reactions, but not Read Message History.
- Removing another user's reaction, one emoji's or all of them needs Manage Messages. It sends `MESSAGE_REACTION_REMOVE`, `MESSAGE_REACTION_REMOVE_EMOJI` or `MESSAGE_REACTION_REMOVE_ALL`.
- Listing who reacted needs Read Message History. Without it, 50001 (checked nightly).

## Channels

- Editing a channel needs Manage Channels, and sends `CHANNEL_UPDATE`.
- The bot can edit the fields below. A forum takes [a few more](/reference/missing/#on-other-requests), and any other field is not supported.
  - the name, 1 to 100 characters
  - the topic, up to 1,024 characters, or 4,096 in a forum or when creating a channel. A voice channel or a category takes none when edited
  - `nsfw`
  - slowmode, 0 to 21,600 seconds
  - the position, from 0
  - the category
  - a voice channel's user limit, up to 99, or 10,000 on a stage
  - a voice channel's bitrate, 8,000 to 96,000, or up to 64,000 on a stage. A server with `boostLevel: 1`, `2` or `3` goes up to 128,000, 256,000 or 384,000
  - a voice channel's region and video quality
  - overwrites and `lock_permissions`
- Overwrites also need Manage Roles, and only change permissions the bot holds in the server or the category. `lock_permissions` alone doesn't need Manage Roles.
- An overwrite for a role or a member that doesn't exist: 10009.
- Moving channels needs Manage Channels. Positions are stored as sent. Only one channel at a time can change category: 40009.
- The bot can create a stage, an announcement channel or a media channel only in a Community server (`discord.guild(name, { community: true })`). Otherwise 50024 for a stage or a media channel, and 50035 for an announcement channel.
- A text channel can become an announcement channel and back in a Community server. Any other change of type is 50035.
- The bot can mark a channel as a spoiler (`flags`), except a stage. Requiring a tag takes a forum with a tag every member can use: 40066. Flags Discord doesn't let a bot set are ignored.
- Members' posts don't wait for slowmode yet.
- `GET /guilds/:id/channels` lists the channels the bot can view, without threads. A category shows when the bot can view it, or a channel in it (the second part is inferred).

## Servers

- `GET /users/@me/guilds` lists the servers the bot is in. The order, by id, is inferred.
- The bot gets a server, with approximate counts when asked. The count of members online is always 0.
- The bot edits a server's name with Manage Server, and `GUILD_UPDATE` is sent. The name has 2 to 100 characters: 50035. [What's missing](/reference/missing/#on-other-requests) lists the other fields it can edit.

### Features and boosts

- `guild.disableInvites()` pauses the invites of a Community server, and nobody can join through one until `guild.disableInvites(false)`. In another server: 50001.
- The bot turns Community on with Administrator, a rules channel and an updates channel. Turning it off is not supported.
- Listing a server in Server Discovery is 50001 outside a Community server or without Administrator. Anywhere else it's not supported.
- `guild.features` lists what the server's `boostLevel` gives: an animated icon and an invite splash at 1, a banner and role icons at 2, an animated banner and a custom invite link at 3.

### Widget and preview

- The bot reads and changes the widget settings (`enabled`, `channel_id`) with Manage Server. 50013 without it is inferred.
- The widget starts off (inferred).
- A widget channel from another server is not supported.
- `client.fetchGuildWidget()` answers 50004 while the widget is off.
- The widget lists the voice and stage channels @everyone can view and join. It lists up to 100 online members, with anonymised ids counting from 0, without the bot.
- A widget with an invite channel is not supported: Discord doesn't document the invite it makes.
- `client.fetchGuildPreview()` works for a server the bot is in, with member and online counts. Any other server is not supported.

### Welcome screen and onboarding

- The bot sets a Community server's welcome screen with Manage Server. In another server: 50001.
- The bot sets a Community server's onboarding with Manage Server and Manage Roles: 50013. In another server this is not supported.
- Onboarding switches on with 7 default channels, 5 of them open to everyone: 350000 otherwise. This is from Discord's docs, not checked.
- Members don't go through onboarding, and the audit log has no entry for these changes.

### Paused invites and DMs

- `guild.setIncidentActions()` pauses invites or DMs with Manage Server, and sends `GUILD_UPDATE`. A pause lasts up to 24 hours: 50035. One left out of the call ends.
- While invites are paused, a member can't join through one: `discord.member(server, name, { invite })` throws.

### Integrations

- `guild.fetchIntegrations()` lists one for each bot in the server, with Manage Server. That the server's owner added them all is inferred. Removing one is not supported.
- When another bot joins, leaves or is removed, the bot hears `guildIntegrationsUpdate` with the GuildIntegrations intent (inferred).

### Templates

- With Manage Server, the bot makes a template, lists, syncs, renames and deletes it.
- A server has one template. A second is 30031.
- Anyone can fetch a template by its code. An unknown code is 10057.
- The template keeps roles and channels under placeholder ids, without members.
- It shows as out of sync in the list of templates once the server changes, and never when fetched by its code. Which fields it compares is inferred.

## The bot's account

- The bot renames itself (2 to 32 characters) and sets or clears its avatar, with `USER_UPDATE`.
- The bot edits its app's description and icon. The icon becomes its avatar too.
- The bot edits its app's tags (up to 5, of 20 characters) and how the app is added to a server: scopes and permissions, or a link, not both. Others are 50035.
- A broken picture sent as the icon is 50035. Sent as the avatar, it clears the avatar (checked nightly).
- Other account and app fields are not supported.

## Invites

- Creating an invite needs Create Invite.
- `max_uses` goes from 0 to 100, and `max_age` from 0 to 604,800: 50035 (`max_age` is checked nightly).
- An invite to a category or a thread: 10003.
- An invite can give roles to whoever joins with it (`role_ids`). That needs Manage Roles, and roles below the bot's highest that no app manages: 50013.
- Listing a channel's invites needs Manage Channels.
- Listing the server's invites needs Manage Server or View Audit Log. The metadata needs Manage Server.
- The bot gets an invite by its code. An unknown one is 10006.
- Deleting an invite needs Manage Channels or Manage Server.
- Without `unique`, the bot's newest invite to the channel with the same settings is reused.
- `INVITE_CREATE` and `INVITE_DELETE` need `GUILD_INVITES` and, according to discord.js, Manage Channels in the channel (inferred).
- Joining through an invite raises its uses. One that reaches `max_uses` is deleted, with `INVITE_DELETE` (inferred).
- Invites don't expire.

### Invites for a list of people

These were measured on a real server.

- The bot sets the list as a file of user ids, with Manage Server. An id that isn't one, or a file without any: 50035.
- Reading the list or its status needs Manage Server or View Audit Log, unless the bot made the invite: 50013.
- Discord takes a moment to read the file: 1 second in the kit. Until then, the list answers 40115 and a second file 40114 (the second is inferred).
- An invite without a list: 10129 for the list, 10124 for its status.

## Voice

### Members in voice

- @everyone has Connect and Speak, as in a new server (inferred).
- Members join, move and leave voice channels, with `VOICE_STATE_UPDATE` under `GUILD_VOICE_STATES`. `GUILD_CREATE` carries their voice states and members.
- A full channel takes only members with Move Members.
- Voice and stage channels have a chat, where members and the bot write as in a text channel.
- Moving a member needs Move Members, and Connect in the channel they go to. A null `channel_id` disconnects them.
- Muting needs Mute Members, and deafening needs Deafen Members.
- Someone who isn't in voice: 400 with 40032.
- An unknown channel: 400 with 10003.
- A text channel: 400 with 50024.
- A move leaves the first channel before it joins the second.
- Deleting a voice channel takes everyone out of it.
- The bot gets a member's voice state. If they aren't in voice, 10065.

### Channel status

- A channel's status and start time come in their own events, on request (opcode 43).
- The status also comes with the channel in `GUILD_CREATE` and `CHANNEL_UPDATE`, but not over REST.

### The bot in voice

- The bot can connect (opcode 4). It gets `VOICE_STATE_UPDATE`, under `GUILD_VOICE_STATES`, so `@discordjs/voice` needs that intent. It also gets `VOICE_SERVER_UPDATE`, which points at a fake voice server.
- The fake voice server speaks voice gateway v8 over TLS and UDP: Identify, Ready, IP discovery, Select Protocol, Session Description, heartbeats, Speaking and `aead_aes256_gcm_rtpsize` RTP. It decrypts the audio to tell sound from silence.
- Its TLS certificate is made per run for 127.0.0.1, and trusted only in the test's process. This needs Node 22.15 or later.
- The bot gets no answer when it joins a full channel without Move Members, a channel it can't see or connect to, or one that isn't a voice channel.
- Joining the channel it's already in sends `VOICE_STATE_UPDATE` alone.
- When the bot is moved or disconnected, its voice connection closes: 4014 when others stay in the call, 4022 when it was alone. A move sends a new `VOICE_SERVER_UPDATE`.
- The bot must offer DAVE, Discord's end-to-end encryption, otherwise 4017 (inferred). The call then runs without it, because the kit doesn't have the MLS group it needs.
- Members speak with `speak()`: the bot gets Speaking, then an RTP packet each 20 ms and five of silence. A muted member, one without Speak, or one in a stage's audience can't. A deafened bot hears nobody (inferred).
- Resuming a voice connection is not supported. The bot isn't told when a member who spoke leaves the call (opcode 13).
- A Lavalink bot gets the events it forwards. The Lavalink node itself isn't part of the kit.

## Scheduled events

### By members

- Members create, edit and delete events in a voice channel, on a stage or at a place. This sends `GUILD_SCHEDULED_EVENT_CREATE`, `_UPDATE` and `_DELETE` with `GUILD_SCHEDULED_EVENTS`. That every bot with the intent gets them is inferred.
- Creating one needs Create Events. In a voice channel, it also needs View Channel and Connect there. On a stage, it needs View Channel, Manage Channels, Mute Members and Move Members.
- Editing or deleting someone else's needs Manage Events.
- Only a `SCHEDULED` event can be edited.
- A place event made by a member ends an hour after it starts. The Discord app's default isn't documented.
- Members mark an event Interested (`markInterested`, `unmarkInterested`), with `GUILD_SCHEDULED_EVENT_USER_ADD` and `_REMOVE`, `with_user_count` and the list of subscribers. The creator starts subscribed.
- Events are in the audit log (entries 100 to 102) and in `GUILD_CREATE`'s `guild_scheduled_events`.

### By the bot

- The bot gets one event or the server's events. An unknown one is 10070.
- The bot creates voice, stage and place events (`GUILD_ONLY`), edits them and deletes them. A place event needs a location and an end.
- The status goes from `SCHEDULED` to `ACTIVE` to `COMPLETED`, or to `CANCELED`. Other changes are 50035. A finished event can't be edited: 180000.
- An event starts in the future, within five years, and ends after it starts: 50035.
- A location has up to 100 characters, and a description up to 1,000: 50035.
- An empty name keeps the one the event has.
- An event moves between a voice channel and a place. Deleting its channel deletes it, without an event for the bot.
- The bot sets, replaces and removes an event's cover (`image`), a picture as a data URI. Anything else leaves the event without a cover.
- The bot makes an event repeat (`recurrence_rule`) with the rules Discord takes: each day, some sets of days, a day each week or every other week, the nth weekday of the month, or a date each year. Others are 50035. A repeating event that ends is `SCHEDULED` again, for its next date.
- Starting a stage's event (`ACTIVE`) and changing a single date of a repeating event are not supported.

## Emojis

- Members add, rename and delete custom emojis, with names of 2 to 32 characters. This sends `GUILD_EMOJIS_UPDATE` with the whole list, under `GUILD_EXPRESSIONS`, which discord.js turns into `emojiCreate`, `emojiUpdate` and `emojiDelete`.
- Creating one needs Create Expressions. Changing someone else's needs Manage Expressions.
- A server has 50 emojis and 50 animated ones, as without boosts. The bot gets 30008 past that. A member adding one makes the test throw.
- An emoji has up to 2 MiB.
- The bot lists and gets emojis. It sees `user` only with Create or Manage Expressions, as documented.
- The bot creates emojis from an image data URI (a GIF is animated when it has several frames), edits their `name` and `roles`, and deletes them.
- Emojis are in the audit log (entries 60 to 62).
- The bot uploads, lists, gets, renames and deletes its app's emojis. Their names are unique: 50035.
- Going over an app's 2,000 emojis is not supported.

## Stickers

- Members add, rename and delete stickers, with names of 2 to 30 characters. This sends `GUILD_STICKERS_UPDATE` with the whole list, under `GUILD_EXPRESSIONS`, which discord.js turns into its sticker events.
- Creating one needs Create Expressions. Changing someone else's needs Manage Expressions.
- A server has 5 stickers, as without boosts. The bot gets 30039 past that. A member adding one makes the test throw.
- The bot lists and gets stickers. It sees `user` only with Create or Manage Expressions, as documented.
- The bot uploads stickers (a PNG or GIF file, with tags of 1 to 200 characters), edits their name, description and tags, and deletes them.
- `client.fetchSticker(id)` gets a sticker from any server the bot is in, without `user`. An unknown id is 10060. It gets Discord's own stickers too.
- `client.fetchStickerPacks()` lists Discord's own packs, as they were on 2026-12-31. An unknown pack is 10061.
- Stickers are in the audit log (entries 90 to 92).
- Lottie stickers and stickers over 500 KiB are not supported.

## Soundboard

- The bot uploads, lists, gets, edits and deletes the server's sounds. It can edit the `name`, the `volume` and the emoji.
- Uploading needs Create Expressions, and an audio data URI. Changing someone else's sound needs Manage Expressions.
- A sound's name has 2 to 32 characters. Its volume goes from 0 to 1, and is 1 by default.
- A name or a volume outside that: 50035. A sound that can't be read: 50110. A picture in its place: 50123.
- A server has 8 sounds, as without boosts. More is 30045.
- An unknown sound: 10097.
- Changes send `GUILD_SOUNDBOARD_SOUND_CREATE`, `_UPDATE` and `_DELETE` with `GUILD_EXPRESSIONS`.
- Sounds are in the audit log (entries 130 to 132) and in `GUILD_CREATE`'s `soundboard_sounds`.
- Opcode 31 (`client.guilds.fetchSoundboardSounds`) answers with `SOUNDBOARD_SOUNDS` for each server.
- That `GUILD_CREATE` and `SOUNDBOARD_SOUNDS` leave `user` out is inferred, not checked.
- The bot plays one of the server's sounds in the voice channel it's connected to, with Speak and Use Soundboard (204). It gets `VOICE_CHANNEL_EFFECT_SEND` with `GUILD_VOICE_STATES`. Hearing its own effect is inferred.
- Playing one while not connected: 50168.
- These are not supported: a sound over 512 KiB, the default sounds, another server's sound, and playing while muted or deafened.
- The 5.2-second limit isn't checked.

## Prune

- Pruning (`GET` and `POST` `/guilds/:id/prune`) needs Manage Server and Kick Members.
- `days` goes from 1 to 30, and is 7 by default. Outside that, 50035.
- It counts members unseen for `days` who have no roles, or only roles in `include_roles`.
- Who counts as unseen is inferred, not checked: members made with `discord.member(…, { inactiveDays })`. Everyone else was seen just now.
- A prune sends `GUILD_MEMBER_REMOVE` for each member.
- `pruned` is null when `compute_prune_count` is false.
- One `MEMBER_PRUNE` entry in the audit log is inferred, not checked.
- A role at or above the bot's in `include_roles` is not supported.
- `PRUNE_REQUIRES_ADMIN` isn't followed.

## Stages

- A moderator has Manage Channels, Mute Members and Move Members. They start and end a stage made with `discord.stageChannel`, with a topic of 1 to 120 characters.
- This sends `STAGE_INSTANCE_CREATE` and `_DELETE` under `GUILDS`. Stages are in the audit log (entries 83 and 85) and in `GUILD_CREATE`'s `stage_instances`.
- `GET /stage-instances/:channel` answers 10067 when the stage isn't live.
- The bot opens, renames (`STAGE_INSTANCE_UPDATE`) and ends a stage it moderates.
- Members join a stage with `joinVoice`. They join unsuppressed, which is unchecked.
- With Mute Members, the bot brings a member up to speak or back to the audience, with `VOICE_STATE_UPDATE`. Bringing them up stamps their raised hand, as documented.
- The bot raises its own hand with Request to Speak. Lowering it, or going back to the audience, needs nothing.
- Someone not in voice: 10065. That a missing permission is 50013 is inferred.
- Linking a scheduled event, the start notification and a second stage in one channel are not supported.
- Stages don't close on their own.

## Outages

- `discord.startOutage(guild)` sends `GUILD_DELETE` with `unavailable: true`, then nothing from that server. `endOutage` sends `GUILD_CREATE`. In discord.js these are `guildUnavailable` and `guildAvailable`.
- A bot that connects during an outage gets `GUILD_DELETE` instead of `GUILD_CREATE`.
- REST keeps answering (inferred, not checked).

## AutoMod

### Rules

- The bot lists, gets, creates, edits and deletes rules with Manage Server: 50013. A `TIMEOUT` action also needs Moderate Members.
- These answer 50035: a rule without 1 to 5 actions, a regex Rust can't compile, such as one with look-around or a backreference, a mention limit over 50, an exempt role or channel that doesn't exist, a second rule of a kind that allows one, and a field over its limit.
- `SPAM` and `KEYWORD_PRESET` rules are kept and listed, but never block anything. Discord doesn't publish its word lists.
- Rule changes send `AUTO_MODERATION_RULE_*`, with audit log entries 140 to 142, only to a bot with Manage Server.
- `MEMBER_PROFILE` rules, the ones on members' names, need a Community server: 50001. They're kept and listed. What Discord does to a member whose name matches is not supported, and fails the test.
- A few parts of Rust's regexes, such as `(?x)` and `[a&&b]`, are not supported.

### What they block

- `KEYWORD` and `MENTION_SPAM` rules check what members post, except for exempt roles and channels. That nobody else is exempt is inferred.
- Keywords match as `cat*`, `*dog`, `*ana*` or whole words, ignoring case. `allow_list` works.
- `regex_patterns` are read as the Rust regexes Discord takes, so `(?i)`, `\p{L}` and `[[:alpha:]]` work, and `\w` and `\b` know every alphabet. Which patterns are taken was checked against Discord. What they match is from Rust's docs.
- `BLOCK_MESSAGE` makes the post throw `AutoMod blocked …`, and creates no message.
- `SEND_ALERT_MESSAGE` posts an `AUTO_MODERATION_ACTION` message with an `auto_moderation_message` embed.
- `TIMEOUT` times the member out.
- Each action sends `AUTO_MODERATION_ACTION_EXECUTION`, with an audit log entry (143 to 145), only to a bot with Manage Server. The content needs `MESSAGE_CONTENT`.
- Edited messages aren't checked.

## Polls

- Sending a poll in a server channel needs Send Polls.
- A poll has a question of up to 300 characters, 1 to 10 answers of up to 55, and lasts 1 to 768 hours, 24 by default. Otherwise 50035.
- A poll can't be beside Components V2: 50035.
- Answer ids count from 1.
- Members vote by the answer's text, for one answer unless `allow_multiselect` is on.
- Each vote sends `MESSAGE_POLL_VOTE_ADD` or `_REMOVE`, one per answer, with `GUILD_MESSAGE_POLLS` or `DIRECT_MESSAGE_POLLS`.
- A second vote before `unvote` throws. This is the Discord app's rule, inferred.
- The bot can end its own poll. That finalizes the results, sends `MESSAGE_UPDATE`, and posts a `POLL_RESULT` message with a `poll_result` embed. That the victor fields are left out on a tie is inferred.
- Ending a message without a poll: 520006.
- Ending a poll that has ended: 520001.
- The bot lists who voted for an answer, with `after` and `limit`.
- Polls don't end on their own as time passes.
- The bot can edit a poll message's content and components, and the poll stays (checked nightly).
- A new `poll` in an edit is left out.
- Ending someone else's poll is not supported.

## Typing

- When a member starts typing, the bot gets `TYPING_START` with the member, under `GUILD_MESSAGE_TYPING`, or `DIRECT_MESSAGE_TYPING` in DMs.
- The bot's `sendTyping` answers 204 and sends `TYPING_START` too, as documented.
- No permission is documented. The kit assumes the bot must see the channel.
- Typing where the bot can't send messages: 50001 Missing Access (checked nightly).

## Command permissions

- An admin's overrides (`setCommandPermissions`) send `APPLICATION_COMMAND_PERMISSIONS_UPDATE`.
- The bot lists the server's overrides or gets one command's. A command without any is 10066.
- Deleting a command drops its overrides.
- An override for a member decides whether they can run the command, whatever `default_member_permissions` says.
- Overrides for a role, @everyone, a channel or the whole app aren't enforced. Discord documents which one wins only as a flowchart image.
- Editing overrides as the bot is not supported: it needs a Bearer token.

## Webhooks

### Managing

- The bot creates, lists, gets, renames and deletes webhooks with Manage Webhooks, with or without the token. This sends `WEBHOOKS_UPDATE` with `GUILD_WEBHOOKS`.
- A webhook's name has 1 to 80 characters, without "clyde" or "discord", and isn't "everyone": 50035.
- A wrong token: 50027.
- A webhook has its own picture.
- Moving a webhook to another channel needs Manage Webhooks in both (inferred).
- Build a `WebhookClient` from the webhook's `id` and `token`, with `discord.clientOptions` as its options. `new WebhookClient({ url })` refuses `webhook.url`, because it starts with the kit's own address.

### Posting

- The message's author is the webhook (or `username`), and it has `webhook_id`.
- With `wait=true` or a file, the answer is the message. Otherwise it's 204.
- An empty message: 50006.
- A webhook can send files without Attach Files.
- It pings @everyone if whoever made the webhook could.
- A nonce, a reply and stickers are ignored, as on Discord.
- The bot gets, edits and deletes a message the webhook sent. Any other is 10008.
- A webhook posts in its channel's threads by `thread_id`. It opens an archived one again, and can post in a locked one. Another channel's thread is 10003.
- In a forum, it starts a post with `thread_name` and `applied_tags`. Naming neither a thread nor a post is 220001, and naming both is 220002.

### Messages in Slack's format

- A webhook's URL followed by `/slack` takes a Slack message, and posts its text and attachments as Discord does. The answer is the text `ok`.
- discord.js reads that answer as a failure: `webhook.sendSlackMessage()` resolves to `false` though the message is posted. It does on Discord too.
- An attachment's color that isn't one: 50035.
- A Slack message over one of the embed limits is not supported.

### Following an announcement channel

- Following one makes a webhook in the channel that follows, which needs Manage Webhooks there.
- Publishing a post needs Send Messages and Read Message History, otherwise 50001. Someone else's post also needs Manage Messages.
- A published post is flagged `CROSSPOSTED`, and copied to each follower with `IS_CROSSPOST`.
- Publishing a post twice: 40033 (inferred). Publishing outside an announcement channel: 50001.

## Purchases

The app Discord's answers were checked on sells nothing, so these come from Discord's docs and are not checked.

- `discord.sku` makes something the app sells, and `client.application.fetchSKUs()` lists it. A subscription is listed twice: its group, then itself.
- `member.buy` sends `ENTITLEMENT_CREATE`. For a subscription, `SUBSCRIPTION_CREATE` comes first, not active yet, and `SUBSCRIPTION_UPDATE` last.
- `interaction.entitlements` has what the member or the server paid for, without what has ended or was consumed.
- A subscription renews each month, with `SUBSCRIPTION_UPDATE`. No entitlement event is sent.
- A canceled subscription runs until the month is over. Then `ENTITLEMENT_UPDATE` carries `ends_at`, and `SUBSCRIPTION_UPDATE` says it's inactive.
- A refund sends `ENTITLEMENT_DELETE`.
- A member can't buy a consumable again until the bot consumes the last one.
- The bot makes and deletes test entitlements to a subscription. One to a one-time purchase, and deleting one somebody paid for, are not supported.

## Audit log

- These are logged, whether the bot or a member (`kick`, `ban`, `giveRole`, `createChannel`, `deleteRole` and the like) does them:
  - channels created, edited, moved and deleted, and each overwrite added, changed or removed
  - threads created, edited and deleted. One that Discord archives for inactivity isn't
  - roles created and deleted
  - webhooks created, edited and deleted
  - invites created and deleted
  - pins and unpins
  - moving or disconnecting someone in voice
  - kicks, bans and unbans
  - member updates: nickname, timeout, mute and deafen
  - a member's role changes (`$add` and `$remove`)
  - role edits and moves
  - a member deleting someone else's message, and bulk deletes. A single message the bot deletes isn't logged
- An entry carries the `X-Audit-Log-Reason`.
- Reading the log needs View Audit Log. It takes `user_id`, `action_type`, `before`, `after` and `limit`.
- Entries come newest first, or oldest first with `after`.
- `GUILD_AUDIT_LOG_ENTRY_CREATE` goes to a bot with View Audit Log and `GUILD_MODERATION`.
- Message deletes, voice moves and disconnects, and channel and role moves merge: when the same person repeats one within five minutes, the first entry's `count` goes up, it keeps its reason, and the bot hears no new event. Five minutes is inferred.
- Which fields an entry's `changes` list is inferred.
- What the test sets up itself (`discord.textChannel`, `discord.deny`, `discord.role`) isn't logged. Neither is any action type not named on this page.

## Gateway

- `GET /gateway` answers the URL.
- `client.login()` resolves before `clientReady`, as on Discord.
- A bad token on identify or resume: 4004.
- A payload that can't be read: 4002.
- Opcode 8 (`members.fetch()`) answers with `GUILD_MEMBERS_CHUNK`. The full member list needs `GUILD_MEMBERS`: without it Discord doesn't answer, and the test fails saying so.
- Asking for a server's full member list twice within 30 seconds: `members.fetch()` rejects with a `GatewayRateLimitError`, as on Discord.
- Opcode 3 (the bot's own `setPresence`) is accepted and dropped (inferred).
- For opcode 31, see [Soundboard](#soundboard). Any other opcode the kit doesn't answer is not supported.
- When the connection drops, discord.js resumes, and the events it missed are sent again.
- A server and its events go to shard `(guild_id >> 22) % num_shards`, and the rest to shard 0.
- A shard id outside 0 to `num_shards - 1`: 4010. Which ids Discord refuses is inferred.
- A request on the gateway about a server that another shard has is not supported.
- `max_concurrency` is 1,000, so shards connect at once. Discord gives a small bot 1.

## Known differences from Discord

- An invite still works after its `maxAge`.
- Callback `flags` aren't filtered to the five allowed ones.
- A command's `version` changes on every `PUT`.
- Registered commands lack the defaults for `nsfw`, `contexts` and `integration_types`.
- There are no `X-RateLimit-*` headers outside 429s.
- `READY` lacks `session_type`.
- `RESUME` ignores `seq`.
- Identify doesn't check 4003, 4005 or 4013.
- Component replies get message type 20 (unchecked).
- A category takes more than 50 channels, and a server more than 500.
- Compression with `zstd-stream`, and ETF, don't work (`zlib-stream` does). The kit closes the connection with 4000, but discord.js resumes on 4000, so the bot reconnects in a loop until the test times out. The `unhandled requests` error names the cause.
