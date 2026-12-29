/* oxlint-disable no-underscore-dangle -- the fields of Node's own Timeout */
/**
 * The bot's clock: what `skipTime` moves. `Date` shifts, and the bot's timers fire as they come due.
 *
 * Every timer in Node is a `Timeout` (lib/internal/timers.js), whichever `setTimeout` made it: the
 * global, `node:timers`, which discord.js takes when it loads, or `node:timers/promises`. Its
 * constructor starts by assigning `this._idleTimeout`, so a setter on the prototype sees each one,
 * and the stack says who asked for it. An `async_hooks` init hook would see them too, but on Node 22
 * it also instruments every promise.
 *
 * Until a test skips time this only takes notes. `skip` sets the bot's timers aside, then fires each
 * at its time through Node, so a callback keeps its async context and an interval re-arms itself.
 */
import { createHook } from "node:async_hooks";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import { wall } from "./runnable-clock.js";

/** The fields of Node's `Timeout` this relies on, the same in Node 22, 24 and 26. */
interface Timeout {
  /** Its delay. Node files the timer under it when it (re)starts, and reads it again only then. */
  _idleTimeout: number;
  /** When it last (re)started, on the event loop's clock. */
  _idleStart: number;
  _repeat: number | null;
  /** Fired or cleared. */
  _destroyed: boolean;
  /** Restarts it for `_idleTimeout`. */
  refresh(): void;
}
interface Watched {
  /** The file that set it. */
  file: string;
  /** When it comes due on the bot's clock, unless it restarted: an interval that fired, or `refresh()`. */
  due: number;
  /** When it started, on the wall's. */
  start: number;
  /** Set during a test, by the bot it started. */
  ofTest: boolean;
}
interface Clock {
  /** The bot's timers, and those that fired since the last sweep. */
  timers: Map<Timeout, Watched>;
  sweepAt: number;
  /** The clock read `base` when the wall read `baseWall`. It has run since, up to `limit`. */
  base: number;
  baseWall: number;
  /** While time is skipped, the clock waits for the next timer due rather than run past it. */
  limit: number;
  /** Whether a timer left something under way that Node will come back to, such as a query. */
  startedWork: boolean;
  /** Whether a test has a Mock open. */
  inTest: boolean;
  /** Bumped when the test ends, so a skip it left behind stops. */
  test: number;
  turn: Promise<unknown>;
}

/**
 * The most timers one skip fires, so it can't hold a test for ever. A day of a loop that runs every second
 * (86,400) fits: node-cron 3 waits for its jobs that way.
 */
const MAX_FIRINGS = 100_000;
const LONGEST_MS = 2 ** 31 - 1;
/** The `_idleStart` of a timer set aside, until the bot restarts it. */
const PARKED = -1;
/** How many timers to follow before forgetting those that fired; until then a `refresh()` can bring one back. */
const SWEEP_AT = 200;

// Packages whose timers keep real time. They wait on real connections: fired early, a heartbeat or a
// connection timeout is a failure the bot never had. A name ending in / is a whole scope.
const REAL_TIME = new Set([
  "discordjs-test-kit",
  // the test runner
  ...["vitest", "@vitest/", "vite", "vite-node", "tinypool", "birpc"],
  // Discord and HTTP connections
  ...["ws", "undici", "@discordjs/", "node-fetch", "got", "axios", "ky"],
  ...["superagent", "agentkeepalive", "@szmarczak/", "@grpc/"],
  ...["socket.io-client", "engine.io-client"],
  // databases, caches and queues
  ...["mongodb", "mongoose", "pg", "pg-pool", "postgres", "mysql", "mysql2"],
  ...["mariadb", "ioredis", "redis", "@redis/", "prisma", "@prisma/"],
  ...[".prisma", "mssql", "tedious", "tarn", "generic-pool", "knex"],
  ...["sequelize", "sequelize-pool", "typeorm", "sqlite3", "@libsql/"],
  ...["@neondatabase/", "@planetscale/", "@supabase/", "@firebase/"],
  ...["firebase-admin", "@google-cloud/", "google-gax", "cassandra-driver"],
  ...["@aws-sdk/", "@smithy/"],
  ...["memcached", "memjs", "bull", "bullmq", "bee-queue", "kafkajs"],
  ...["amqplib", "mqtt", "@elastic/"],
  // monitoring
  ...["@sentry/", "@opentelemetry/", "dd-trace", "posthog-node"],
]);

