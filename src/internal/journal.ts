import {
  ApplicationCommandType,
  ChannelType,
  GatewayDispatchEvents,
  InteractionResponseType,
  InteractionType,
  type APIChannel,
  type APIMessage,
} from "discord-api-types/v10";
import { now } from "./clock.js";
import { isNesting } from "./command-rules.js";
import {
  buttonLabel,
  componentsIn,
  cut,
  permissionNames,
  shown,
  type DiscordMock,
} from "./mock.js";
import type { LoggedRequest } from "./rest.js";

/** How many lines a failed test prints. A flow of one action or two takes 10 to 30. */
const MAX_LINES = 100;
const MAX_WIDTH = 220;

interface Line {
  /** On the bot's clock, which a skip moves. */
  at: number;
  who: string;
  /** What's known when it happens. Names are looked up then: a deleted channel has none later. */
  what: string;
  /** A request's answer, which comes later. */
  request?: LoggedRequest | undefined;
  isAction?: boolean;
}

/** What happened in one test, in order: members' actions, Dispatches, requests and crashes. */
export class Journal {
  private lines: Line[] = [];
  /** Each request's line, kept after `lines` is trimmed. */
  private readonly requests = new WeakMap<LoggedRequest, Line>();
  private dropped = 0;
  private readonly startedAt = now();
  /** What each interaction is, by its id and its token: `alice's /ping`. */
  private readonly interactions = new Map<string, string>();
  /** Every webhook token so far: a deleted webhook's may still be printed. */
  private readonly webhookTokens = new Set<string>();

  constructor(private readonly mock: DiscordMock) {}

  /** A line that can't be written, such as a malformed body's, must not fail the bot's request. */
  private add(
    who: string,
    describe: () => string,
    more: Pick<Line, "request" | "isAction"> = {},
  ) {
    const { request } = more;
    for (const { token } of this.mock.state.webhooks.values())
      if (token) this.webhookTokens.add(token);
    let what: string;
    try {
      what = describe();
    } catch {
      what = request ? `${request.method} ${request.path}` : "(unreadable)";
    }
    // The skipped time is taken back when the test ends, while the bot may still be sending.
    const at = Math.max(now(), this.lines.at(-1)?.at ?? 0);
    const line = { at, who, what, ...more };
    this.lines.push(line);
    if (request) this.requests.set(request, line);
    // Trimmed in batches: shift() on every line would move the whole list each time.
    if (this.lines.length < MAX_LINES * 2) return;
    this.dropped += MAX_LINES;
    this.lines = this.lines.slice(MAX_LINES);
  }

  /** `who` did `method(args)`, written as the test wrote it. */
  action(who: string, method: string, args: unknown[]) {
    const describe = () => {
      const given = args.map((arg) => this.value(arg)).filter(Boolean);
      return `${method}(${given.join(", ")})`;
    };
    this.add(who, describe, { isAction: true });
  }

  crash(what: string) {
    this.add("crash", () => what);
  }

  request(request: LoggedRequest) {
    const { method, path, body } = request;
    this.add(
      "bot",
      () =>
        [method, this.path(path), this.sent(path, body), this.answers(path)]
          .filter(Boolean)
          .join(" "),
      { request },
    );
  }

  dispatch(t: string, d: unknown) {
    this.add("event", () =>
      `${eventName(t)} ${this.event(t, d as Record<string, unknown>)}`.trimEnd(),
    );
  }

  /**
   * The last request Discord refused, with its answer: after `since` on the bot's clock, or after the
   * test's latest action.
   */
  lastRefusal(since?: number): string | undefined {
    const line = this.lines.findLast(
      ({ at, request, isAction }) =>
        (request?.status ?? 0) >= 400 ||
        (since === undefined ? isAction : at < since),
    );
    return line?.request &&
      line.request.status >= 400 &&
      line.at >= (since ?? 0)
      ? this.safe(written(line))
      : undefined;
  }

  /** `request` with its answer, as the log has it. */
  requestLine(request: LoggedRequest): string {
    return this.safe(written(this.requests.get(request)!));
  }

  /** What an interaction is, by its id: `alice's /ping`. */
  interactionCalled(id: string) {
    return this.interactions.get(id) ?? "an interaction";
  }

  print(): string {
    const lines = this.lines.slice(-MAX_LINES);
    const left = this.dropped + this.lines.length - lines.length;
    const width = Math.max(...lines.map((line) => line.who.length));
    const seconds = (line: Line) =>
      ((line.at - this.startedAt) / 1000).toFixed(3);
    // A day skipped is 86400.000. The last line has the longest.
    const digits = Math.max(
      7,
      ...lines.slice(-1).map((l) => seconds(l).length),
    );
    return [
      "discordjs-test-kit: what happened in this test, in seconds since createDiscord()",
      ...(left ? [`  … ${left} earlier lines left out`] : []),
      ...lines.map((line) => {
        const at = seconds(line).padStart(digits);
        const whole = this.safe(written(line)).replaceAll(/\s*\n\s*/g, " ⏎ ");
        return `${at}  ${line.who.padEnd(width)}  ${cut(whole, MAX_WIDTH)}`;
      }),
    ].join("\n");
  }

