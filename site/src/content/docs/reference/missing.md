---
title: What's missing
description: The routes, events and fields of Discord's API the kit doesn't cover yet.
---

The kit's tests reach 205 of the 226 REST routes a bot can call, and 76 of the 79 gateway events. If your bot calls a route the kit doesn't support, the test fails and names the route. A covered route can still lack a [field](#fields): when your bot sends one, the test fails and names the field.

Only calls a test makes through discord.js count. A route the kit answers but no test calls is listed here as missing. Another 22 routes need a user or OAuth2 token, which a bot doesn't have, so they're left out of the 226.

## By area

- **App identities.** Discord lists these routes without documenting them.
- **Group DM members.** Adding one needs an OAuth2 token from the user, which a test's members don't give.
- **Lobbies,** which games built with the Discord Social SDK use.
- **Changing who an invite is for one person at a time.** Replacing the whole list is covered.
- **GitHub-compatible webhooks.** Slack-compatible ones are covered.
- **Server integrations** such as Twitch and YouTube, and removing an integration. Other bots' integrations are covered.
- **Three events:** Discord's docs don't say what makes it send them in a way a test could cause.
- **Activities.** No member can launch one, so `GET /applications/:/activity-instances/:` always answers that it doesn't exist.
- The welcome messages and boost messages Discord itself posts in the system channel.
- `interaction.sendPremiumRequired()`, which Discord replaced with [premium buttons](https://docs.discord.com/developers/components/reference#button).
- discord.js partials.

## Fields

Named as in Discord's API, which is how the failure prints them: `a message's shared_client_theme`.

### On a message

The test fails when the bot:

- sends a voice message or a `shared_client_theme`
- puts a poll beside a text in a forum post's first message

A message the bot reads lacks these, and the test doesn't fail:

- an image's width, height and placeholder, and an embed's `type`
- the embed Discord adds for a link in the text
- `position` in a thread, and the deprecated `stickers` (`sticker_items` is there)
- a user's flags, banner, colors, decorations and server tag

### On other requests

Any field that isn't listed fails the test.

| Request                   | Fields the kit reads                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Edit the app              | `description`, `icon`, `tags`, `install_params`, `custom_install_url`                                                                                                                                                                                                                                                                                                                                    |
| Edit the bot's account    | `username`, `avatar`, `banner`                                                                                                                                                                                                                                                                                                                                                                           |
| Edit the bot's own member | `nick`, `avatar`, `banner`, `bio`                                                                                                                                                                                                                                                                                                                                                                        |
| Edit a member             | All, and only `BypassesVerification` of its `flags`                                                                                                                                                                                                                                                                                                                                                      |
| Bulk ban                  | `user_ids`                                                                                                                                                                                                                                                                                                                                                                                               |
| Edit a server             | `name`, `description`, `icon`, `preferred_locale`, `verification_level`, `default_message_notifications`, `explicit_content_filter`, `afk_channel_id`, `afk_timeout`, `system_channel_id`, `system_channel_flags`, `rules_channel_id`, `public_updates_channel_id`, `safety_alerts_channel_id`, `premium_progress_bar_enabled`, `banner`, `splash`, and `features` to pause invites or turn Community on |
| Create a channel          | `name`, `type` (text, voice, stage, announcement, forum, media or category), `topic`, `nsfw`, `rate_limit_per_user`, `user_limit`, `bitrate`, `rtc_region`, `video_quality_mode`, `position`, `parent_id`, `permission_overwrites`, `flags`                                                                                                                                                              |
| Create a forum            | Also `available_tags`, `default_reaction_emoji`, `default_sort_order`, `default_forum_layout`, `default_thread_rate_limit_per_user`, `default_auto_archive_duration`                                                                                                                                                                                                                                     |
| Edit a channel            | The same, and `lock_permissions`. `type` only between text and announcement                                                                                                                                                                                                                                                                                                                              |
| Edit a thread             | `name`, `archived`, `locked`, `auto_archive_duration`, `applied_tags`, `rate_limit_per_user`, `invitable`, and `flags` to pin a post                                                                                                                                                                                                                                                                     |
| Create or edit a role     | `name`, `permissions`, `colors`, `hoist`, `mentionable`, `icon`, `unicode_emoji`                                                                                                                                                                                                                                                                                                                         |
| Create an invite          | `max_age`, `max_uses`, `temporary`, `unique`, `role_ids`                                                                                                                                                                                                                                                                                                                                                 |
| Create or edit a webhook  | `name`, `avatar`, and `channel_id` in an edit                                                                                                                                                                                                                                                                                                                                                            |
| Create a scheduled event  | All                                                                                                                                                                                                                                                                                                                                                                                                      |
| Edit a scheduled event    | All                                                                                                                                                                                                                                                                                                                                                                                                      |

Some values aren't covered either, such as turning Community off. [Discord rules the kit enforces](/reference/discord-rules/) names them by area, as "not supported".

A search for messages doesn't take `embed_type` or `embed_provider`, and doesn't sort by relevance.

## Every route and event

Each `:` stands for an id or a token.

### REST routes (21)

- `DELETE /channels/:/recipients/:`
- `DELETE /invites/:/target-users/:`
- `DELETE /lobbies/:`
- `DELETE /lobbies/:/members/:`
- `GET /applications/:/application-identities/:/:`
- `GET /applications/:/users/:/identities/:/profile`
- `GET /lobbies/:`
- `GET /users/:/application-identities/:`
- `PATCH /applications/:/users/:/identities/:/profile`
- `PATCH /lobbies/:`
- `POST /invites/:/target-users/bulk-add`
- `POST /invites/:/target-users/bulk-delete`
- `POST /lobbies`
- `POST /lobbies/:/members/:/invites`
- `POST /lobbies/:/members/bulk`
- `POST /users/:/application-identities/:/:/:/delete`
- `POST /webhooks/:/:/github`
- `PUT /channels/:/recipients/:`
- `PUT /invites/:/target-users/:`
- `PUT /lobbies/:/members/:`
- `PUT /lobbies/:/messages/:/moderation-metadata`

### Gateway events (3)

- `GUILD_SOUNDBOARD_SOUNDS_UPDATE`
- `INTEGRATION_UPDATE`
- `SUBSCRIPTION_DELETE`
