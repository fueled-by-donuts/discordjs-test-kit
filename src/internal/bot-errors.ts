import { AsyncLocalStorage } from "node:async_hooks";
import { errorMonitor, type EventEmitter } from "node:events";
import { relative } from "node:path";
import { stripVTControlCharacters } from "node:util";

// How a crash in the bot is noticed without changing what the bot does with it: discord.js routes a
// rejected async listener to the client's `error` event (BaseClient passes `captureRejections`),
// most bots catch and log, and Node reports what nobody caught.

/** An error the bot didn't handle, or logged although only a bug raises it. */
export interface BotError {
  error: Error;
  /** How it surfaced, for a message: "logged with console.error". Undefined when nothing was thrown. */
  how: string | undefined;
  /** Whether the bot's process goes on: it logged the error, or listens for the ones it doesn't catch. */
  survived: boolean;
}

/**
 * discord.js's own errors that a healthy bot meets: a member who didn't answer in time, an invite that
 * expired, a permission it lacks. Every other one says the code misused discord.js
 * (discord.js src/errors/Messages.js).
 */
const NOT_MISUSE = new Set([
  "InteractionCollectorError",
  "GuildMembersTimeout",
  "GuildSoundboardSoundsTimeout",
  "InviteNotFound",
  "PollAlreadyExpired",
  "FileNotFound",
  "TokenInvalid",
  "MissingManageGuildExpressionsPermission",
  "MissingManageEmojisAndStickersPermission",
]);

/** What undici's fetch rejects with when the network or the other side fails: a TypeError, though no bug. */
const NETWORK = /^(fetch failed|terminated|Failed to fetch)$/;

/**
 * A bot's timer that sets its presence after its client is destroyed, as one an earlier test left running
 * does (SimpleShardingStrategy.send in @discordjs/ws). For a bot that logs in by itself; `hearing` knows
 * the others.
 */
const AFTER_DESTROY = /^Shard \d+ not found$/;

/** Not `instanceof` alone: a test environment such as vitest's vm pool has its own Error. */
const isError = (value: unknown): value is Error =>
  value instanceof Error ||
  Object.prototype.toString.call(value) === "[object Error]";

/** The code of an error of discord.js's own. DJSError.js names them `DiscordjsTypeError [InvalidType]`. */
export const misuseCode = ({ name, code }: Error & { code?: unknown }) =>
  name.startsWith("Discordjs")
    ? String(code ?? /\[(\w+)\]/.exec(name)?.[1])
    : undefined;

/** Whether only a bug in the bot raises `error`, so logging it doesn't make it handled. */
function isBug(error: Error): boolean {
  const { cause } = error as { cause?: unknown };
  const misuse = misuseCode(error);
  if (misuse) return !NOT_MISUSE.has(misuse);
  // What a builder refuses, such as an embed's title over 256 characters.
  if (/[\\/]@sapphire[\\/]shapeshift[\\/]/.test(error.stack ?? "")) return true;
  if (!/^(Type|Reference|Range)Error\b/.test(error.name)) return false;
  const fromNetwork =
    NETWORK.test(error.message) ||
    typeof (cause as { code?: unknown } | undefined)?.code === "string";
  // `new URL(text)` throws the last one for whatever a member typed. By its message: a stack logged as
  // text has no code.
  return !fromNetwork && error.message !== "Invalid URL";
}

