import type { IncomingMessage, ServerResponse } from "node:http";
import type { Failures } from "./failures.js";
import { wall } from "./runnable-clock.js";
import { asDiscordReads, textError } from "./sent-as-text.js";

export interface RestRequest {
  method: string;
  /** Route path without the /api/vN prefix, e.g. /channels/123/messages. */
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  /** Parsed JSON body, or payload_json for multipart. */
  body: unknown;
  files: Upload[];
}

/** A file a multipart request carries. */
export interface Upload {
  /** The form field it came in: `files[0]` for a message's first file. */
  part: string;
  name: string;
  /** The part's own Content-Type. */
  contentType: string;
  data: Uint8Array;
}

export interface RestResponse {
  status: number;
  body?: unknown;
  headers?: Record<string, string> | undefined;
  /** Raw bytes instead of a JSON body, e.g. an attachment on the CDN. */
  file?: { data: Uint8Array; contentType: string } | undefined;
  /** Kill the connection instead of answering: "fin" closes it cleanly, "rst" resets it (ECONNRESET). */
  dropConnection?: "fin" | "rst" | undefined;
}

export type RestHandler = (
  req: RestRequest,
) => RestResponse | undefined | Promise<RestResponse | undefined>;

interface Route {
  method: string;
  pattern: string;
  regex: RegExp;
  keys: string[];
  handler: RestHandler;
  once: boolean;
}

function compile(pattern: string) {
  const keys: string[] = [];
  const source = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/:(\w+)/g, (_, key: string) => {
      keys.push(key);
      return "([^/]+)";
    });
  return { regex: new RegExp(`^${source}/?$`), keys };
}

/** Response builders for overrides and built-in routes. */
export const respond = {
  json: (body: unknown, status = 200): RestResponse => ({ status, body }),
  noContent: (): RestResponse => ({ status: 204 }),
  /** Discord's error envelope: { message, code }. See docs.discord.food/topics/errors. */
  error: (status: number, code: number, message: string): RestResponse => ({
    status,
    body: { message, code },
  }),
  // Codes from Discord's JSON error code table (discord-api-docs, topics/opcodes-and-status-codes;
  // docs.discord.food/topics/errors loads its table client-side). The message string and the
  // HTTP status of 40060 are inferred, not checked: the contract test can't trigger it.
  missingPermissions: () => respond.error(403, 50013, "Missing Permissions"),
  missingAccess: () => respond.error(403, 50001, "Missing Access"),
  unknownChannel: () => respond.error(404, 10003, "Unknown Channel"),
  unknownMessage: () => respond.error(404, 10008, "Unknown Message"),
  unknownUser: () => respond.error(404, 10013, "Unknown User"),
  unknownWebhook: () => respond.error(404, 10015, "Unknown Webhook"),
  wrongChannelType: () =>
    respond.error(400, 50024, "Cannot execute action on this channel type"),
  invalidWebhookToken: () => respond.error(401, 50027, "Invalid Webhook Token"),
  unknownInteraction: () => respond.error(404, 10062, "Unknown interaction"),
  alreadyAcknowledged: () =>
    respond.error(400, 40060, "Interaction has already been acknowledged."),
  unauthorized: () => respond.error(401, 0, "401: Unauthorized"),
  /** 50035; Discord also sends a per-field `errors` tree, which the Mock leaves out. */
  invalidFormBody: () => respond.error(400, 50035, "Invalid Form Body"),
  /** 429 with the headers @discordjs/rest reads (Retry-After, X-RateLimit-Global/-Scope). */
  rateLimited: (opts: {
    retryAfter: number;
    global?: boolean | undefined;
    scope?: "user" | "global" | "shared" | undefined;
  }): RestResponse => ({
    status: 429,
    headers: {
      "retry-after": String(opts.retryAfter),
      "x-ratelimit-scope": opts.scope ?? (opts.global ? "global" : "user"),
      ...(opts.global ? { "x-ratelimit-global": "true" } : {}),
    },
    body: {
      // docs.discord.food/topics/rate-limits: the shared-resource example says "The resource is being rate limited."
      message:
        opts.scope === "shared"
          ? "The resource is being rate limited."
          : "You are being rate limited.",
      retry_after: opts.retryAfter,
      global: !!opts.global,
    },
  }),
  serverError: (status = 500): RestResponse => ({
    status,
    body: { message: "500: Internal Server Error", code: 0 },
  }),
  /** undici reports "other side closed"; @discordjs/rest does NOT retry it. */
  connectionClosed: (): RestResponse => ({ status: 0, dropConnection: "fin" }),
  /** TCP RST, surfacing as ECONNRESET; @discordjs/rest retries it like a 5xx. */
  connectionReset: (): RestResponse => ({ status: 0, dropConnection: "rst" }),
};

