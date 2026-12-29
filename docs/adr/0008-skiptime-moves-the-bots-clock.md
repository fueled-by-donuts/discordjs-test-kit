---
status: accepted
---

# `skipTime` moves the bot's clock

Asked for by JP 2026-12-29. Settles the "Time" open question in `VISION.md` for the bot's own clock.

**The problem.** `skipTime` only ended discord.js collectors. A cooldown on `Date.now()`, a reminder on `setTimeout`, a loop or a scheduled job could only be tested by waiting for real, or by faking timers, which never reach the `setTimeout` discord.js took from `node:timers`.

**The decision.** `skipTime(ms)` moves `Date` and the bot's timers together. ADR 0007 rejected fake timers because they change the bot's own `setTimeout`s. That still holds: until a test calls `skipTime`, the bot runs on Node's own timers and the native `Date`, and the kit only takes notes. A skip moves the timers because the test asked, and Node still fires them, so async context, `refresh()` and interval re-arming are Node's own.

How it works (`src/internal/clock.ts`):

- Each Node timer is a `Timeout`, whose constructor starts by assigning `_idleTimeout`. A setter on the prototype sees every one, however the bot got hold of `setTimeout`.
- The file that called `setTimeout`, read from the stack, says whose timer it is. The kit, the test runner, connections, database drivers and discord.js outside its `Collector` keep real time: fired early, a heartbeat or a connection timeout is a failure the bot never had. A package the list doesn't name moves, as schedulers must.
- During a skip, the bot's timers are set aside and fired one by one in due order. The clock holds at the next due time while the kit waits for the bot to go quiet, so a timer reads when it was due.
- A timer that left nothing under way, as `async_hooks` tells during a skip, isn't waited for: it only counted or set the next. That makes a day of a one-second loop affordable (1.3 seconds of CPU).
- After the others, the kit waits for the bot to go quiet. It learns of a request when undici announces it (`undici:request:create`), before it arrives. Work it can't see, such as a query, gets 100ms after the first such timer and 100/n after the nth. If the bot turns out to do such work, it gets three times as long as it took, for 2 seconds in all.
- 100,000 firings at most, checked against the running intervals before anything fires.
- When a test ends, its bot's timers are forgotten: that bot is logged out, and a later test's skip would run them.
- An interaction's 3-second deadline and 15-minute token follow the bot's clock. So do the times in a failed test's log.

**Considered.**

- An `async_hooks` init hook. It sees the same timers. On Node 22 it is also called for every promise (`trackPromises: false` came later), which a bot heavy on promises would pay for. On the kit's own suite both cost the same.
- Wrapping the globals and `node:timers`. It misses a module that took `setTimeout` before the kit loaded, discord.js first.
- Vitest's fake timers. They miss those too, and move connections' timers with the bot's.

## Consequences

- Measured on the kit's own suite, 4 runs per tree, CPU time: +2% on Node 22, +3% on 24, -1% on 26, about what runs of the same tree differ by. Each timer costs one stack read.
- It relies on private fields of `Timeout`, the same in Node 22, 24 and 26. CI runs all three; a Node that changes them fails the `skipTime` tests.
- A bot bundled into one file, discord.js included, hides whose timer is whose: discord.js's own then move too.
- The clock is the process's, so `test.concurrent` tests that skip time would move each other's.
- Checked by hand with node-cron 3 and 4, croner, cron and node-schedule: a daily job runs once a day skipped. node-cron 3 ticks every second, so a skip covers a day of it, not a week.
- `performance.now()`, `Temporal` and a reference to `Date` the bot kept from before the skip don't move.