/** An error printed as text, `error.stack` or a logger's line around it: its name and message, then frames. */
const PRINTED =
  /(?:^|[\s"'])((?:Type|Reference|Range)Error|Discordjs\w*Error \[\w+\])(?: \[\w+\])?: ([^\n]*)((?:\n\s+at [^\n]+)+)/;

function printedError(text: string): Error | undefined {
  const [, name, message, frames] =
    PRINTED.exec(stripVTControlCharacters(text)) ?? [];
  if (!name) return undefined;
  const error = new Error(message);
  error.name = name;
  error.stack = `${name}: ${message}${frames}`;
  return error;
}

/** The errors in what the bot logged: itself, what caused it, or one field deep in an object. */
function errorsIn(logged: unknown, depth = 0): Error[] {
  if (typeof logged === "string") return [printedError(logged) ?? []].flat();
  if (typeof logged !== "object" || logged === null || depth > 3) return [];
  if (isError(logged)) {
    const { cause, errors } = logged as { cause?: unknown; errors?: unknown };
    return [
      logged,
      ...errorsIn(cause, depth + 1),
      ...(Array.isArray(errors)
        ? errors.flatMap((one) => errorsIn(one, depth + 1))
        : []),
    ];
  }
  if (depth > 0) return [];
  // Object.values runs getters, and one of the bot's may throw.
  try {
    return Object.values(logged).filter(isError);
  } catch {
    return [];
  }
}

const METHODS = ["error", "warn", "log", "info", "debug"] as const;
type Method = (typeof METHODS)[number];
type Log = (...args: unknown[]) => void;

interface Listener {
  logged(method: Method, args: unknown[]): void;
  uncaught(error: unknown, what: "exception" | "rejection"): void;
}
/** Every open fake Discord's listener, for the console and the process alike. */
const listeners = new Set<Listener>();
/** Whose bot is running: what a bot does follows from its login, timers included. */
const running = new AsyncLocalStorage<Listener>();
/**
 * Who hears what the bot running now did. Nobody when an earlier test started that bot, and everyone
 * open when the kit didn't log it in, so can't tell.
 */
const hearing = () => {
  const own = running.getStore();
  return own ? [own].filter((one) => listeners.has(one)) : [...listeners];
};
/** What each of the kit's stand-ins calls through to. */
const originals = new WeakMap<Log, Log>();
/** The stand-ins on `console` now. */
const standIns = new Map<Method, Log>();

/**
 * Puts a stand-in on each console method, a Proxy so that a method the test already spies on is still
 * its spy. A spy set later wraps the stand-in.
 */
function watchConsole() {
  for (const method of METHODS) {
    const current = console[method] as Log;
    // Left by a test whose spy put it back after the kit had gone.
    const original = originals.get(current) ?? current;
    const standIn = new Proxy(original, {
      apply(target, self, args: unknown[]) {
        for (const listener of hearing()) listener.logged(method, args);
        return Reflect.apply(target, self, args);
      },
    });
    originals.set(standIn, original);
    standIns.set(method, standIn);
    console[method] = standIn;
  }
}

function unwatchConsole() {
  for (const [method, standIn] of standIns)
    // Not when the test replaced it since: that's the test's to restore.
    if (console[method] === standIn) console[method] = originals.get(standIn)!;
  standIns.clear();
}

const onException = (error: unknown) => {
  for (const listener of hearing()) listener.uncaught(error, "exception");
};
const onRejection = (error: unknown) => {
  for (const listener of hearing()) listener.uncaught(error, "rejection");
};

/** Vitest's own two listeners, which are named after their events (init.js in 4.1.2 and 5.1.2). */
const BY_VITEST = new Set(["uncaughtException", "unhandledRejection"]);

/**
 * Whether the bot goes on after an uncaught exception, as an `error` event without a listener is, or after
 * a rejection, which reaches either listener (Node's process docs, "Event: 'unhandledRejection'").
 */
const outlives = (what: "exception" | "rejection") =>
  (what === "exception"
    ? ["uncaughtException"]
    : ["uncaughtException", "unhandledRejection"]
  ).some((event) =>
    process
      .listeners(event as "uncaughtException")
      .some(
        (listener) =>
          (listener as unknown) !== onRejection &&
          !BY_VITEST.has(listener.name),
      ),
  );

/** What a bot got wrong on one fake Discord. */
export class BotErrors {
  readonly all: BotError[] = [];
  /** What the test said it expects, by the text of the error. */
  private readonly expected: ((error: Error) => boolean)[] = [];
  private readonly seen = new Set<unknown>();
  private readonly returned = new Set<Error>();
  private readonly listener: Listener = {
    logged: (method, args) => {
      const bug = args.flatMap((arg) => errorsIn(arg)).find(isBug);
      if (bug) this.add(bug, `logged with console.${method}`, true);
    },
    uncaught: (error, what) =>
      this.add(error, "nothing caught it", outlives(what)),
  };

  constructor(private readonly onError: (error: BotError) => void) {
    if (!listeners.size) {
      watchConsole();
      // Vitest listens to both already, so neither listener changes what an uncaught error does.
      process.on("uncaughtExceptionMonitor", onException);
      process.on("unhandledRejection", onRejection);
    }
    listeners.add(this.listener);
  }

  /** `errorMonitor` hears an error without counting as a listener, so without one the bot still dies. */
  watchClient(client: EventEmitter) {
    client.on(errorMonitor, (error: unknown) =>
      this.add(
        error,
        "it reached the client's error event",
        client.listenerCount("error") > 0 || outlives("exception"),
      ),
    );
  }

  /** Runs the bot's login, so what the bot does later is known to be its own. */
  whileRunning<T>(login: () => T): T {
    return running.run(this.listener, login);
  }

  /** The bot asked for something Discord ignores without a word, so there's no error to notice. */
  mistake(what: string) {
    const error = new Error(what);
    // Its frames would be the kit's.
    error.stack = errorText(error);
    this.add(error);
  }

  private add(thrown: unknown, how?: string, survived = true) {
    if (!listeners.has(this.listener)) return;
    const error = isError(thrown) ? thrown : new Error(String(thrown));
    // The kit's own errors, and the test's, fail the test by themselves.
    if (
      error.message.startsWith("discordjs-test-kit:") ||
      error.name === "AssertionError" ||
      AFTER_DESTROY.test(error.message)
    )
      return;
    // One error often surfaces twice: logged as an object, then as text, or thrown again.
    const printed = `${error.stack}`;
    if (this.seen.has(thrown) || this.seen.has(printed)) return;
    this.seen.add(thrown).add(printed);
    const found = { error, how, survived };
    this.all.push(found);
    this.onError(found);
  }

  /** The first error `wanted` accepts that no earlier call returned. None of those it accepts fails the test. */
  expect(wanted: (error: Error) => boolean): Error | undefined {
    if (!this.expected.includes(wanted)) this.expected.push(wanted);
    const found = this.all.find(
      ({ error }) => !this.returned.has(error) && wanted(error),
    )?.error;
    if (found) this.returned.add(found);
    return found;
  }

  /** The errors the test didn't say it expects. */
  unexpected(): BotError[] {
    return this.all.filter(
      ({ error }) => !this.expected.some((wanted) => wanted(error)),
    );
  }

  /** From here on, an error printed like an earlier one is another one: two that nobody awaited look alike. */
  forgetPrinted() {
    for (const one of this.seen)
      if (typeof one === "string") this.seen.delete(one);
  }

  /** The bot is being shut down: what fails from here on is the kit's doing. */
  stop() {
    listeners.delete(this.listener);
    if (listeners.size) return;
    unwatchConsole();
    process.off("uncaughtExceptionMonitor", onException);
    process.off("unhandledRejection", onRejection);
  }
}

/** An error as one line, `TypeError: x is not a function`. */
export const errorLine = (error: Error) =>
  errorText(error)
    .replaceAll(/\s*\n\s*/g, " ")
    .trim();

/** An error as `waitForBotError` matches it and a failure prints it. */
export const errorText = ({ name, message }: Error) => `${name}: ${message}`;

/** Where vitest runs, read before a test moves its bot to a folder of its own. */
const project = process.cwd();

/** A crash as one line, with the bot's own line that threw. */
export function crashLine({ error }: BotError) {
  const frame = error.stack
    ?.split("\n")
    .find((line) => /^\s+at /.test(line) && !/node_modules|node:/.test(line));
  const [, file] =
    /\(?(?:file:\/\/)?(\/[^()]+:\d+:\d+|\w:[^()]+:\d+:\d+)\)?$/.exec(
      frame ?? "",
    ) ?? [];
  return file
    ? `${errorLine(error)} (${relative(project, file)})`
    : errorLine(error);
}

/** What fails the test for `found`: its frames are the bot's, so vitest shows the line that threw. */
export function crashed({ error, how }: BotError): Error {
  const failure = new Error(
    how
      ? `discordjs-test-kit: the bot crashed (${how}): ${errorText(error)}`
      : `discordjs-test-kit: ${error.message}`,
  );
  const frames = error.stack?.match(/^\s+at .*$/gm) ?? [];
  failure.stack = [`${failure.name}: ${failure.message}`, ...frames].join("\n");
  return failure;
}