/** A request the bot made. */
export interface LoggedRequest {
  method: string;
  path: string;
  /** 0 until it's answered. */
  status: number;
  body: unknown;
  /** Its answer, when the bot got no success: a refusal, or a dropped connection. */
  answer?: RestResponse;
}

/** @discordjs/rest retries `offset` ms after Retry-After, 50 by default, and the retry has to get here. */
const RETRY_MARGIN_MS = 100;

/** The longest Retry-After the kit's waits sit out: as long as a run waits on a busy bot. */
const LONGEST_SLEEP_MS = 10_000;

export class RestRouter {
  private builtins: Route[] = [];
  private overrides: Route[] = [];
  /** Every request the bot made, in order. */
  readonly log: LoggedRequest[] = [];
  /** Gaps: requests the Mock can't answer truthfully. A non-empty list fails `assertNoUnhandledRequests()`. */
  readonly unhandled: string[] = [];
  /** When the longest wait a 429 asked of the bot ends, on the wall clock. */
  private rateLimitedUntil = 0;
  /** The same, of the waits worth holding a test for: see `countWait`. */
  private sleepingUntil = 0;
  /** How long those waits last in all. A wait on the bot lasts that much longer. */
  sleptMs = 0;
  /** The last status of each request the bot made, by method and path. */
  private readonly lastStatus = new Map<string, number>();
  /** Whether discord.js waits out a 429. A bot that sets `rejectOnRateLimit` gets an error at once. */
  waitsOutRateLimits = true;
  /** Set while the Failure check runs. */
  failures?: Failures;

  constructor(private readonly onRequest?: (request: LoggedRequest) => void) {}

  /** How long the bot still has to wait before discord.js retries a request answered 429. */
  get rateLimitLeftMs(): number {
    return Math.max(0, this.rateLimitedUntil - wall.now());
  }

  /** How long a request of the bot's is still asleep in discord.js, which makes the bot look idle. */
  get sleepLeftMs(): number {
    return Math.max(0, this.sleepingUntil - wall.now());
  }

  /** `sleptMs` up to now, without what's left of the current sleep. */
  get sleptBeforeMs(): number {
    return this.sleptMs - this.sleepLeftMs;
  }

  /**
   * Holds the kit's waits until the bot retries. Not for a limit answered again after it was waited out,
   * which a test left in place for good, nor for one longer than a test would wait.
   */
  private countWait(retryAfterMs: number) {
    if (!this.waitsOutRateLimits || retryAfterMs > LONGEST_SLEEP_MS) return;
    const now = wall.now();
    const until = now + retryAfterMs + RETRY_MARGIN_MS;
    this.sleptMs += Math.max(0, until - Math.max(now, this.sleepingUntil));
    this.sleepingUntil = Math.max(until, this.sleepingUntil);
  }

  /** Record a Gap and answer 404 with code 0. */
  gap(what: string): RestResponse {
    this.unhandled.push(what);
    return respond.error(404, 0, `discordjs-test-kit: no handler for ${what}`);
  }

  route(method: string, pattern: string, handler: RestHandler) {
    this.builtins.push({
      method,
      pattern,
      handler,
      once: false,
      ...compile(pattern),
    });
  }

  /**
   * msw-style override, checked before the stateful routes. Return undefined to fall through.
   * Returns a function that removes it.
   */
  use(
    method: string,
    pattern: string,
    handler: RestHandler,
    opts: { once?: boolean } = {},
  ): () => void {
    const route: Route = {
      method,
      pattern,
      handler,
      once: !!opts.once,
      ...compile(pattern),
    };
    this.overrides.unshift(route);
    return () => {
      const index = this.overrides.indexOf(route);
      if (index !== -1) this.overrides.splice(index, 1);
    };
  }

  resetOverrides() {
    this.overrides = [];
  }

