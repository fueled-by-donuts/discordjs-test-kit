---
title: What's missing
description: The routes, events and fields of Discord's API the kit doesn't cover yet.
---

At 0.10.0 the kit's tests reach 197 of the 213 REST routes a bot can call, and 67 of the 79 gateway events. If your bot calls a route the kit doesn't model, the test fails and names the route. A covered route can still lack a [field](#fields): when your bot sends one, the test fails and names the field.

Only calls a test makes through discord.js count. A route the kit answers but no test calls is listed here as missing. Another 15 routes need a user or OAuth2 token, which a bot doesn't have, so they're left out of the 213.

## By area

- **Paid apps.** A test can't give a member or a server a purchase, so `interaction.entitlements` is always empty. The routes are covered, the entitlement and subscription events aren't.
- **Server integrations** such as Twitch and YouTube: their events.
- **Lists Discord fills in.** Sticker packs. The kit would have to make up their contents. The bot can send Discord's own stickers, but not fetch one with `client.fetchSticker(id)`.
- **App identities.** Application identities and activity instances.
- **Also:** group DM members, message search, invite target users, GitHub- and Slack-compatible webhooks, the soundboard sounds update event, `CHANNEL_INFO` and `RATE_LIMITED`.
- The welcome messages and boost messages Discord itself posts in the system channel.
- discord.js partials.

## Fields

Named as in Discord's API, which is how the failure prints them: `a message's shared_client_theme`.

### On a message

The test fails when the bot:

- sends a voice message or a `shared_client_theme`
- adds a poll to a message by editing it, unless it's the first edit of a deferred reply, or changes a poll
- puts a poll or a reply on a forum post's first message

A message the bot reads lacks these, and the test doesn't fail:

- an image's width, height and placeholder, and an embed's `type`
- the embed Discord adds for a link in the text
- `position` in a thread, and the deprecated `stickers` (`sticker_items` is there)
- a user's flags, banner, colors, decorations and server tag

### On other requests

Any field that isn't listed fails the test.

| Request                   | Fields the kit reads                                                                                                                                                                                                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Edit the app              | `description`, `icon`                                                                                                                                                                                                                                                                                                          |
| Edit the bot's account    | `username`, `avatar`                                                                                                                                                                                                                                                                                                           |
| Edit the bot's own member | `nick`, `avatar`, `banner`, `bio`                                                                                                                                                                                                                                                                                              |
| Edit a member             | All but `flags`                                                                                                                                                                                                                                                                                                                |
| Bulk ban                  | `user_ids`                                                                                                                                                                                                                                                                                                                     |
| Edit a server             | `name`, `description`, `icon`, `preferred_locale`, `verification_level`, `default_message_notifications`, `explicit_content_filter`, `afk_channel_id`, `afk_timeout`, `system_channel_id`, `system_channel_flags`, `rules_channel_id`, `public_updates_channel_id`, `safety_alerts_channel_id`, `premium_progress_bar_enabled` |
| Create a channel          | `name`, `type` (text, voice, stage, forum or category), `topic`, `nsfw`, `rate_limit_per_user`, `user_limit`, `bitrate`, `rtc_region`, `video_quality_mode`, `position`, `parent_id`, `permission_overwrites`                                                                                                                  |
| Create a forum            | Also `available_tags`, `default_reaction_emoji`, `default_sort_order`, `default_forum_layout`, `default_thread_rate_limit_per_user`, `default_auto_archive_duration`                                                                                                                                                           |
| Edit a channel            | The same but `type`, and `lock_permissions`. A forum takes `flags` too, to require a tag                                                                                                                                                                                                                                       |
| Edit a thread             | `name`, `archived`, `locked`, `auto_archive_duration`, `applied_tags`, `rate_limit_per_user`, `invitable`, and `flags` to pin a post                                                                                                                                                                                           |
| Create or edit a role     | `name`, `permissions`, `colors`, `hoist`, `mentionable`                                                                                                                                                                                                                                                                        |
| Create an invite          | `max_age`, `max_uses`, `temporary`, `unique`                                                                                                                                                                                                                                                                                   |
| Create or edit a webhook  | `name`, `avatar`, and `channel_id` in an edit                                                                                                                                                                                                                                                                                  |
| Create a scheduled event  | All but `recurrence_rule`                                                                                                                                                                                                                                                                                                      |
| Edit a scheduled event    | `name`, `description`, `status`, `scheduled_start_time`, `scheduled_end_time`, `entity_metadata`, `privacy_level`, `image`                                                                                                                                                                                                     |

Some values aren't covered either, such as a stage's scheduled event. [Discord rules the kit enforces](/reference/discord-rules/) names them by area, as unmodelled requests.

## Every route and event

Each `:` stands for an id or a token.

### REST routes (16)

- `DELETE /channels/:/recipients/:`
- `GET /applications/:/activity-instances/:`
- `GET /applications/:/application-identities/:/:`
- `GET /applications/:/users/:/identities/:/profile`
- `GET /guilds/:/messages/search`
- `GET /invites/:/target-users`
- `GET /invites/:/target-users/job-status`
- `GET /sticker-packs`
- `GET /sticker-packs/:`
- `GET /users/:/application-identities/:`
- `PATCH /applications/:/users/:/identities/:/profile`
- `POST /users/:/application-identities/:/:/:/delete`
- `POST /webhooks/:/:/github`
- `POST /webhooks/:/:/slack`
- `PUT /channels/:/recipients/:`
- `PUT /invites/:/target-users`

### Gateway events (13)

- `CHANNEL_INFO`
- `ENTITLEMENT_CREATE`
- `ENTITLEMENT_DELETE`
- `ENTITLEMENT_UPDATE`
- `GUILD_INTEGRATIONS_UPDATE`
- `GUILD_SOUNDBOARD_SOUNDS_UPDATE`
- `INTEGRATION_CREATE`
- `INTEGRATION_DELETE`
- `INTEGRATION_UPDATE`
- `RATE_LIMITED`
- `SUBSCRIPTION_CREATE`
- `SUBSCRIPTION_DELETE`
- `SUBSCRIPTION_UPDATE`
