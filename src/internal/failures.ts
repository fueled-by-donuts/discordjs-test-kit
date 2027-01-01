import type { LoggedRequest, RestResponse } from "./rest.js";

/** What @discordjs/rest sends again after a 5xx, by default (`DefaultRestOptions.retries`). */
const RETRIES = 3;

/**
 * Discord failing one of the bot's requests, for the Failure check: the first request to one Route after
 * each of the test's actions gets a 500, and so do discord.js's retries of it. Everything else is answered,
 * so a bot that tells the member something went wrong gets to say so.
 */
export class Failures {
  /** The Routes the bot used, as `POST /channels/:channelId/messages`. */
  readonly routes = new Set<string>();
  /** How many of the bot's retries fail too. */
  retries = RETRIES;
  /** The test's latest action. 0 until the first one: a bot that can't start is restarted by its host. */
  action = 0;
  /** The request that failed after each action. */
  private readonly failed = new Map<number, LoggedRequest>();
  private retried = { request: "", left: 0 };

  /** `failing` is the Route that fails. Without one, `routes` is still filled in. */
  constructor(readonly failing: string | undefined) {}

  /** The answer when `request` is the one to fail. */
  answer(request: LoggedRequest, route: string): RestResponse | undefined {
    // A bot registers its commands as it starts, which the test may not wait for.
    if (!this.action || request.path.startsWith("/applications/"))
      return undefined;
    this.routes.add(route);
    if (route !== this.failing) return undefined;
    const { method, path, body } = request;
    const sent = `${method} ${path} ${JSON.stringify(body)}`;
    const isRetry = this.retried.left > 0 && this.retried.request === sent;
    if (!isRetry && this.failed.has(this.action)) return undefined;
    if (isRetry) this.retried.left--;
    else this.retried = { request: sent, left: this.retries };
    if (!this.failed.has(this.action)) this.failed.set(this.action, request);
    return {
      status: 500,
      body: { message: "500: Internal Server Error", code: 0 },
    };
  }

  /** The request that failed after `action`, the latest one by default. */
  failedAfter(action = this.action): LoggedRequest | undefined {
    return this.failed.get(action);
  }
}