  /** `text` without the bot's token, an interaction's or a webhook's, or one a bot has from Discord. */
  safe(text: string) {
    return [this.mock.token, ...this.webhookTokens]
      .reduce((clean, secret) => clean.replaceAll(secret, "<token>"), text)
      .replaceAll(/\bitoken-\d+/g, "<token>")
      .replaceAll(/[\w-]{23,28}\.[\w-]{6,7}\.[\w-]{27,}/g, "<token>");
  }

  /** What `id` is called: `#general`, `alice`, `@mods`. Undefined when nothing has it. */
  private name(id: unknown): string | undefined {
    if (typeof id !== "string") return undefined;
    const { state } = this.mock;
    const channel = state.channels.get(id);
    if (channel) return channelName(channel);
    const user = state.users.get(id);
    if (user) return user.username;
    for (const guild of state.guilds.values()) {
      if (guild.id === id) return guild.name;
      const role = guild.roles.get(id);
      if (role) return `@${role.name}`;
    }
    return state.webhooks.get(id)?.name ?? this.interactions.get(id);
  }

  /** `path` with names for ids, and the Route's `:token` for a token. */
  private path(path: string) {
    const segments = path.split("/");
    const [, resource] = segments;
    const hasToken = resource === "interactions" || resource === "webhooks";
    return segments
      .map((segment, i) => {
        if (hasToken && i === 3 && segment !== "messages") return ":token";
        if (resource === "interactions" && i === 2) return ":id";
        if (segments[i - 1] !== "messages")
          return this.name(segment) ?? segment;
        const sent = this.mock.state.messages
          .get(segments[i - 2]!)
          ?.find((m) => m.id === segment);
        return sent ? this.shown(sent) : segment;
      })
      .join("/");
  }

  /** The interaction a request answers, which its token says: `for alice's /ping`. */
  private answers(path: string) {
    const what = this.interactions.get(path.split("/")[3] ?? "");
    return what ? `for ${what}` : "";
  }

  private quoted(text: unknown) {
    return typeof text === "string"
      ? JSON.stringify(cut(this.safe(text), 60))
      : undefined;
  }

  private shown(message: APIMessage) {
    return shown(message, (text) => this.safe(text));
  }

  /** The message `body` would make, as a member would see it. Undefined when it makes none. */
  private asMessage(body: { [key: string]: unknown } | undefined) {
    if (!body) return undefined;
    const { content, embeds, components, attachments } = body;
    if (!content && !embeds && !components && !attachments) return undefined;
    return this.shown({ content: "", embeds: [], ...body } as never);
  }

  /** What a request carries, as a member would see it. */
  private sent(path: string, body: unknown): string {
    if (typeof body !== "object" || body === null) return "";
    if (Array.isArray(body))
      return body.every((one) => typeof one?.name === "string")
        ? cut(body.map((one) => one.name).join(", "), 80)
        : "";
    const { type, data } = body as {
      type?: InteractionResponseType;
      data?: Record<string, unknown>;
    };
    if (path.endsWith("/callback") && type !== undefined)
      return [CALLBACKS[type], this.quoted(data?.title) ?? this.asMessage(data)]
        .filter(Boolean)
        .join(" ");
    const { name } = body as { name?: unknown };
    return this.asMessage({ ...body }) ?? this.quoted(name) ?? "";
  }

  /** The interaction an INTERACTION_CREATE carries, as the member would call it: `/ban`, `button "Yes"`. */
  private interaction(d: {
    type: InteractionType;
    message?: APIMessage;
    data: {
      type?: ApplicationCommandType;
      name?: string;
      target_id?: string;
      custom_id?: string;
      options?: { type: number; name: string; options?: never[] }[];
    };
  }): string {
    const { type, data, message: on } = d;
    if (type === InteractionType.ModalSubmit) return `form ${data.custom_id}`;
    if (type === InteractionType.MessageComponent) {
      const used = on && componentsIn(on).find(hasId(data.custom_id));
      return used && "style" in used
        ? `button ${JSON.stringify(buttonLabel(used as never))}`
        : `menu ${data.custom_id}`;
    }
    if (data.type === ApplicationCommandType.User)
      return `"${data.name}" on ${this.name(data.target_id)}`;
    if (data.type === ApplicationCommandType.Message)
      return `"${data.name}" on a message`;
    const names = [data.name];
    let options = data.options;
    while (options?.[0] && isNesting(options[0].type)) {
      names.push(options[0].name);
      options = options[0].options;
    }
    const command = `/${names.join(" ")}`;
    return type === InteractionType.ApplicationCommandAutocomplete
      ? `suggestions for ${command}`
      : command;
  }

