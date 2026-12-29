---
status: accepted
---

# The Permission Check Is a Command Next to the Facade

Decided 2026-12-29, for JP's request to find what a bot does when it lacks a permission.

**The problem.** A suite gives the bot the permissions its flows need, so it never shows what the bot does without one. Testing that by hand is a second test per flow and per permission. ADR 0005 makes `src/index.ts` the only public API, and a test can't rerun its own suite from there.

**The decision.** The package gets one command, `discordjs-test-kit check-permissions [vitest arguments]`. It spawns the project's own vitest, first with every permission, then once per permission the tests grant the bot, with that one withheld. `src/index.ts` stays the only import.

- The command and the kit in each test talk through two environment variables and a folder: which permission to withhold, and where each test writes its record. Both are internal and can change in any release.
- The permission is gone from the Model, not only refused by Routes: it's out of the bot's role, and denied to the bot in every channel where it would still hold it. What discord.js computes for a channel agrees with what the Mock refuses. One that @everyone holds stays in the bot's server-wide permissions, since members keep it.
- A test that leaves no record, because its process died, is reported as not checked, never as fine.
- The verdict comes from the Journal and the Interaction runs, never from the tests' results: in those runs an assertion fails because the bot did the right thing and refused.
- A problem is a crash, or an interaction whose member got no answer. A message nobody answered isn't one: Discord shows nothing there, so the kit can't tell it from a bot that has nothing to say.

## Considered Options

**A vitest reporter or a plugin.** Rejected: it needs a change to the project's config, and one run can't rerun itself with another permission withheld on every version the peer range allows.

**A `describe.each`-like helper in the facade.** Rejected: the test author would write which permissions to try, and the point is to find the ones they didn't think of.

**Only the permissions each test was seen to need.** Rejected: a bot also checks permissions in its own cache, with `permissionsFor`, which sends nothing the Mock could see.

## Consequences

- The command's name, its arguments and its exit codes (0 fine, 1 problems, 2 couldn't run) are under semver, like the facade.
- A run costs one suite per permission. A bot tested as Administrator costs about 45.
- `discord.js` and `vitest` stay peer dependencies: the command resolves vitest from the folder it runs in.
