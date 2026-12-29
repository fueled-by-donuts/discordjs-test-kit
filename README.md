# discordjs-test-kit

A fake Discord your discord.js bot logs in to, so a test runs the bot as it ships. It refuses what Discord refuses, and a request it doesn't know fails the test.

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

The one change a bot needs: spread `discord.clientOptions` into its `new Client(...)`. The bot is [`examples/challenge/bot.ts`](examples/challenge/bot.ts), and this test runs as [`test/docs/readme.test.ts`](test/docs/readme.test.ts).

## Install

```sh
npm install --save-dev discordjs-test-kit
```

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
5. Run the tests. If one fails with "unhandled requests", the kit doesn't model that Discord
   route or field yet: tell me which, and don't stub it. If one fails on the bot's behaviour,
   show me.
```

To keep the skill loaded in later sessions: `npm i -D skills-npm && npx skills-npm setup`.

## Compared with hand-rolled fakes

The same test with a hand-rolled fake, as most bots test their commands today:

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

It calls the handler directly with a hand-built interaction, so the command is never registered or routed.

### Bugs the fakes miss

Each bug was planted in [`examples/challenge/bot.ts`](examples/challenge/bot.ts), then both tests were run. The fakes test passed every time.

| Planted bug                                      | Kit test fails with                                                                            |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| The command is registered as `/challenge-player` | `/challenge isn't registered. Registered: /challenge-player`                                   |
| The option is registered as `player`             | `/challenge has no option "opponent". It has: player`                                          |
| The handler checks for `"Challenge"`, capital C  | `the bot didn't answer within 3s, so Discord shows the user "The application did not respond"` |

## Clicks and selects wait for the bot

Before a member runs a command, clicks a button or picks from a select, the kit waits until the bot has been quiet for 100ms, so a bot that starts listening for the click just after replying hears it. A test that clicks 40 times spends 4 seconds waiting. If your bot does nothing between sending a message and listening for its buttons, lower the wait: `createDiscord({ quietTimeMs: 20 })`. Set it too low and a click lands before the bot listens: the test fails with "The application did not respond", though the bot works on Discord. This wait counts only time your test could run, so a busy machine that pauses the test doesn't make the kit click too early. Discord's 3-second deadline for answering an interaction stays real time, as on Discord.

If your app hasn't turned on a privileged intent in the Developer Portal, say so: `createDiscord({ privilegedIntents: [GatewayIntentBits.GuildMembers] })`. Without Message Content, the messages your bot reads, including the ones it fetches, arrive without their text, as on Discord.

## When a test fails

It prints what members did, what the bot was sent, and what the bot asked Discord, with the answers:

```
  0.056  mod      runCommand(#general, "ban", { member: alice })
  0.159  event    interactionCreate /ban from mod in #general
  0.162  bot      PUT /guilds/My Server/bans/alice → 403 50013 Missing Permissions
  0.163  crash    DiscordAPIError[50013]: Missing Permissions (src/ban.ts:14:22)
```

A crash fails the test even if the bot logged it and went on. [When a test fails](site/src/content/docs/concepts/failed-tests.mdx) says what counts as one, and how a test expects it.

## Without a permission

```sh
npx discordjs-test-kit check-permissions
```

Runs your tests once without each permission they give the bot, and reports where it then crashes or leaves a member without an answer. See [Check permissions](site/src/content/docs/check-permissions.mdx).

## Discord API coverage

The share of Discord's API the kit's tests reach at each release, counting the REST routes a bot can call and the gateway events. If your bot calls a route, or sends a field, the kit doesn't model, the test fails and names it. [What's missing](site/src/content/docs/reference/missing.md) lists the rest.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/coverage-dark.svg">
  <img alt="Coverage by release. REST routes: 93 of 213 at 0.1.0, 155 at 0.4.0, 165 at 0.6.0, 197 at 0.7.0. Gateway events: 51 of 79 at 0.1.0, 63 at 0.4.0, 64 at 0.6.0, 66 at 0.7.0." src="docs/img/coverage-light.svg">
</picture>

## Docs

- [Every action](site/src/content/docs/reference/actions.md) a test can take, with what it returns
- [Discord rules the kit enforces](site/src/content/docs/reference/discord-rules.md), by area
- [What's missing](site/src/content/docs/reference/missing.md) from Discord's API: areas, fields, and every route and event
- [When a test fails](site/src/content/docs/concepts/failed-tests.mdx): crashes, and the log a failed test prints
- [Check permissions](site/src/content/docs/check-permissions.mdx): your tests without each permission the bot has
- [Discord failing](site/src/content/docs/recipes/discord-failing.mdx): 5xx, rate limits, lost sessions
- [Several shards](site/src/content/docs/recipes/several-shards.mdx): test a sharded bot, with servers on the shards you pick
- [Testing guide](skills/discordjs-test-kit/SKILL.md): the skill agents read