  private event(t: string, d: Record<string, unknown> | null): string {
    if (!d) return "";
    const user = (d.user ??
      (d.member as { user?: unknown } | undefined)?.user ??
      d.author) as { username?: string } | undefined;
    const who = user?.username ?? this.name(d.user_id);
    if (t === GatewayDispatchEvents.InteractionCreate) {
      const what = this.interaction(d as never);
      this.interactions.set(String(d.id), `${who}'s ${what}`);
      this.interactions.set(String(d.token), `${who}'s ${what}`);
      return `${what} from ${who} in ${this.name(d.channel_id)}`;
    }
    if (t === GatewayDispatchEvents.Ready) return "";
    const isMessage =
      t === GatewayDispatchEvents.MessageCreate ||
      t === GatewayDispatchEvents.MessageUpdate;
    const what = isMessage
      ? this.shown(d as never)
      : t.startsWith("CHANNEL_") || t.startsWith("THREAD_")
        ? (this.name(d.id) ?? d.name)
        : ((d.role as { name?: string } | undefined)?.name ??
          (d.emoji as { name?: string } | undefined)?.name ??
          d.name ??
          this.name(d.id));
    const where = this.name(d.channel_id);
    return [
      what,
      who && (what ? `from ${who}` : who),
      where && (what || who ? `in ${where}` : where),
    ]
      .filter(Boolean)
      .join(" ");
  }

  /** An argument as the test wrote it, with handles by name. */
  private value(value: unknown, depth = 0): string {
    if (value === undefined) return "";
    if (typeof value === "string")
      return this.name(value) ?? this.quoted(value)!;
    if (typeof value === "bigint") return permissionNames(value);
    if (typeof value === "function") return "…";
    if (typeof value !== "object" || value === null) return String(value);
    if (value instanceof RegExp) return String(value);
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value))
      return depth > 2
        ? "[…]"
        : `[${value.map((one) => this.value(one, depth + 1)).join(", ")}]`;
    const { id, name, content, data } = value as Record<string, unknown>;
    if (typeof id === "string")
      return content === undefined
        ? (this.name(id) ?? String(name ?? id))
        : this.shown(value as APIMessage);
    if (data instanceof Uint8Array) return `file ${String(name)}`;
    // A discord.js client, or a builder: more than a line holds.
    if (depth > 2 || Object.getPrototypeOf(value) !== Object.prototype)
      return "…";
    const fields = Object.entries(value)
      .filter(([, field]) => field !== undefined)
      .map(([key, field]) => `${key}: ${this.value(field, depth + 1)}`);
    return fields.length ? `{ ${fields.join(", ")} }` : "";
  }
}

const hasId = (customId?: string) => (component: object) =>
  "custom_id" in component && component.custom_id === customId;

const CALLBACKS: Partial<Record<InteractionResponseType, string>> = {
  [InteractionResponseType.ChannelMessageWithSource]: "reply",
  [InteractionResponseType.DeferredChannelMessageWithSource]: "defer the reply",
  [InteractionResponseType.DeferredMessageUpdate]: "defer the update",
  [InteractionResponseType.UpdateMessage]: "update",
  [InteractionResponseType.ApplicationCommandAutocompleteResult]: "suggest",
  [InteractionResponseType.Modal]: "open the form",
};

function channelName(channel: APIChannel): string {
  if (channel.type === ChannelType.DM)
    return `${channel.recipients?.[0]?.username}'s DMs`;
  // Members see no # before a voice channel or a category.
  const plain =
    channel.type === ChannelType.GuildVoice ||
    channel.type === ChannelType.GuildStageVoice ||
    channel.type === ChannelType.GuildCategory;
  return plain ? channel.name : `#${channel.name}`;
}

/** `t` as discord.js names it: MESSAGE_CREATE is messageCreate, GUILD_ROLE_CREATE is roleCreate. */
const eventName = (t: string) =>
  t
    .replace(/^GUILD_ROLE_/, "ROLE_")
    .toLowerCase()
    .replaceAll(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

function written({ what, request }: Line): string {
  if (!request) return what;
  const { status, answer } = request;
  if (answer?.dropConnection) return `${what} → connection dropped`;
  if (!status) return `${what} → no answer yet`;
  if (status < 400) return `${what} → ${status}`;
  const { code, message, errors } = (answer?.body ?? {}) as {
    code?: number;
    message?: string;
    errors?: unknown;
  };
  return [`${what} →`, status, code || "", message, firstProblem(errors)]
    .filter(Boolean)
    .join(" ");
}

/** The first field Discord names in a 50035 answer: `(embeds.0.title: Must be 256 or fewer in length.)`. */
function firstProblem(errors: unknown, path: string[] = []): string {
  if (typeof errors !== "object" || errors === null) return "";
  const { _errors: own } = errors as { _errors?: { message?: string }[] };
  if (own?.length) return `(${[...path].join(".")}: ${own[0]!.message})`;
  for (const [key, child] of Object.entries(errors)) {
    const found = firstProblem(child, [...path, key]);
    if (found) return found;
  }
  return "";
}