const KIT = dirname(dirname(fileURLToPath(import.meta.url))).replaceAll(
  "\\",
  "/",
);
/** The files of Node a bot's own call goes through. Any other means Node set the timer, for a socket say. */
const NODE_TIMERS = /^node:(internal\/)?timers(\/promises)?$/;

const verdicts = new Map<string, boolean>();
/** Whether timers set by `file` are the bot's. */
function isBots(file: string): boolean {
  let verdict = verdicts.get(file);
  if (verdict === undefined) {
    const path = file
      .replace(/^file:\/\/(\/(?=[A-Z]:))?/i, "")
      .replaceAll("\\", "/");
    const [, scope = "", name] =
      /.*\/node_modules\/(?:(@[^/]+\/))?([^/]+)/.exec(path) ?? [];
    if (name === "discord.js" && !scope)
      // The rest of discord.js waits on Discord, or sweeps its caches.
      verdict = path.endsWith("/structures/interfaces/Collector.js");
    else if (name)
      verdict = !REAL_TIME.has(scope) && !REAL_TIME.has(`${scope}${name}`);
    else verdict = !path.startsWith(`${KIT}/`);
    verdicts.set(file, verdict);
  }
  return verdict;
}

/** The file that is setting a timer, or undefined when it's Node itself. */
function settingFile(): string | undefined {
  const { prepareStackTrace, stackTraceLimit } = Error;
  Error.stackTraceLimit = 10;
  Error.prepareStackTrace = (_, sites) => sites;
  const sites = new Error().stack as unknown as NodeJS.CallSite[];
  Error.prepareStackTrace = prepareStackTrace;
  Error.stackTraceLimit = stackTraceLimit;
  // The first two are this function and the setter.
  for (const site of sites.slice(2)) {
    const file = site.getFileName();
    if (!file || NODE_TIMERS.test(file)) continue;
    return file.startsWith("node:") ? undefined : file;
  }
  return "unknown";
}

const newTimeout = (fn = () => {}) =>
  wall.setTimeout(fn, 1) as unknown as Timeout;

// One clock per process: Vitest may evaluate this module again for each test file, while the bot's
// modules and Node's timers stay loaded.
const KEY = Symbol.for("discordjs-test-kit.clock");
const probe = newTimeout();
const proto = Object.getPrototypeOf(probe) as { [KEY]?: Clock };
wall.clearTimeout(probe as never);
/** What to add to a Timeout's `_idleStart` to read it on the wall clock, to within a millisecond. */
const loopStart = wall.now() - probe._idleStart;
const clock = (proto[KEY] ??= watchTimers());

function watchTimers(): Clock {
  const watching: Clock = {
    timers: new Map(),
    sweepAt: SWEEP_AT,
    base: 0,
    baseWall: 0,
    limit: Infinity,
    startedWork: false,
    inTest: false,
    test: 0,
    turn: Promise.resolve(),
  };
  Object.defineProperty(proto, "_idleTimeout", {
    configurable: true,
    set(this: Timeout, ms: number) {
      Object.defineProperty(this, "_idleTimeout", {
        configurable: true,
        enumerable: true,
        writable: true,
        value: ms,
      });
      const file = settingFile();
      if (!file || !isBots(file)) {
        // A driver's or a socket's: the bot is waiting on something real.
        watching.startedWork = true;
        return;
      }
      const { timers } = watching;
      if (timers.size >= watching.sweepAt) {
        for (const timer of timers.keys())
          if (timer._destroyed) timers.delete(timer);
        watching.sweepAt = Math.max(SWEEP_AT, timers.size * 2);
      }
      timers.set(this, {
        file,
        due: now() + ms,
        start: wall.now(),
        ofTest: watching.inTest,
      });
      // Node starts it once it's built, right after this.
      if (isSkipping()) queueMicrotask(() => park(this));
    },
  });
  return watching;
}

/** Milliseconds on the bot's clock: the wall's, and what tests skipped. */
export function now(): number {
  return Math.min(clock.base + wall.now() - clock.baseWall, clock.limit);
}

function set(at: number, limit = Infinity) {
  clock.base = at;
  clock.baseWall = wall.now();
  clock.limit = limit;
  if (faked) vi.setSystemTime(Math.round(faked.date + at - faked.at));
}

const isSkipping = () => clock.limit !== Infinity;

/** How far the bot's clock is ahead of the wall's. */
const skipped = () => now() - wall.now();