  /** The Failure check's answer to `request`. An Override is the test's own say on what fails. */
  private failure(request: LoggedRequest): RestResponse | undefined {
    const { method, path } = request;
    const isIts = (one: Route) => one.method === method && one.regex.test(path);
    const route = this.failures && this.builtins.find(isIts);
    return route && !this.overrides.some(isIts)
      ? this.failures!.answer(request, `${method} ${route.pattern}`)
      : undefined;
  }

  async handle(req: IncomingMessage, res: ServerResponse, prefix: RegExp) {
    const url = new URL(req.url!, "http://localhost");
    // Discord reads "//", which an empty id leaves, as "/" (test guild, 2026-12-31).
    const path = decodeURIComponent(
      url.pathname.replace(prefix, "").replace(/\/{2,}/g, "/"),
    );
    const method = req.method!;
    // Not Array.fromAsync: consumers typecheck this source with their own `lib`, often < ES2024.
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const { body, files } = await parseBody(raw, req.headers["content-type"]);

    const entry: LoggedRequest = { method, path, status: 0, body };
    this.log.push(entry);
    this.onRequest?.(entry);
    let result = this.failure(entry);
    const read = asDiscordReads(body, path);
    for (const list of result ? [] : [this.overrides, this.builtins]) {
      for (const route of [...list]) {
        if (route.method !== method) continue;
        const match = route.regex.exec(path);
        if (!match) continue;
        const params = Object.fromEntries(
          route.keys.map((k, i) => [k, match[i + 1]!]),
        );
        const refused =
          list === this.builtins ? textError(body, path) : undefined;
        result =
          refused ??
          (await route.handler({
            method,
            path,
            params,
            query: url.searchParams,
            headers: req.headers,
            body: list === this.builtins ? read : body,
            files,
          }));
        if (result === undefined) continue;
        if (route.once) list.splice(list.indexOf(route), 1);
        break;
      }
      if (result) break;
    }

    // An empty id at the end, such as `fetchWebhook("")`: no path of Discord's ends with "/" (test guild,
    // 2026-12-31). Bots catch it like an id that doesn't exist.
    result ??= path.endsWith("/")
      ? respond.error(404, 0, "404: Not Found")
      : this.gap(`${method} ${path}`);
    entry.status = result.status;
    if (result.status >= 400 || result.dropConnection) entry.answer = result;

    const request = `${method} ${path}`;
    if (result.status === 429) {
      const retryAfterMs = Number(result.headers?.["retry-after"] ?? 0) * 1000;
      this.rateLimitedUntil = Math.max(
        this.rateLimitedUntil,
        wall.now() + retryAfterMs,
      );
      if (this.lastStatus.get(request) !== 429) this.countWait(retryAfterMs);
    }
    this.lastStatus.set(request, result.status);

    if (result.dropConnection === "rst")
      return void req.socket.resetAndDestroy();
    if (result.dropConnection === "fin") return void req.socket.destroy();
    const headers: Record<string, string> = { ...result.headers };
    if (result.file) {
      res.writeHead(result.status, {
        ...headers,
        "content-type": result.file.contentType,
      });
      return void res.end(result.file.data);
    }
    if (result.body !== undefined) headers["content-type"] = "application/json";
    res.writeHead(result.status, headers);
    res.end(
      result.body === undefined ? undefined : JSON.stringify(result.body),
    );
  }
}

async function parseBody(
  raw: Buffer,
  contentType: string | undefined,
): Promise<{ body: unknown; files: Upload[] }> {
  if (!raw.length) return { body: undefined, files: [] };
  if (contentType?.startsWith("multipart/form-data")) {
    const form = await new Response(new Uint8Array(raw), {
      headers: { "content-type": contentType },
    }).formData();
    const files: Upload[] = [];
    for (const [part, file] of form.entries())
      if (typeof file !== "string")
        files.push({
          part,
          name: file.name,
          contentType: file.type,
          data: new Uint8Array(await file.arrayBuffer()),
        });
    const json = form.get("payload_json");
    if (typeof json === "string") return { body: JSON.parse(json), files };
    // Without payload_json the fields are the body, as @discordjs/rest sends them with
    // `appendToFormData` (GuildStickerManager#create).
    const fields = [...form.entries()].filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    );
    return { body: Object.fromEntries(fields), files };
  }
  return { body: JSON.parse(raw.toString("utf8")), files: [] };
}
