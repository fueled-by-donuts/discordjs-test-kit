import { isObject, type Fields } from "./limits.js";

// Discord reads "5" as 5 and "true" as true in a request's body, and answers with the number or the
// boolean. Bots send these when a value comes from process.env or a database. The test guild took each
// field below as text (2026-12-31), but for the ones marked inferred.

/** Fields that hold a whole number. Discord drops what's after the point: 5.5 is 5. */
const NUMBERS = new Set([
  "auto_archive_duration",
  "bitrate",
  "color",
  "default_auto_archive_duration",
  "flags",
  "max_age",
  "max_length",
  "max_uses",
  "max_values",
  "min_length",
  "min_values",
  "position",
  "rate_limit_per_user",
  "style",
  "user_limit",
  // Inferred, not checked:
  "accent_color",
  "default_thread_rate_limit_per_user",
  "video_quality_mode",
]);

const BOOLEANS = new Set([
  "default",
  "disabled",
  "hoist",
  "inline",
  "mentionable",
  "nsfw",
  "required",
  "temporary",
  "unique",
  // Inferred, not checked:
  "autocomplete",
  "invitable",
]);

/** A number that isn't always whole: a command's `min_value` can be 0.5. */
const DECIMALS = new Set(["max_value", "min_value"]);

const LISTS_OF_NUMBERS = new Set([
  "channel_types",
  // Inferred, not checked:
  "contexts",
  "integration_types",
]);

/** `value` as a whole number, when Discord reads one there. Anything else is left for the checks to refuse. */
function whole(value: unknown): unknown {
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number(value);
  if (typeof value === "boolean") return Number(value);
  return typeof value === "number" ? Math.trunc(value) : value;
}

function boolean(value: unknown): unknown {
  if (value === 0 || value === 1) return value === 1;
  return typeof value === "string" && /^(true|false)$/i.test(value)
    ? value.toLowerCase() === "true"
    : value;
}

const decimal = (value: unknown) =>
  typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)
    ? Number(value)
    : value;

function readField(key: string, value: unknown): unknown {
  if (NUMBERS.has(key)) return whole(value);
  if (BOOLEANS.has(key)) return boolean(value);
  if (DECIMALS.has(key)) return decimal(value);
  if (LISTS_OF_NUMBERS.has(key) && Array.isArray(value))
    return value.map(whole);
  // A role connection's metadata has names of the bot's own.
  return key === "metadata" ? value : readFields(value);
}

function readFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readFields);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, readField(key, field)]),
  );
}

/** What Discord makes of `body`, sent to `path`. */
export function asDiscordReads(body: unknown, path: string): unknown {
  const read = readFields(body);
  // A new channel's or thread's type can be text. A command option's or a component's can't: Discord
  // refuses those.
  return isObject(read) &&
    "type" in read &&
    /^\/(guilds\/\d+\/channels|channels\/\d+(\/threads|\/permissions\/\d+)?)$/.test(
      path,
    )
    ? ({ ...read, type: whole(read.type) } satisfies Fields)
    : read;
}