/** When `timer` comes due on the bot's clock. */
function dueAt(timer: Timeout, { due, start }: Watched): number {
  if (timer._idleStart === PARKED) return due;
  const started = timer._idleStart + loopStart;
  // To within a millisecond on each side: Node counts whole ones.
  if (Math.abs(started - start) <= 2) return due;
  // What the bot's clock read then, rounded up: like Node, never early.
  const startedAt = clock.base + started - clock.baseWall + 1;
  return Math.min(startedAt, clock.limit) + timer._idleTimeout;
}

/** Makes Node fire `timer` in `ms`. Its own delay stays, for an interval or the bot's `refresh()`. */
function restart(timer: Timeout, ms: number) {
  const own = timer._idleTimeout;
  timer._idleTimeout = ms;
  timer.refresh();
  timer._idleTimeout = own;
}

/** Sets a live timer aside, for the skip to fire. */
function park(timer: Timeout) {
  const watched = clock.timers.get(timer);
  if (!watched || timer._destroyed || !isSkipping()) return;
  if (timer._idleStart === PARKED) return;
  const due = dueAt(timer, watched);
  restart(timer, LONGEST_MS);
  timer._idleStart = PARKED;
  watched.due = due;
  clock.limit = Math.min(clock.limit, Math.max(due, now()));
}

/** Gives every timer set aside back to Node, with what is left of its time. */
function unpark() {
  for (const [timer, watched] of clock.timers) {
    if (timer._destroyed || timer._idleStart !== PARKED) continue;
    restart(timer, Math.max(1, Math.ceil(watched.due - now())));
    watched.start = timer._idleStart + loopStart;
  }
}

/** Parks what started since the last look, and returns the timer due first. */
function nextDue(): [Timeout, Watched] | undefined {
  let next: [Timeout, Watched] | undefined;
  for (const [timer, watched] of clock.timers) {
    if (timer._destroyed) continue;
    park(timer);
    if (!next || watched.due < next[1].due) next = [timer, watched];
  }
  return next;
}

/** What a callback can start that has run its course by the time Node goes on to the next timer. */
const DONE_AT_ONCE = new Set(["Timeout", "PROMISE", "TickObject", "Microtask"]);
/**
 * On only during a skip. Tells a timer that left work under way, such as a request, a query or a file read,
 * from one that only counted or set the next: there's nothing to wait for after that one, and a loop has thousands.
 */
const workHook = createHook({
  init(_id, type) {
    if (!DONE_AT_ONCE.has(type)) clock.startedWork = true;
  },
  // Node 22 has no such option and shows the hook every promise.
  ...{ trackPromises: false },
});

/**
 * Fires timers through Node, one at a time, each with the clock at the time it was due. Tells whether the
 * timer left work under way.
 */
function firing(target: number) {
  const { test } = clock;
  let timer: Timeout;
  let watched: Watched;
  let due: number;
  let fired: (leftWork: boolean) => void;
  const before = newTimeout(() => {
    if (clock.test !== test) return;
    let limit = target;
    for (const [other, { due: at }] of clock.timers)
      if (other._idleStart === PARKED && !other._destroyed)
        limit = Math.min(limit, at);
    set(Math.max(due, now()), Math.max(limit, due, now()));
    clock.startedWork = false;
  });
  const after = newTimeout(() => {
    // An interval re-armed itself; its next time counts from when this one was due.
    if (clock.test === test && timer._repeat !== null && !timer._destroyed) {
      watched.due = due + timer._repeat;
      watched.start = timer._idleStart + loopStart;
      clock.limit = Math.min(clock.limit, Math.max(watched.due, now()));
    }
    fired(clock.startedWork);
  });
  return (next: [Timeout, Watched]) =>
    new Promise<boolean>((resolve) => {
      [timer, watched] = next;
      ({ due } = watched);
      fired = resolve;
      // Whatever starts it again counts anew.
      watched.start = -Infinity;
      // Node runs timers of one delay in the order they started.
      for (const each of [before, timer, after]) restart(each, 0);
    });
}

const tooMany = (ms: number, { file }: Watched, timer: Timeout) =>
  new Error(
    `discordjs-test-kit: skipping ${ms}ms would fire more than ${MAX_FIRINGS} of the bot's timers, such as the ${timer._idleTimeout}ms one set in ${file}. Skip less at a time`,
  );

