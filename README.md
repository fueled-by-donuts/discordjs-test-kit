<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/fueled-by-donuts/discordjs-test-kit/main/docs/img/logo-dark.svg">
    <img alt="discordjs-test-kit" src="https://raw.githubusercontent.com/fueled-by-donuts/discordjs-test-kit/main/docs/img/logo-light.svg" width="436">
  </picture>
</h1>

Test your discord.js bot the way people use it. Your tests run its commands, press its buttons and read its replies on a fake Discord that runs on your machine, so you don't need a bot token or a test server.

```ts
import { createDiscord } from "discordjs-test-kit";
import { expect, it } from "vitest";
import { commands, createBot } from "./bot";

it("DMs the player you challenge", async () => {
  // Arrange
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const channel = discord.textChannel(server, "challenges");
  const alice = discord.member(server, "Alice");
  const bob = discord.member(server, "Bob");
  await discord.start(createBot(discord.clientOptions), { commands });

  // Act
  const reply = await alice.runCommand(channel, "challenge", { opponent: bob });

  // Assert
  expect(reply.content).toBe("Challenge sent to Bob.");
  const dm = await discord.waitForDM(bob, "challenged you");
  expect(dm.content).toBe("Alice challenged you.");
});
```

Your bot needs one change: pass `discord.clientOptions` to its `new Client(...)`. The bot here is [`examples/challenge/bot.ts`](examples/challenge/bot.ts), and this test runs as [`test/docs/readme.test.ts`](test/docs/readme.test.ts).

## Install

```sh
npm install --save-dev discordjs-test-kit
```

It's free and open source, under the MIT license.

Needs `discord.js` 14.26.4 or later, `vitest` 4.1.2+ or 5, and Node 22, 24 or 26.

Vitest 5 needs Node 22.12 or later. On an older Node 22, use Vitest 4.1 with Vite 6: `npm install --save-dev vitest@4.1 vite@6`.

## Start with an agent

The package ships a skill for coding agents. Paste this into Claude Code, or any coding agent, at the root of your bot's repo:

```text
Add tests for this discord.js bot with discordjs-test-kit.
1. Install it: npm install --save-dev discordjs-test-kit vitest
2. Read node_modules/discordjs-test-kit/skills/discordjs-test-kit/SKILL.md and follow it.
3. Make the bot's Client accept client options, as the skill shows.
4. Write one test per thing a user does with the bot: each slash command, button and message
   flow, acting as members and asserting what they see.
5. Run the tests. If one fails with "unhandled requests", the kit doesn't support that Discord
   route or field yet: tell me which, and don't stub it. If one fails on the bot's behaviour,
   show me.
```

To keep the skill loaded in later sessions: `npm i -D skills-npm && npx skills-npm setup`.

## Bugs it catches

Break [the bot](examples/challenge/bot.ts), and the test above tells you what went wrong:

| Bug                                              | What the test says                                                                             |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| The command is registered as `/challenge-player` | `/challenge isn't registered. Registered: /challenge-player`                                   |
| The option is registered as `player`             | `/challenge has no option "opponent". It has: player`                                          |
| The bot looks for `"Challenge"`, with a capital  | `the bot didn't answer within 3s, so Discord shows the user "The application did not respond"` |

A unit test with a mocked interaction passes with all three bugs in place, because it calls your function directly and never goes through Discord:

```ts
import type { ChatInputCommandInteraction } from "discord.js";
import { expect, it, vi } from "vitest";
import { executeChallenge } from "./bot";

it("DMs the player you challenge", async () => {
  // Arrange
  const bob = { displayName: "Bob", send: vi.fn() };
  const interaction = {
    user: { displayName: "Alice" },
    options: { getUser: () => bob },
    reply: vi.fn(),
  } as unknown as ChatInputCommandInteraction;

  // Act
  await executeChallenge(interaction);

  // Assert
  expect(interaction.reply).toHaveBeenCalledWith("Challenge sent to Bob.");
  expect(bob.send).toHaveBeenCalledWith("Alice challenged you.");
});
```

