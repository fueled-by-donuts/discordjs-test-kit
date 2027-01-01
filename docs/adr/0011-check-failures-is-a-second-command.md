---
status: proposed
---

# The Failure Check Is a Second Command

Proposed 2026-12-31. The command is public, so it waits for JP's yes.

**The problem.** A suite runs with Discord answering everything, so it never shows what the bot does when
Discord fails a request. `answerWith` tests one failure the author thought of. Replaying passing tests with
each remote call failing finds the others (`docs/research/testing/context.md`, section 1).

**The decision.** `discordjs-test-kit check-failures [vitest arguments]` runs the suite once as it is, then
once per Route the bot used, with that Route failing. It shares the Permission check's runs, records, report
and exit codes (ADR 0009).

- In a run, the first request to the Route after each of the test's actions gets a 500, and so do
  discord.js's retries of it (`handleErrors` in `@discordjs/rest` sends a 5xx again, 3 times by default).
  Every other request is answered, so a bot that tells the member gets to.
- A problem is reported only when a request failed since the action it follows from. What an earlier
  failure left undone breaks later actions too, and says nothing new.
- An unanswered member isn't reported when the failed request was an interaction's answer.
- An error that reaches a listener of the bot's isn't a crash here, unlike in a test: the bot goes on
  running. `client.on("error")` and `uncaughtException` keep it up after an error in an event listener,
  `unhandledRejection` only after a promise nobody awaited.
- Requests before the first action, and those under `/applications/`, don't fail. A bot that can't start
  is restarted by its host.
- A Route the test overrides doesn't fail: the test says what it answers.

## What it found

Run on 23 open-source bots whose suites were written for trying the kit, it reported 52 problems in 11 of
them and none in the other 12. Each report was checked by reading the bot's source: 48 are real, 4 are false.

- The real ones are mostly a `send` or `reply` nobody awaited, which stops the bot, and a handler that logs
  the error and never tells the member.
- Three of the false ones come from a bot whose `uncaughtException` listener is in an entry file its tests
  don't load. The fourth is a member joining a server where the setup had failed earlier in the run.
- A bot took from 19 seconds to 27 minutes, 2 minutes at the median, with three bots checked at a time. The
  27 minutes are 30 Routes on a suite that takes about 50 seconds.

The first version reported every problem of a failing run. Most of its reports repeated an earlier failure,
which is why only what follows a failure in the same action counts.

## Considered Options

**An option of `check-permissions`.** Rejected: its arguments all go to vitest, and its name would say the
wrong thing.

**Every request on its own run.** Rejected: a run per request instead of per Route, for a suite that sends
hundreds.

**Every request to the Route failing.** Rejected: a bot that answers "something went wrong" with the same
Route would look silent.

**A closed connection instead of a 500.** discord.js doesn't send it again and the bot gets the error, so
what the bot does next is the same. Its error is raised in the socket, so the report couldn't name the bot's
line.

**Discord applying the request and its answer getting lost.** Left out. discord.js sends a reset or
timed-out request again whatever its method (`shouldRetry`), and Discord returns the first message instead of
a second one only when the request has a `nonce` and `enforce_nonce` (Discord's docs, Create Message).
discord.js sets those only when the bot asks it to (`enforceNonce`). So the message is posted twice whatever the
bot's code does, and every bot would get the same report.

## Consequences

- The command's name, arguments and exit codes are under semver, like `check-permissions`.
- A run costs one suite per Route the bot uses.
- A bot that registers its process-wide error listeners in a file its tests don't load is reported as
  crashing where it would log and go on.