/**
 * Moves the bot's clock `ms` forward and fires what comes due on the way, in order. After each that left
 * work under way, it waits for `settled`.
 */
export function skip(ms: number, settled: () => Promise<void>): Promise<void> {
  const { test } = clock;
  const run = async () => {
    if (clock.test !== test) return;
    const from = now();
    const target = from + ms;
    shiftDate(from);
    set(from, target);
    workHook.enable();
    try {
      let next = nextDue();
      // Before anything fires, so a skip that can't finish changes nothing.
      let expected = 0;
      let busiest: [Timeout, Watched] | undefined;
      for (const [timer, watched] of clock.timers) {
        if (timer._repeat === null || timer._destroyed || watched.due > target)
          continue;
        expected += (target - watched.due) / timer._repeat;
        if (!busiest || timer._repeat < busiest[0]._repeat!)
          busiest = [timer, watched];
      }
      if (busiest && expected > MAX_FIRINGS)
        throw tooMany(ms, busiest[1], busiest[0]);
      let fire: ReturnType<typeof firing> | undefined;
      for (let firings = 1; next && next[1].due <= target; firings++) {
        const [timer, watched] = next;
        if (firings > MAX_FIRINGS) throw tooMany(ms, watched, timer);
        fire ??= firing(target);
        if (await fire(next)) await settled();
        if (clock.test !== test) return;
        next = nextDue();
      }
      set(target);
    } finally {
      workHook.disable();
      if (clock.test === test) stopSkipping();
    }
  };
  // One at a time: two skips asked for together pass one after the other.
  const done = clock.turn.then(run);
  clock.turn = done.catch(() => {});
  return done;
}

const nativeDate = globalThis.Date;
/** The `Date` that reads the bot's clock, and the one it replaced, from the first skip to the test's end. */
let shifted: { Date: DateConstructor; from: DateConstructor } | undefined;
/** A date the test set with `vi.setSystemTime` or `vi.useFakeTimers`, and the bot's clock at that point. */
let faked: { date: number; at: number } | undefined;

/** Makes `Date` follow the bot's clock through the skip that starts now. */
function shiftDate(from: number) {
  const Current = globalThis.Date;
  if (Current === shifted?.Date) return;
  if (Current !== nativeDate && vi.getMockedSystemTime()) {
    faked = { date: Current.now(), at: from };
    return;
  }
  // Taken once: `Date` counts whole milliseconds and the clock doesn't, so adding the two at each read
  // would make a held clock go back and forth by one. Rounded up, so a date read before a skip and one read
  // after are never closer than what was skipped.
  const epoch = Current.now() - from;
  // A fake `Date` can bring this one back after its test: it then reads as the one it replaced.
  const read = () =>
    shifted?.Date === Shifted ? Math.ceil(now() + epoch) : Current.now();
  const Shifted = function (...args: []) {
    if (!new.target) return new Current(read()).toString();
    return Reflect.construct(
      Current,
      args.length ? args : [read()],
      new.target === (Shifted as unknown) ? Current : new.target,
    ) as Date;
  } as unknown as DateConstructor;
  // `prototype` among them, so `instanceof` holds both ways, for dates made before and after.
  Object.defineProperties(Shifted, Object.getOwnPropertyDescriptors(Current));
  Shifted.now = read;
  Current.prototype.constructor = Shifted;
  shifted = { Date: Shifted, from: Current };
  globalThis.Date = Shifted;
}

/** Lets the clock run again from where it is. */
function stopSkipping() {
  faked = undefined;
  set(now());
  unpark();
}

/** Timers set from now on are the test's bot's. */
export function startClock() {
  clock.inTest = true;
}

/**
 * Puts the clock back on the wall's, when the test ends. A skip still under way stops there. The bot's timers
 * run on, as they would without the kit, but later tests don't move them: its client is gone.
 */
export function resetClock() {
  const ahead = skipped();
  clock.test++;
  faked = undefined;
  for (const watched of clock.timers.values()) watched.due -= ahead;
  set(wall.now());
  unpark();
  clock.sweepAt = SWEEP_AT;
  clock.turn = Promise.resolve();
  clock.inTest = false;
  for (const [timer, { ofTest }] of clock.timers)
    if (ofTest) clock.timers.delete(timer);
  if (!shifted) return;
  shifted.from.prototype.constructor = shifted.from;
  if (globalThis.Date === shifted.Date) globalThis.Date = shifted.from;
  shifted = undefined;
}