## Clicks and selects wait for the bot

Many bots send a message first and start listening for its buttons just after. So before a member runs a command, clicks or picks, the kit waits until the bot has been quiet for 100ms.

40 clicks spend 4 seconds waiting. To go faster, lower the wait: `createDiscord({ quietTimeMs: 20 })`. If you set it too low, a click arrives before the bot listens, and the test fails with "The application did not respond".

If your app hasn't turned on a privileged intent in the Developer Portal, say so: `createDiscord({ privilegedIntents: [GatewayIntentBits.GuildMembers] })`. Without Message Content, the messages your bot reads, including the ones it fetches, arrive without their text, as on Discord.

## When a test fails

It prints what members did, what the bot was sent, and what the bot asked Discord, with the answers:

```
  0.056  mod      runCommand(#general, "ban", { member: alice })
  0.159  event    interactionCreate /ban from mod in #general
  0.162  bot      PUT /guilds/My Server/bans/alice → 403 50013 Missing Permissions
  0.163  crash    DiscordAPIError[50013]: Missing Permissions (src/ban.ts:14:22)
```

A crash fails the test even if the bot logged it and went on. [When a test fails](https://discordjs-test-kit.pages.dev/concepts/failed-tests/) says what counts as one, and how a test expects it.

## Without a permission

```sh
npx discordjs-test-kit check-permissions
```

Runs your tests once without each permission they give the bot, and reports where it then crashes or leaves a member without an answer. See [Check permissions](https://discordjs-test-kit.pages.dev/check-permissions/).

## When Discord fails

```sh
npx discordjs-test-kit check-failures
```

Runs your tests once for each kind of request your bot sends, with Discord failing that one, and reports the same two things. See [Check failures](https://discordjs-test-kit.pages.dev/check-failures/).

## Discord API coverage

The share of Discord's API the kit's tests reach, counting the REST routes a bot can call and the gateway events. If your bot calls a route, or sends a field, the kit doesn't support, the test fails and names it. [What's missing](https://discordjs-test-kit.pages.dev/reference/missing/) lists the rest.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/coverage-dark.svg">
  <img alt="REST routes: 205 of 226, 91%. Gateway events: 76 of 79, 96%." src="docs/img/coverage-light.svg">
</picture>

## Updating

A new minor version can fail a test that passed, when the kit learns that Discord refuses something your bot does. The [changelog](CHANGELOG.md) lists each one under "May fail tests that passed". Patch versions aren't meant to.

To get patches only, install with a tilde: `"discordjs-test-kit": "~0.13.0"`.

## Docs

The docs are at [discordjs-test-kit.pages.dev](https://discordjs-test-kit.pages.dev/), and [llms.txt](https://discordjs-test-kit.pages.dev/llms.txt) lists every page as Markdown for agents.

- [Quickstart](https://discordjs-test-kit.pages.dev/quickstart/): the first test, step by step
- [Every action](https://discordjs-test-kit.pages.dev/reference/actions/) a test can take, with what it returns
- [Discord rules the kit enforces](https://discordjs-test-kit.pages.dev/reference/discord-rules/), by area
- [What's missing](https://discordjs-test-kit.pages.dev/reference/missing/) from Discord's API: areas, fields, and every route and event
- [When a test fails](https://discordjs-test-kit.pages.dev/concepts/failed-tests/): crashes, and the log a failed test prints
- [Check permissions](https://discordjs-test-kit.pages.dev/check-permissions/): your tests without each permission the bot has
- [Check failures](https://discordjs-test-kit.pages.dev/check-failures/): your tests with Discord failing each kind of request
- [Discord failing](https://discordjs-test-kit.pages.dev/recipes/discord-failing/): 5xx, rate limits, lost sessions
- [Several shards](https://discordjs-test-kit.pages.dev/recipes/several-shards/): test a sharded bot, with servers on the shards you pick
- [Testing guide](skills/discordjs-test-kit/SKILL.md): the skill agents read
