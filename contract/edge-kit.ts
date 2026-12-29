import { once } from "node:events";
import { DiscordAPIError, RequestMethod, type RouteLike } from "discord.js";
import type { Target } from "./targets.js";

/** What each bot calls everything it makes, so a stopped run's leftovers can be found, and only its own. */
export const NAME = "contract-edge";
export const ADMIN_NAME = "contract-edge-admin";
/** Emoji names take no hyphen. */
export const EMOJI_NAME = "contract_edge";
/** An id nothing has. */
export const NOBODY = "1234567890123456789";

const MADE =
  /\/(channels|roles|scheduled-events|emojis|stickers|soundboard-sounds|commands|rules|templates)$/;

/** How long a bot goes on asking, in ms. The test's timeout leaves the cleanup about as much again. */
const ASKING = 270_000;

export interface Answer {
  status: number;
  body: unknown;
}
interface Named {
  id: string;
  name: string;
  code?: string;
  sound_id?: string;
}

/** Where an item of `list` is deleted. */
const pathOf = (list: string, { id, code, sound_id }: Named) =>
  list.endsWith("/channels")
    ? `/channels/${id}`
    : `${list}/${list.endsWith("/templates") ? code : (sound_id ?? id)}`;

const outOfTime = (): never => {
  throw new Error("Out of time");
};

/** Each answer in one line: "200", or "400 50035 name CODE: message" with every problem Discord names. */
export type Answers = Record<string, string>;

function lineOf({ status, body }: Answer): string {
  if (status < 400) return String(status);
  const { code, message, errors } = body as {
    code?: number;
    message?: string;
    errors?: unknown;
  };
  const problems: string[] = [];
  const walk = (node: unknown, path: string[]) => {
    if (!node || typeof node !== "object") return;
    for (const [key, next] of Object.entries(node))
      if (key === "_errors" && Array.isArray(next))
        for (const problem of next as { code: string; message: string }[])
          problems.push(
            `${[...path, problem.code].join(" ")}: ${problem.message}`,
          );
      else walk(next, path.length ? [`${path[0]}.${key}`] : [key]);
  };
  walk(errors, []);
  return `${status} ${code} ${problems.length ? problems.sort().join("; ") : message}`;
}

export const idOf = ({ body }: Answer) => (body as Named | null)?.id ?? "0";
export const long = (length: number) => "x".repeat(length);
export const hoursFromNow = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toISOString();

/**
 * Sends requests through the stock Client's REST manager, on either side, and keeps the answers.
 * Whatever it makes is deleted at the end by id, and by name when an earlier run was cut short.
 */
export function edgeKit(target: Target, ours: string) {
  const { rest } = target.client;
  const answers: Answers = {};
  const made: string[] = [];
  const guild = `/guilds/${target.guildId}`;
  const app = `/applications/${target.botId}`;
  const until = Date.now() + ASKING;
  let cleaning = false;

  const call = async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Answer> => {
    if (!cleaning && Date.now() >= until) outOfTime();
    // Ends a wait on a rate limit too, so the cleanup can still run.
    const signal = cleaning
      ? undefined
      : AbortSignal.timeout(until - Date.now());
    let answer: Answer;
    try {
      const sent = rest.queueRequest({
        method: method as RequestMethod,
        fullRoute: path as RouteLike,
        body,
        passThroughBody: body instanceof FormData,
        signal,
        // As discord.js sends a webhook's own calls; with the bot's token, a 401 would drop it.
        auth: !/^\/webhooks\/\d+\/./.test(path),
      });
      const res = await (signal
        ? Promise.race([sent, once(signal, "abort").then(outOfTime)])
        : sent);
      const text = await res.text();
      answer = { status: res.status, body: text ? JSON.parse(text) : null };
    } catch (error) {
      if (!(error instanceof DiscordAPIError)) throw error;
      answer = { status: error.status, body: error.rawError };
    }
    if (method === "POST" && MADE.test(path) && answer.status < 300) {
      made.push(pathOf(path, answer.body as Named));
    }
    return answer;
  };

  /** Sends a request and keeps its answer under `name`. */
  const ask = async (
    name: string,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    const answer = await call(method, path, body);
    note(name, lineOf(answer));
    return answer;
  };
  const note = (name: string, value: unknown) => {
    if (name in answers) throw new Error(`Two answers are called ${name}`);
    answers[name] = String(value);
  };

  const channel = async (type = 0, more: object = {}) => {
    const answer = await call("POST", `${guild}/channels`, {
      name: ours,
      type,
      ...more,
    });
    if (answer.status !== 201) throw new Error(`No channel: ${lineOf(answer)}`);
    return idOf(answer);
  };
  const deny = (channelId: string, bits: bigint) =>
    call("PUT", `/channels/${channelId}/permissions/${target.botId}`, {
      type: 1,
      allow: "0",
      deny: String(bits),
    });

  const leftovers = async (lists: string[]) => {
    const found: string[] = [];
    for (const path of lists) {
      const { body } = await call("GET", path);
      const items = Array.isArray(body)
        ? body
        : ((body as { items?: unknown[] } | null)?.items ?? []);
      for (const item of items as Named[])
        if (item.name === ours || item.name === EMOJI_NAME)
          found.push(pathOf(path, item));
    }
    return found;
  };
  const remove = async (paths: string[]) => {
    // A role may be what shows the bot a channel: hold it until the channel is gone.
    const roles = paths.filter((path) => /\/roles\/\d+$/.test(path));
    for (const role of roles)
      await call(
        "PUT",
        `${guild}/members/${target.botId}/roles/${role.split("/").pop()}`,
      );
    for (const path of [...paths.filter((p) => !roles.includes(p)), ...roles]) {
      let { status } = await call("DELETE", path);
      if (status === 403 && path.startsWith("/channels")) {
        // Stopped while the bot was denied something there.
        await call("DELETE", `${path}/permissions/${target.botId}`);
        ({ status } = await call("DELETE", path));
      }
      if (status >= 400 && status !== 404)
        answers[`left behind ${path}`] = String(status);
    }
  };

  /**
   * Runs the groups at once, since each mostly waits on rate limits of its own. `lists` are the routes
   * that list what they make.
   */
  const run = async (
    lists: string[],
    groups: Record<string, () => Promise<unknown>>,
  ) => {
    await remove(await leftovers(lists));
    try {
      await Promise.all(
        Object.entries(groups).map(([topic, group]) =>
          group().catch((error: Error) =>
            note(`${topic} stopped`, error.message),
          ),
        ),
      );
    } finally {
      cleaning = true;
      await remove(made);
      await remove(await leftovers(lists));
    }
    return answers;
  };

  /** Long enough for Discord to act on something in the background; the kit does it at once. */
  const settle = (ms: number) =>
    new Promise((r) => setTimeout(r, target.name === "mock" ? 20 : ms));

  return { app, ask, call, channel, deny, guild, note, run, settle };
}
