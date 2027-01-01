import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { isDeepStrictEqual } from "node:util";
import {
  ApplicationCommandPermissionType,
  AuditLogEvent,
  ApplicationCommandType,
  ButtonStyle,
  type APIApplicationCommandInteractionData,
  ApplicationCommandOptionType,
  ChannelFlags,
  ChannelType,
  ComponentType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  InteractionResponseType,
  InteractionContextType,
  InteractionType,
  MessageFlags,
  MessageType,
  type APIApplicationCommand,
  type APIAuditLogChange,
  type APIAttachment,
  type APIApplicationCommandOption,
  type RESTPostAPIApplicationCommandsJSONBody,
  type APIChannel,
  type APICollapsibleComponent,
  type APIAutoPopulatedSelectMenuComponent,
  type APIButtonComponent,
  type APIComponentInLabel,
  type APIEmbed,
  type APIGuildMember,
  type APIMessage,
  type APIMessageTopLevelComponent,
  type APIStickerItem,
  type APIMessageComponent,
  type APIModalInteractionResponseCallbackData,
  type APIOverwrite,
  type APIPartialEmoji,
  type APIUser,
  type RESTPatchAPIApplicationCommandJSONBody,
  type RESTPostAPICurrentUserCreateDMChannelJSONBody,
  type RESTPostAPIInteractionCallbackJSONBody,
  type RESTPutAPIChannelPermissionJSONBody,
} from "discord-api-types/v10";
import {
  isVoice,
  neededIn,
  opens,
  permissionsIn,
  reachesThread,
  sees,
} from "./access.js";
import { installConflicts, installProblems } from "./application-rules.js";
import { messageFile } from "./attachments.js";
import {
  auditChange,
  auditDeletion,
  auditOverwrites,
  CHANNEL_POSITION_UPDATE,
  channelFacts,
  reasonOf,
  recordAudit,
  registerAuditLogRoutes,
  type AuditedBy,
} from "./audit.js";
import {
  moderateMessage,
  registerAutoModRoutes,
  watchProfile,
} from "./automod.js";
import { canTrustCertificates } from "./certificate.js";
import { channelName } from "./channel-names.js";
import { now as botNow, skip } from "./clock.js";
import {
  overridesFor,
  registerCommandPermissionRoutes,
} from "./command-permissions.js";
import {
  commandListProblems,
  commandProblems,
  guildEntryPoint,
  tooManyCommands,
} from "./command-rules.js";
import { componentTexts } from "./component-rules.js";
import {
  childrenOf,
  COLLAPSIBLE,
  COLOR_PICKER,
  MENU_ACTION_ITEM,
  OVERFLOW_MENU,
} from "./component-tree.js";
import { emojiKey, reactionEmoji } from "./emojis.js";
import { eventsComeAfter, readByBot } from "./event-order.js";
import { registerExpressionRoutes } from "./expressions.js";
import {
  FORUM_FIELDS,
  flagsFrom,
  forumFields,
  isForum,
  isForumType,
  typeProblem,
} from "./forums.js";
import { applicationFlags, Gateway } from "./gateway.js";
import { registerGuildSettingsRoutes } from "./guild-settings.js";
import { registerGuildRoutes } from "./guilds.js";
import { answerHttps } from "./https-port.js";
import { pictureFrom } from "./images.js";
import { announceIntegration, removeIntegration } from "./integrations.js";
import { deleteInvite, registerInviteRoutes } from "./invites.js";
import { Journal } from "./journal.js";
import {
  badLength,
  channelEditError,
  choicesLimitError,
  dateProblems,
  formError,
  idProblems,
  limitProblems,
  listOf,
  modalLimitError,
  notInEnum,
  overwriteProblems,
  REQUIRED,
  threadNameError,
  tooLong,
  type BoostLevel,
  type Fields,
  type Problem,
  notOneOf,
} from "./limits.js";
import { showLinkPreviews, type LinkPreview } from "./link-previews.js";
import { banUser, kickMember, registerMemberRoutes } from "./members.js";
import { messageEdit, newMessage } from "./message-body.js";
import { messageProblems } from "./message-rules.js";
import { registerMessageRoutes } from "./messages.js";
import {
  closePeriod,
  entitlementsFor,
  nextPeriodEnd,
  registerMonetizationRoutes,
} from "./monetization.js";
import {
  ALL_PERMISSIONS,
  computePermissions,
  guildUpdatePayload,
  interactionMember,
  Permission,
  withoutContent,
} from "./payloads.js";
import { registerPermissionRoutes } from "./permissions.js";
import { pingsOf, textDisplaysIn } from "./pings.js";
import { registerPollRoutes, removeVote, vote } from "./polls.js";
import { ORDINARY } from "./references.js";
import {
  RestRouter,
  respond,
  type RestHandler,
  type RestRequest,
} from "./rest.js";
import { outranks } from "./roles.js";
import { runnable, wall } from "./runnable-clock.js";
import { registerScheduledEventRoutes } from "./scheduled-events.js";
import { requireAcceptedRules } from "./screening.js";
import { registerSearchRoute } from "./search.js";
import { snowflake, snowflakeOnShard } from "./snowflake.js";
import { registerSoundboardRoutes } from "./soundboard.js";
import { endStage, registerStageRoutes, startStage } from "./stages.js";
import { standardStickerItem } from "./standard-stickers.js";
import {
  DiscordState,
  EVERYONE_PERMISSIONS,
  type GuildRecord,
  type GuildChanges,
  type Joining,
} from "./state.js";
import { registerTemplateRoutes } from "./templates.js";
import {
  addMentionedToPrivateThread,
  registerThreadRoutes,
  archivedAnswer,
  lockedAnswer,
  openThread,
  setArchived,
  unarchive,
} from "./threads.js";
import { announceTyping, registerTypingRoute } from "./typing.js";
import { VoiceServer } from "./voice-server.js";
import {
  botVoiceStateUpdate,
  emptyVoiceChannel,
  forgetVoiceState,
  registerVoiceRoutes,
  isFull,
  setVoiceState,
} from "./voice.js";
import { registerWebhookRoutes } from "./webhooks.js";
import { Withheld } from "./withheld.js";

export { respond } from "./rest.js";
export type { RestHandler, RestRequest, RestResponse } from "./rest.js";
export { Permission } from "./payloads.js";

// Captured at import, before a test can fake timers: a wait must still time out after a test
// calls vi.useFakeTimers() to move the bot's clock.
const realSetImmediate = globalThis.setImmediate;

/** A file a member uploads: in a post, or as a command's attachment option. */
export interface FileUpload {
  name: string;
  data: Uint8Array;
  /**
   * What Discord calls it, for an extension the kit doesn't know. Discord goes by the extension, so a
   * name without one has no type.
   */
  contentType?: string | undefined;
}

/** `bits` as the permission names a test author knows, e.g. "ManageGuild, BanMembers". */
export function permissionNames(bits: bigint) {
  const names = Object.entries(Permission)
    .filter(([, bit]) => bit !== 0n && (bits & bit) === bit)
    .map(([name]) => name);
  return names.length ? names.join(", ") : String(bits);
}

/** What a member posts: text, files, stickers, and the message it replies to. */
export interface UserMessage {
  content?: string | undefined;
  files?: FileUpload[] | undefined;
  /** Up to 3 of the server's own, from `member.addSticker`, or of Discord's, by id. */
  stickers?: readonly { readonly id: string }[] | undefined;
  replyTo?: APIMessage | undefined;
}

/** What another bot posts: what a member can, embeds and components. */
export interface BotMessage extends UserMessage {
  /** Plain objects or discord.js builders. */
  embeds?: readonly (APIEmbed | { toJSON(): APIEmbed })[] | undefined;
  /**
   * Rows of buttons and menus, or containers, sections and text displays, which take the place of
   * `content` and `embeds`. Plain objects or discord.js builders.
   */
  components?:
    | readonly (
        | APIMessageTopLevelComponent
        | { toJSON(): APIMessageTopLevelComponent }
      )[]
    | undefined;
}

/** What another bot changes in its message. What it leaves out stays. */
export type BotEdit = Pick<BotMessage, "content" | "embeds" | "components">;

export interface DiscordMockOptions {
  /** Privileged intents enabled "in the developer portal". Default: all three. */
  privilegedIntents?: number;
  /** How many shards GET /gateway/bot recommends. Default: 1. */
  shards?: number;
  /** Discord voids an interaction not acknowledged within 3s. */
  interactionDeadlineMs?: number;
  /** A permission the bot goes without, whatever grants it. */
  withheld?: bigint | undefined;
}

type InteractionState = "pending" | "deferred" | "replied" | "modal";

/**
 * How long a run waits on a bot that keeps sending requests without showing its reply. Discord keeps
 * the token for 15 minutes; this bounds a test, not the bot, and is set above the slowest flow the
 * trials hit (TitanBot's /poll, about 5s of spaced reactions).
 */
const MAX_BUSY_WAIT_MS = 10_000;

/**
 * Event-loop turns a quiet spell must last before waitForIdle counts it. The bot runs in this process,
 * and after a stall Node runs due timers before it reads I/O that arrived meanwhile (the timers phase
 * comes before the poll phase), so a quiet timer can fire while the bot's next request or a Dispatch
 * is already waiting to be read. Each turn polls I/O once. With no window at all, the collector test
 * failed 8 runs in 10 without these turns and passed 10 in 10 with three.
 */
const QUIET_CONFIRM_TURNS = 3;

/** interactions/receiving-and-responding: "Interaction tokens are valid for 15 minutes". */
const INTERACTION_TOKEN_MS = 15 * 60_000;

/** A command's name with its subcommand group and subcommand: "ticket panel create". */
function fullName(data: APIApplicationCommandInteractionData): string {
  const names = [data.name];
  let options = "options" in data ? data.options : undefined;
  for (;;) {
    const sub = options?.find(
      (option) =>
        option.type === ApplicationCommandOptionType.Subcommand ||
        option.type === ApplicationCommandOptionType.SubcommandGroup,
    );
    if (!sub) return names.join(" ");
    names.push(sub.name);
    options = "options" in sub ? sub.options : undefined;
  }
}

/** A user-triggered interaction, and what the bot did with it. */
export class InteractionRun extends EventEmitter<{ change: [] }> {
  state: InteractionState = "pending";
  /** The callback type the bot answered with (4 = reply, 5 = defer, 7 = update, ...). */
  responseType?: InteractionResponseType;
  /** What @original points at: the reply, or the clicked message for component updates. */
  originalMessage?: APIMessage;
  ephemeral = false;
  /** The modal the bot opened (callback type 9), while state is "modal". */
  modal?: APIModalInteractionResponseCallbackData;
  /** The choices the bot suggested (callback type 8) to an autocomplete interaction. */
  choices?: { name: string; value: string | number }[];
  readonly followups: APIMessage[] = [];
  /** The command it ran, with its subcommand group and subcommand. */
  commandName?: string;
  /** The message or the user a context-menu command was used on. */
  target?: { message: string } | { user: string };
  // Discord's deadlines run on its clock, which a starved bot process can't slow: wall time, and
  // what the test skipped.
  readonly createdAt = botNow();
  /** The test's action it came from, as `Failures` counts them. */
  readonly action: number | undefined;

  constructor(
    private mock: DiscordMock,
    readonly id: string,
    readonly token: string,
    readonly type: InteractionType,
    /** The user who triggered it. */
    readonly userId: string,
    readonly channelId: string,
    readonly guildId?: string,
    /** The message whose button, select or form this is. As it last was, once it's deleted. */
    readonly source?: APIMessage,
  ) {
    super();
    this.action = mock.rest.failures?.action;
    if (source) this.originalMessage = source;
  }

  /** `originalMessage`, unless it's gone: deleted by any route, or with its channel. */
  get original(): APIMessage | undefined {
    return this.originalMessage && this.mock.state.find(this.originalMessage);
  }

  /** Resolves when `predicate` holds, re-checked after every callback/edit/followup. */
  waitUntil(
    predicate: (run: this) => boolean,
    timeoutMs = 2_000,
  ): Promise<this> {
    return new Promise((resolve, reject) => {
      const check = () => {
        if (!predicate(this)) return;
        cleanup();
        resolve(this);
      };
      // Wall time: this waits out Discord's deadline, which a starved process can't stretch.
      const timer = wall.setTimeout(() => {
        cleanup();
        reject(
          new Error(
            `discordjs-test-kit: interaction ${this.id} still "${this.state}" after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);
      const cleanup = () => {
        wall.clearTimeout(timer);
        this.off("change", check);
      };
      this.on("change", check);
      check();
    });
  }

  /**
   * Resolves when `predicate` holds. Once the bot has sent no request and received no dispatch for
   * `quietMs`, rejects ("fail") or resolves all the same ("settle"), rather than after a fixed time.
   * The quiet spell starts once a 429's Retry-After is over: @discordjs/rest sleeps until then.
   * A bot that never goes quiet (a polling loop) fails after `MAX_BUSY_WAIT_MS`, naming its latest
   * requests, instead of holding the test until the runner's own timeout.
   */
  private waitWhileBotActive(
    predicate: (run: this) => boolean,
    whenQuiet: "fail" | "settle" = "fail",
    // "settle" uses the quiet spell idle() uses.
    quietMs = whenQuiet === "fail" ? 2_000 : 100,
  ): Promise<this> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof runnable.setTimeout> | undefined;
      // Wall time: this bounds how long a test runs, whatever the machine's load.
      const { sleptBeforeMs } = this.mock.rest;
      let allowedMs = MAX_BUSY_WAIT_MS;
      const giveUp = () => {
        // The time discord.js slept through a 429 is Discord's, not the bot's.
        const grantedMs =
          MAX_BUSY_WAIT_MS + this.mock.rest.sleptMs - sleptBeforeMs - allowedMs;
        if (grantedMs > 0) {
          allowedMs += grantedMs;
          busy = wall.setTimeout(giveUp, grantedMs);
          return;
        }
        cleanup();
        const latest = this.mock.rest.log
          .slice(-3)
          .map((r) => `${r.method} ${r.path}`)
          .join(", ");
        reject(
          new Error(
            `discordjs-test-kit: the bot was still working ${MAX_BUSY_WAIT_MS / 1000}s after this interaction without showing a reply. Its latest requests: ${latest || "none"}`,
          ),
        );
      };
      let busy = wall.setTimeout(giveUp, MAX_BUSY_WAIT_MS);
      const arm = () => {
        runnable.clearTimeout(timer);
        if (this.mock.openRequests > 0) return;
        const limitedMs =
          whenQuiet === "fail"
            ? this.mock.rest.rateLimitLeftMs
            : this.mock.rest.sleepLeftMs;
        timer = runnable.setTimeout(() => {
          cleanup();
          if (whenQuiet === "settle") return resolve(this);
          reject(
            new Error(
              `discordjs-test-kit: the bot deferred, then went quiet for ${quietMs / 1000}s without editing in its reply, so the user still sees "thinking…". Either it never answers, or it waits longer than that on something the kit can't see, such as a timer or another service: make that quick in the test`,
            ),
          );
        }, limitedMs + quietMs);
      };
      const check = () => {
        arm();
        if (!predicate(this)) return;
        cleanup();
        resolve(this);
      };
      const cleanup = () => {
        runnable.clearTimeout(timer);
        wall.clearTimeout(busy);
        this.off("change", check);
        this.mock.activity.off("change", check);
      };
      this.on("change", check);
      // Not every request that settles it is the interaction's: message.delete() can remove the reply.
      this.mock.activity.on("change", check);
      check();
    });
  }

  /** Waits for the bot's first callback, within the deadline Discord gives it. */
  async acknowledged(): Promise<this> {
    // Discord gives the bot the whole deadline to acknowledge, so a shorter wait would fail a bot
    // that works on Discord. The margin covers the callback request landing just inside it.
    const deadlineMs = this.mock.interactionDeadlineMs;
    // What the Discord app shows for an unanswered autocomplete is from the app, not the docs.
    const appText =
      this.type === InteractionType.ApplicationCommandAutocomplete
        ? "Loading options failed"
        : "The application did not respond";
    const leftMs = Math.max(0, this.createdAt + deadlineMs + 250 - botNow());
    return this.waitUntil((r) => r.state !== "pending", leftMs).catch(() => {
      // A button that deletes its own message without answering the press: with the message gone,
      // there's nowhere for the app to say it failed (inferred, not checked).
      if (this.source && !this.original) return this;
      throw new Error(
        `discordjs-test-kit: the bot didn't answer within ${deadlineMs / 1000}s, so Discord shows the user "${appText}"`,
      );
    });
  }

  /**
   * Why the member is left without an answer, or undefined when they got one. Waits for one that may
   * still come, no longer than Discord would.
   */
  async unanswered(): Promise<string | undefined> {
    try {
      await this.acknowledged();
      // Not `this.modal`: the member who sent the form took it.
      if (this.state !== "modal" && !this.choices) await this.reply();
      return undefined;
    } catch (error) {
      return (error as Error).message.replace("discordjs-test-kit: ", "");
    }
  }

  /** The choices the bot suggested to this autocomplete interaction. */
  async suggestions(): Promise<{ name: string; value: string | number }[]> {
    await this.acknowledged();
    return this.choices!;
  }

  /** The visible reply: waits through a defer until the bot edits in real content. */
  async reply(timeoutMs?: number): Promise<APIMessage> {
    await this.acknowledged();
    if (this.state === "pending") return this.source!;
    if (this.modal)
      throw new Error(
        `discordjs-test-kit: the bot opened the form ${describeModal(this.modal)} instead of replying. Pass the values to fill it in`,
      );
    const visible = (r: this) =>
      !r.original ||
      (r.state === "replied" &&
        !((r.original.flags ?? 0) & MessageFlags.Loading));
    // After a defer, Discord keeps the interaction token for 15 minutes, so a fixed wait would fail
    // a bot that works on Discord (one adding ten reactions 500ms apart before it edits). The run
    // waits while the bot keeps talking to Discord, and gives up once it has gone quiet.
    // A deferred update (type 6) shows the user no "thinking…": the message just stays as it is
    // until the bot edits it, by this interaction or any other way. So the click is done once the
    // bot goes quiet, and the member sees the message as it then stands.
    if (this.responseType === InteractionResponseType.DeferredMessageUpdate) {
      await this.waitWhileBotActive(visible, "settle");
      return this.source!;
    }
    // The bot changed the message, then may have deleted it: closing a menu.
    if (this.responseType === InteractionResponseType.UpdateMessage)
      return this.source!;
    if (this.state === "deferred" && timeoutMs === undefined)
      await this.waitWhileBotActive(visible);
    else await this.waitUntil(visible, timeoutMs);
    // With the channel gone too (a ticket the bot closes), there's nowhere left to miss an answer.
    if (!this.original && this.mock.state.channels.has(this.channelId)) {
      // A bot that deferred in public answers an error in private: it deletes its reply and sends an
      // ephemeral follow-up, which is then what the user reads.
      const followup = () =>
        this.followups.map((m) => this.mock.state.find(m)).find((m) => m);
      await this.waitWhileBotActive(() => !!followup(), "settle");
      const answer = followup();
      if (answer) return answer;
      // "Thinking…" after a press, then gone: the member sees the message they pressed, changed or
      // not, as after a deferred update.
      if (this.source) return this.source;
      throw new Error(
        "discordjs-test-kit: the bot deleted its reply, so the user sees no answer",
      );
    }
    return this.originalMessage!;
  }
}

export class DiscordMock {
  readonly state = new DiscordState();
  /** What Discord shows under a message for the links a test described, by link. */
  readonly linkPreviews = new Map<string, LinkPreview>();
  readonly journal = new Journal(this);
  readonly rest = new RestRouter((request) => this.journal.request(request));
  // Real tokens start with the bot's id in base64, and bots such as Needle decode it to find their
  // application id. Shape inferred from tokens in the wild, not documented.
  /** Who owns the application in the developer portal; start's appOwner sets it to a member. */
  developerId = snowflake();
  readonly token = `${Buffer.from(this.state.applicationId).toString("base64").replace(/=+$/, "")}.${snowflake()}.mock`;
  readonly gateway: Gateway;
  /** The fake voice server bots' voice connections talk to; it starts on the first op 4. */
  readonly voiceServer = new VoiceServer((what) => void this.rest.gap(what));
  private server: Server;
  private closeHttps?: () => void;
  private interactions = new Map<string, InteractionRun>();
  /** REST requests the bot has open. With `activity`, tells when the bot has gone quiet. */
  private inFlight = 0;
  /**
   * Requests the bot has made that aren't answered yet. undici, which discord.js sends with, announces each
   * as it's made, before it reaches the server and counts as open: on a busy machine that can take longer
   * than a quiet spell.
   */
  private readonly sending = new Set<object>();
  /** While a skip waits on what a timer started, how long the bot has taken at most before a request. */
  private thinking = false;
  private longestThought = 0;
  private readonly stopWatchingRequests = this.watchRequests();
  readonly activity = new EventEmitter<{ change: [] }>();
  /** When the bot last sent a request, got an answer or was sent a dispatch, in runnable time. */
  private lastActivityAt = runnable.now();
  /** The wait for a quiet bot that members' actions are sharing. */
  settling: Promise<void> | undefined;
  readonly interactionDeadlineMs: number;
  readonly privilegedIntents: number;
  private readonly recommendedShards: number;
  apiUrl = "";

  /** Keeps the runnable clock advancing while this mock is open, for interaction deadlines. */
  private readonly releaseClock = runnable.hold();

  private readonly withheld: Withheld | undefined;
  /** Hears what the bot got wrong without Discord answering, so without an error. */
  onMistake: ((what: string) => void) | undefined;

  constructor(options: DiscordMockOptions = {}) {
    if (options.withheld !== undefined)
      this.withheld = new Withheld(this.state, options.withheld);
    this.interactionDeadlineMs = options.interactionDeadlineMs ?? 3_000;
    this.recommendedShards = options.shards ?? 1;
    this.privilegedIntents =
      options.privilegedIntents ??
      GatewayIntentBits.GuildMembers |
        GatewayIntentBits.GuildPresences |
        GatewayIntentBits.MessageContent;
    this.activity.on("change", () => {
      this.lastActivityAt = runnable.now();
    });
    this.gateway = new Gateway(this.state, {
      token: this.token,
      privilegedIntents: this.privilegedIntents,
      recordGap: (what) => void this.rest.gap(what),
      recordMistake: (what) => this.onMistake?.(what),
      onDispatch: (t, d) => {
        this.journal.dispatch(t, d);
        this.activity.emit("change");
      },
      onVoiceStateUpdate: (d, reply) =>
        void botVoiceStateUpdate(this, d, reply).catch((error: Error) =>
          this.rest.gap(error.message),
        ),
    });
    this.server = createServer((req, res) => {
      this.inFlight++;
      this.activity.emit("change");
      res.on("close", () => {
        this.inFlight--;
        this.activity.emit("change");
      });
      const handled = () =>
        this.rest.handle(req, res, /^\/api(\/v\d+)?/).catch(failed);
      const failed = (error: Error) => {
        // Bots often swallow a failed request, so the 500 alone would let the test pass.
        this.rest.gap(`${req.method} ${req.url} (failed here: ${error.stack})`);
        res.writeHead(500).end(String(error));
      };
      if (!eventsComeAfter(req.method!, req.url!)) return void handled();
      // The bot isn't idle while an event is still on its way.
      this.inFlight++;
      void this.gateway
        .afterAnswer(handled, () => readByBot(res))
        .then(() => {
          this.inFlight--;
          this.activity.emit("change");
        });
    });
    this.server.on("upgrade", (req, socket, head) =>
      this.gateway.upgrade(req, socket, head),
    );
    showLinkPreviews(this);
    this.registerRoutes();
  }

  async listen(): Promise<this> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = this.server.address() as AddressInfo;
    this.apiUrl = `http://127.0.0.1:${port}/api`;
    // Discord's files are at https urls. TLS is set up with the first url handed out, since most
    // tests never need one. Older Node can't trust the kit's certificate and gets http.
    let cdnUrl: string | undefined;
    this.state.cdnUrl = () => {
      if (cdnUrl) return cdnUrl;
      if (canTrustCertificates) this.closeHttps = answerHttps(this.server);
      return (cdnUrl = `${canTrustCertificates ? "https" : "http"}://127.0.0.1:${port}`);
    };
    this.gateway.url = `ws://127.0.0.1:${port}/gateway`;
    return this;
  }

  /** Spread into `new Client({...})`. Points REST here; the gateway URL follows from GET /gateway/bot. */
  get clientOptions() {
    return { rest: { api: this.apiUrl } };
  }

  async close() {
    this.releaseClock();
    this.stopWatchingRequests();
    this.sending.clear();
    this.voiceServer.close();
    this.gateway.close();
    this.server.closeAllConnections();
    this.closeHttps?.();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** msw-style override for one route; checked before the stateful handlers. Return undefined to fall through. */
  use(
    method: string,
    path: string,
    handler: RestHandler,
    opts?: { once?: boolean },
  ): () => void {
    return this.rest.use(method, path, handler, opts);
  }

  /** Whether a request to `path` answers an interaction, rather than posts by a webhook of the bot's own. */
  answersInteraction(path: string): boolean {
    return [...this.interactions.values()].some(({ token }) =>
      path.includes(token),
    );
  }

  /** Each interaction so far whose member got no answer, and why. */
  async unanswered() {
    const runs = [...this.interactions.values()];
    const reasons = await Promise.all(runs.map((run) => run.unanswered()));
    return runs.flatMap((run, i) =>
      reasons[i] ? [{ run, reason: reasons[i] }] : [],
    );
  }

  /** Throws if the bot hit a route the mock doesn't implement: the mock can't vouch for that code path. */
  assertNoUnhandledRequests() {
    if (this.rest.unhandled.length) {
      throw new Error(
        `discordjs-test-kit: unhandled requests:\n  ${this.rest.unhandled.join("\n  ")}`,
      );
    }
  }

  // ---- world building -------------------------------------------------------

  /** An account made `ageDays` ago. A bot reads its age off the id (reference#snowflakes). */
  createUser(username: string, opts: { bot?: boolean; ageDays?: number } = {}) {
    return this.state.createUser({
      username,
      bot: opts.bot,
      id: snowflake(Date.now() - (opts.ageDays ?? 0) * 86_400_000),
    });
  }

  // World changes after the bot connected are announced like Discord announces them, so
  // the bot's cache follows: GUILD_CREATE, CHANNEL_CREATE, GUILD_MEMBER_ADD (the last needs
  // GUILD_MEMBERS, docs.discord.food/gateway/gateway-events#guild-member-add).

  createGuild(
    name: string,
    {
      shard,
      ...opts
    }: {
      ownerId?: string;
      community?: boolean;
      gradientRoles?: boolean;
      boostLevel?: BoostLevel;
      shard?: number;
    } = {},
  ) {
    const guild = this.state.createGuild({
      name,
      ...opts,
      ...(shard !== undefined && { id: this.unusedIdOnShard(shard) }),
    });
    // A guild built after grantBot added the bot through the same invite link, so the bot gets the
    // same role there (topics/oauth2#bot-authorization-flow: the permissions are granted on join).
    if (this.invitePermissions !== undefined)
      this.addBotRole(guild, this.invitePermissions);
    this.gateway.announceGuild(guild);
    return guild;
  }

  /** Ids on one shard share their time for minutes, so one can come back after 4096 others. */
  private unusedIdOnShard(shard: number): string {
    let id: string;
    do id = snowflakeOnShard(shard, this.recommendedShards);
    while (this.state.guilds.has(id));
    return id;
  }

  /** A category; pass it as `parent` to `createTextChannel`. */
  createCategory(guild: GuildRecord, name: string) {
    return this.announceChannel(
      this.state.createCategoryChannel(guild.id, { name }),
    );
  }

  createTextChannel(
    guild: GuildRecord,
    name: string,
    opts: { parent?: APIChannel } = {},
  ) {
    return this.announceChannel(
      this.state.createTextChannel(guild.id, {
        name,
        parentId: opts.parent?.id,
      }),
    );
  }

  /** An announcement channel: other servers' channels can follow it, and posts get crossposted. */
  createAnnouncementChannel(guild: GuildRecord, name: string) {
    return this.announceChannel(
      this.state.createTextChannel(guild.id, { name, announcement: true }),
    );
  }

  /** A voice channel: members join it with `joinVoice`. */
  createVoiceChannel(guild: GuildRecord, name: string) {
    return this.announceChannel(
      this.state.createVoiceChannel(guild.id, { name }),
    );
  }

  /** A stage channel: a voice channel members can make live with a topic. */
  createStageChannel(guild: GuildRecord, name: string) {
    return this.announceChannel(
      this.state.createVoiceChannel(guild.id, { name, stage: true }),
    );
  }

  /**
   * `user` joins voice channel `channel`, moves to it, or leaves voice with null. They need View
   * Channel and Connect there, as the Discord app does, and a place left or Move Members.
   */
  joinVoice(guild: GuildRecord, user: APIUser, channel: APIChannel | null) {
    if (channel) {
      const perms = computePermissions(this.state, guild, user.id, channel);
      const needed = Permission.ViewChannel | Permission.Connect;
      if ((perms & needed) !== needed)
        throw new Error(
          `discordjs-test-kit: ${user.username} can't join ${channel.name ?? channel.id} without View Channel and Connect`,
        );
      if (isFull(this, guild, user.id, channel))
        throw new Error(
          `discordjs-test-kit: ${user.username} can't join ${channel.name ?? channel.id}: it's full`,
        );
    }
    if (!channel && !this.state.voiceStates.get(guild.id)?.has(user.id))
      throw new Error(`discordjs-test-kit: ${user.username} isn't in voice`);
    setVoiceState(this, guild, user.id, { channelId: channel?.id ?? null });
  }

  /** A forum with these tags: users post in it with `as(user).forumPost()`. */
  createForum(guild: GuildRecord, name: string, tags: string[] = []) {
    return this.announceChannel(
      this.state.createForumChannel(guild.id, { name, tags }),
    );
  }

  /**
   * A moderator locks `thread`: it stays open, but only MANAGE_THREADS can unarchive it once
   * archived (topics/threads). Announced as THREAD_UPDATE with the full channel.
   */
  lockThread(thread: APIChannel, by?: AuditedBy) {
    const record = this.state.requireChannel(thread.id);
    if (!("thread_metadata" in record) || !record.thread_metadata)
      throw new Error(`discordjs-test-kit: ${thread.id} is not a thread`);
    const before = channelFacts(record);
    record.thread_metadata.locked = true;
    this.gateway.dispatch(
      GatewayDispatchEvents.ThreadUpdate,
      record,
      GatewayIntentBits.Guilds,
    );
    if (by)
      auditChange(
        this,
        this.state.requireGuild(record.guild_id!),
        AuditLogEvent.ThreadUpdate,
        record.id,
        { before, after: channelFacts(record) },
        by,
      );
    return record;
  }

  /**
   * Archive `thread`, as Discord does to an inactive one. docs.discord.food/topics/threads:
   * archiving sets archive_timestamp and is announced as THREAD_UPDATE with the full channel.
   */
  archiveThread(thread: APIChannel) {
    const record = this.state.requireChannel(thread.id);
    if (!("thread_metadata" in record) || !record.thread_metadata)
      throw new Error(`discordjs-test-kit: ${thread.id} is not a thread`);
    // "A pinned thread will not auto-archive" (topics/threads).
    if ((record.flags ?? 0) & ChannelFlags.Pinned)
      throw new Error(
        `discordjs-test-kit: ${record.name} is pinned, so Discord never archives it for inactivity`,
      );
    setArchived(record, true);
    this.gateway.dispatch(
      GatewayDispatchEvents.ThreadUpdate,
      record,
      GatewayIntentBits.Guilds,
    );
    return record;
  }

  addMember(guild: GuildRecord, user: APIUser, opts: Joining = {}) {
    const member = this.state.addMember(guild.id, user.id, opts);
    watchProfile(this, guild, member);
    this.gateway.dispatch(
      GatewayDispatchEvents.GuildMemberAdd,
      { ...member, guild_id: guild.id },
      GatewayIntentBits.GuildMembers,
    );
    if (user.bot) announceIntegration(this, guild, user);
    return member;
  }

  /**
   * `user` joins through the invite `code`: its uses go up, then GUILD_MEMBER_ADD. An invite that
   * reaches max_uses is deleted, with INVITE_DELETE (inferred, not checked). Expiry by max_age isn't
   * modelled.
   */
  joinWithInvite(
    guild: GuildRecord,
    code: string,
    user: APIUser,
    opts: Joining = {},
  ) {
    const invite = this.state.invites.get(code);
    if (invite?.guildId !== guild.id)
      throw new Error(
        `discordjs-test-kit: ${guild.name} has no invite ${code}; it may be used up or deleted`,
      );
    const { invites_disabled_until: paused } = guild.incidents ?? {};
    if (paused && Date.parse(paused) > Date.now())
      throw new Error(
        `discordjs-test-kit: ${user.username} can't join ${guild.name}: its invites are paused until ${paused}`,
      );
    if (guild.invitesPaused)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't join ${guild.name}: its invites are paused`,
      );
    if (invite.targets && !invite.targets.userIds.includes(user.id))
      throw new Error(
        `discordjs-test-kit: ${user.username} can't join ${guild.name} with invite ${code}: it's for the users the bot listed only`,
      );
    invite.uses += 1;
    guild.joinedWith.set(user.id, { code, inviterId: invite.inviterId });
    // That they join with the roles, rather than get them a moment later, is inferred, not checked.
    const roles = [...(opts.roles ?? []), ...(invite.roleIds ?? [])];
    const member = this.addMember(guild, user, { ...opts, roles });
    if (invite.max_uses !== 0 && invite.uses >= invite.max_uses)
      deleteInvite(this, invite);
    return member;
  }

  /**
   * `user` sets their server nickname in `guild` (null clears it). Discord's docs,
   * gateway-events#guild-member-update: GUILD_MEMBER_UPDATE with the member and guild_id,
   * sent only with GUILD_MEMBERS.
   */
  setNickname(guild: GuildRecord, user: APIUser, nick: string | null) {
    const member = this.state.guilds.get(guild.id)?.members.get(user.id);
    if (!member)
      throw new Error(
        `discordjs-test-kit: ${user.username} isn't a member of ${guild.name}`,
      );
    member.nick = nick;
    watchProfile(this, guild, member);
    this.announceMember(guild, member);
  }

  /**
   * GUILD_MEMBER_UPDATE, with no deaf or mute, unlike REST's member (seen in the contract run). The
   * bot's own reaches it without GUILD_MEMBERS: the contract run got one, on the Guilds intent alone,
   * when the bot changed its nickname.
   */
  announceMember(guild: GuildRecord, member: APIGuildMember) {
    this.gateway.dispatch(
      GatewayDispatchEvents.GuildMemberUpdate,
      { ...member, deaf: undefined, mute: undefined, guild_id: guild.id },
      member.user.id === this.state.bot.id
        ? GatewayIntentBits.Guilds
        : GatewayIntentBits.GuildMembers,
    );
  }

  /**
   * `user` changes their display name (global_name). docs.discord.food/gateway/gateway-events#guild-member-update:
   * GUILD_MEMBER_UPDATE "will also fire when the user object of a guild member changes", so each
   * guild they share with the bot announces it, with GUILD_MEMBERS. discord.js turns the changed
   * user into `userUpdate` (actions/GuildMemberUpdate.js).
   */
  setDisplayName(user: APIUser, name: string | null) {
    user.global_name = name;
    for (const guild of this.state.guilds.values()) {
      const member = guild.members.get(user.id);
      if (!member) continue;
      watchProfile(this, guild, member);
      this.announceMember(guild, member);
    }
  }

  renameGuild(guild: GuildRecord, name: string, executorId: string) {
    this.editGuild(guild, { name }, { id: executorId });
  }

  /**
   * Changes `guild`, by `by`: a bot in it hears GUILD_UPDATE with the guild
   * (gateway-events#guild-update), and the audit log gets a GUILD_UPDATE entry (audit-log events: "Server
   * settings were updated") with each field that changed. Nothing happens when none did (inferred).
   */
  editGuild(
    guild: GuildRecord,
    {
      name = guild.name,
      community = guild.community,
      invitesPaused = guild.invitesPaused,
      ...settings
    }: GuildChanges,
    by: { id: string; reason?: string | undefined },
  ) {
    const before = { name: guild.name, ...guild.settings };
    const after = { ...before, name, ...settings };
    const changes = (Object.keys(after) as (keyof typeof after)[])
      .filter((key) => after[key] !== before[key])
      .map((key) => ({
        key,
        old_value: before[key],
        new_value: after[key],
      })) as unknown as APIAuditLogChange[];
    const turned =
      community !== guild.community || invitesPaused !== guild.invitesPaused;
    if (!changes.length && !turned) return;
    Object.assign(guild, { community, invitesPaused });
    // How the audit log names a feature turned on isn't documented, so that leaves no entry.
    if (!changes.length) return this.announceGuild(guild);
    guild.name = name;
    Object.assign(guild.settings, settings);
    recordAudit(this, guild, {
      action_type: AuditLogEvent.GuildUpdate,
      user_id: by.id,
      target_id: guild.id,
      changes,
      reason: by.reason,
    });
    this.announceGuild(guild);
  }

  private announceGuild(guild: GuildRecord) {
    if (this.state.botIn(guild.id))
      this.gateway.dispatch(
        GatewayDispatchEvents.GuildUpdate,
        guildUpdatePayload(guild),
        GatewayIntentBits.Guilds,
      );
  }

  /**
   * `user` leaves `guild` (or is kicked or banned). Discord's docs, gateway-events#guild-member-remove:
   * GUILD_MEMBER_REMOVE { guild_id, user }, sent only with GUILD_MEMBERS.
   */
  removeMember(guild: GuildRecord, user: APIUser) {
    forgetVoiceState(this, guild, user.id);
    if (!this.state.guilds.get(guild.id)?.members.delete(user.id))
      throw new Error(
        `discordjs-test-kit: ${user.username} isn't a member of ${guild.name}`,
      );
    this.gateway.dispatch(
      GatewayDispatchEvents.GuildMemberRemove,
      { guild_id: guild.id, user },
      GatewayIntentBits.GuildMembers,
    );
    if (user.bot) removeIntegration(this, guild, user);
  }

  /**
   * Moderator `executor` kicks or bans `target`, as from the Discord app: they need Kick or Ban
   * Members, and their highest role above the target's unless they own the guild
   * (topics/permissions#permission-hierarchy). The bot sees the member leave, the ban, and the audit
   * log entry naming `executor`.
   */
  moderate(
    guild: GuildRecord,
    executor: APIUser,
    target: APIUser,
    action: "kick" | "ban",
    reason?: string,
  ) {
    const needed =
      action === "kick" ? Permission.KickMembers : Permission.BanMembers;
    const allowed =
      (computePermissions(this.state, guild, executor.id) & needed) !== 0n &&
      outranks(guild, executor.id, target.id);
    if (!allowed)
      throw new Error(
        `discordjs-test-kit: ${executor.username} can't ${action} ${target.username}: it needs ${action === "kick" ? "Kick" : "Ban"} Members and a higher role`,
      );
    if (action === "kick") kickMember(this, guild, target, executor.id, reason);
    else banUser(this, guild, target, executor.id, reason);
  }

  /**
   * The bot leaves `guild`, or its admins kick it. docs.discord.food/resources/guild#leave-guild:
   * "Fires a Guild Delete and a Guild Member Remove Gateway event"; gateway-events#guild-delete:
   * without `unavailable`, "the user was removed from the guild". After that the bot hears
   * nothing from the guild. That its own session gets the member remove too is inferred, not checked.
   */
  removeBot(guild: GuildRecord) {
    const bot = this.state.bot;
    if (!this.state.botIn(guild.id))
      throw new Error(`discordjs-test-kit: the bot isn't in ${guild.name}`);
    this.gateway.dispatch(
      GatewayDispatchEvents.GuildMemberRemove,
      { guild_id: guild.id, user: bot },
      GatewayIntentBits.GuildMembers,
    );
    this.gateway.dispatch(
      GatewayDispatchEvents.GuildDelete,
      { id: guild.id },
      GatewayIntentBits.Guilds,
    );
    guild.members.delete(bot.id);
    this.voiceServer.end(guild.id, { alone: false });
    forgetVoiceState(this, guild, bot.id);
  }

  private announceChannel(channel: APIChannel) {
    this.withheld?.denyIn(channel);
    this.gateway.dispatch(
      GatewayDispatchEvents.ChannelCreate,
      channel,
      GatewayIntentBits.Guilds,
    );
    return channel;
  }

  /** A guild role with these permissions, given to `members`. */
  createRole(
    guild: GuildRecord,
    name: string,
    permissions: bigint,
    members: APIUser[] = [],
    botId?: string,
  ) {
    const role = this.state.createRole(guild.id, {
      name,
      permissions,
      ...(botId && { botId }),
    });
    // gateway-events#guild-role-create and #guild-member-update: a bot already connected hears
    // the role (GUILDS) and each member who got it (GUILD_MEMBERS). Without them discord.js keeps
    // the member's old roles, so GuildMember.permissions misses the new ones.
    this.gateway.dispatch(
      GatewayDispatchEvents.GuildRoleCreate,
      { guild_id: guild.id, role },
      GatewayIntentBits.Guilds,
    );
    for (const user of members) this.giveRole(guild, user, role.id);
    return role;
  }

  /** `user` gets the role: a bot already connected hears GUILD_MEMBER_UPDATE (GUILD_MEMBERS). */
  giveRole(guild: GuildRecord, user: APIUser, roleId: string) {
    this.state.assignRole(guild.id, user.id, roleId);
    this.announceMember(guild, guild.members.get(user.id)!);
  }

  /** What the bot's invite link grants, by every grantBot so far: guilds built later get it too. */
  private invitePermissions?: bigint;

  /** What the bot's invite link grants: a "bot" role with `permissions` in every guild, built or to come. */
  grantBot(permissions: bigint) {
    this.invitePermissions = (this.invitePermissions ?? 0n) | permissions;
    this.granted |= permissions;
    for (const guild of this.state.guilds.values()) {
      this.addBotRole(guild, permissions);
      for (const id of guild.channelIds)
        this.withheld?.denyIn(this.state.requireChannel(id));
    }
  }

  /** Every permission the test gave the bot, wherever it holds it. */
  granted = EVERYONE_PERMISSIONS;

  private addBotRole(guild: GuildRecord, permissions: bigint) {
    const { bot } = this.state;
    const held = this.withheld?.from(permissions) ?? permissions;
    this.createRole(guild, "bot", held, [bot], bot.id);
  }

  /** Deny (or allow) permissions for a role/member in a channel, as a channel overwrite. */
  setOverwrite(
    channel: APIChannel,
    target: { id: string; type: 0 | 1 },
    perms: { allow?: bigint; deny?: bigint },
    by?: AuditedBy,
  ) {
    if (!("permission_overwrites" in channel))
      throw new Error("discordjs-test-kit: channel has no overwrites");
    const overwrites = (channel.permission_overwrites ??= []);
    const next = {
      id: target.id,
      type: target.type,
      allow: String(perms.allow ?? 0n),
      deny: String(perms.deny ?? 0n),
    };
    const i = overwrites.findIndex((o) => o.id === target.id);
    this.replaceOverwrites(
      channel,
      i === -1 ? [...overwrites, next] : overwrites.with(i, next),
      by,
    );
  }

  /**
   * Gives `channel` these overwrites, with a CHANNEL_UPDATE. A category's reach the channels in it that
   * had the same ones: "If the permissions in the category change, the child channels' permissions will
   * change too" (topics/permissions#permission-syncing). Each gets its own CHANNEL_UPDATE.
   */
  replaceOverwrites(
    channel: APIChannel,
    overwrites: APIOverwrite[],
    by?: AuditedBy,
  ) {
    const before = structuredClone(overwritesOf(channel));
    const synced =
      channel.type === ChannelType.GuildCategory
        ? this.childrenOf(channel).filter((child) =>
            sameOverwrites(overwritesOf(child), overwritesOf(channel)),
          )
        : [];
    for (const one of [...synced, channel]) {
      Object.assign(one, {
        permission_overwrites: structuredClone(overwrites),
      });
      this.withheld?.denyIn(one);
    }
    this.gateway.dispatchAll(
      GatewayDispatchEvents.ChannelUpdate,
      [...synced, channel],
      GatewayIntentBits.Guilds,
    );
    // That the channels a category syncs get no entries of their own is inferred, not checked.
    if (by && "guild_id" in channel)
      auditOverwrites(
        this,
        this.state.requireGuild(channel.guild_id!),
        channel.id,
        before,
        overwrites,
        by,
      );
  }

  /** The channels in the category `channel`. */
  private childrenOf(channel: APIChannel) {
    return this.state
      .requireGuild((channel as { guild_id: string }).guild_id)
      .channelIds.map((id) => this.state.requireChannel(id))
      .filter((c) => "parent_id" in c && c.parent_id === channel.id);
  }

  /**
   * Deletes the channel or thread, its scheduled events and its threads, and tells the bot; the audit log
   * names `by`.
   */
  deleteChannel(channel: APIChannel, by: AuditedBy) {
    const guild =
      "guild_id" in channel && channel.guild_id
        ? this.state.requireGuild(channel.guild_id)
        : undefined;
    const thread = "thread_metadata" in channel ? channel : undefined;
    if (guild) emptyVoiceChannel(this, guild, channel.id);
    // Its scheduled events go with it, without an event for them (test guild, 2026-12-29).
    for (const event of [...this.state.scheduledEvents.values()])
      if (event.channel_id === channel.id)
        this.state.deleteScheduledEvent(event.id);
    const settings = guild && { ...guild.settings };
    this.state.deleteChannel(channel.id);
    // A GUILD_UPDATE comes first when the server's settings named the channel (test guild, 2027-01-01).
    if (guild && !isDeepStrictEqual(settings, guild.settings))
      this.announceGuild(guild);
    if (thread) {
      // The message it started from comes first, without HAS_THREAD but with `thread` (test guild, 2027-01-01).
      const started = this.messagesIn(thread.parent_id!).find(
        ({ id }) => id === thread.id,
      );
      if (started)
        this.gateway.dispatchMessage("MESSAGE_UPDATE", { ...started, thread });
      this.gateway.dispatch(
        GatewayDispatchEvents.ThreadDelete,
        {
          id: thread.id,
          guild_id: thread.guild_id,
          parent_id: thread.parent_id,
          type: thread.type,
        },
        GatewayIntentBits.Guilds,
      );
    } else {
      this.gateway.dispatch(
        GatewayDispatchEvents.ChannelDelete,
        channel,
        GatewayIntentBits.Guilds,
      );
      // resources/channel#deleteclose-channel: "Deleting a category does not delete its child
      // channels; they will have their parent_id removed and a Channel Update Gateway event will
      // fire for each of them."
      if (channel.type === ChannelType.GuildCategory)
        for (const child of this.childrenOf(channel)) {
          Object.assign(child, { parent_id: null });
          this.announceUpdate(child);
        }
    }
    // The threads and overwrites that go with a channel get no entry (inferred, not checked).
    if (guild)
      auditChange(
        this,
        guild,
        thread ? AuditLogEvent.ThreadDelete : AuditLogEvent.ChannelDelete,
        channel.id,
        { before: channelFacts(channel) },
        by,
      );
  }

  /** `user` makes a text channel from the Discord app. */
  userCreatesChannel(
    user: APIUser,
    guild: GuildRecord,
    name: string,
    parent?: APIChannel,
  ) {
    this.requireInGuild(
      user,
      guild,
      Permission.ManageChannels,
      `create #${name}`,
    );
    if (
      channelEditError({ name, type: ChannelType.GuildText }, { created: true })
    )
      throw new Error(
        `discordjs-test-kit: ${user.username} can't create a channel named ${JSON.stringify(name)}: a name has 1 to 100 characters`,
      );
    const channel = this.createTextChannel(guild, name, {
      ...(parent && { parent }),
    });
    this.auditNewChannel(guild, channel, user);
    return channel;
  }

  /** `user` deletes the channel from the Discord app: Manage Channels in it. */
  userDeletesChannel(user: APIUser, channel: APIChannel) {
    this.requireMembership(
      user,
      channel,
      Permission.ManageChannels,
      "delete the channel",
    );
    this.deleteChannel(channel, user);
  }

  /** Throws unless `user` holds `needed` in the whole server. */
  private requireInGuild(
    user: APIUser,
    guild: GuildRecord,
    needed: bigint,
    action: string,
  ) {
    requireAcceptedRules(guild, user);
    const missing = needed & ~computePermissions(this.state, guild, user.id);
    if (missing)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't ${action}: it needs ${permissionNames(missing)}`,
      );
  }

  private auditNewChannel(
    guild: GuildRecord,
    channel: APIChannel,
    by: AuditedBy,
  ) {
    const overwrites = overwritesOf(channel);
    auditChange(
      this,
      guild,
      AuditLogEvent.ChannelCreate,
      channel.id,
      {
        after: {
          ...channelFacts(channel),
          ...(overwrites.length && {
            permission_overwrites: structuredClone(overwrites),
          }),
        },
      },
      by,
    );
  }

  announceUpdate(channel: APIChannel) {
    this.gateway.dispatch(
      GatewayDispatchEvents.ChannelUpdate,
      channel,
      GatewayIntentBits.Guilds,
    );
  }

  // ---- assertions -----------------------------------------------------------

  messagesIn(channel: APIChannel | string): APIMessage[] {
    return (
      this.state.messages.get(
        typeof channel === "string" ? channel : channel.id,
      ) ?? []
    );
  }

  /**
   * The messages the channel routes show the bot. An ephemeral message "is only visible to the user
   * who invoked the interaction" (resources/message#message-object-message-flags), so it isn't in
   * the channel's history; the bot reaches it only through its interaction's webhook. Inferred, not
   * checked against Discord.
   */
  historyIn(channel: APIChannel | string): APIMessage[] {
    return this.messagesIn(channel).filter(
      (m) => !((m.flags ?? 0) & MessageFlags.Ephemeral),
    );
  }

  /**
   * Resolves once the bot has had no REST request open and been sent no Dispatch for `quietMs`. A
   * request that discord.js holds until a 429's Retry-After is over counts as open, unless
   * `throughRateLimits` is false.
   * A heuristic: a bot that thinks longer than `quietMs` before its first request looks idle.
   * The spell must then last `QUIET_CONFIRM_TURNS` turns of the event loop.
   */
  waitForIdle(
    opts: {
      quietMs?: number;
      timeoutMs?: number;
      throughRateLimits?: boolean;
    } = {},
  ): Promise<void> {
    const { quietMs = 100, timeoutMs = 2_000, throughRateLimits = true } = opts;
    return new Promise((resolve, reject) => {
      let quiet: ReturnType<typeof runnable.setTimeout> | undefined;
      // Bumped by every change, so a confirmation started before it no longer counts.
      let generation = 0;
      const confirm = (turns: number, started: number) => {
        if (started !== generation) return;
        if (turns === 0) {
          cleanup();
          return resolve();
        }
        realSetImmediate(() => confirm(turns - 1, started));
      };
      // The quiet spell counts from the bot's last activity: a bot already quiet that long needs
      // no further wait.
      const restart = () => {
        generation++;
        runnable.clearTimeout(quiet);
        const started = generation;
        if (this.openRequests > 0) return;
        const asleep = throughRateLimits ? this.rest.sleepLeftMs : 0;
        const left =
          asleep > 0
            ? asleep + quietMs
            : quietMs - (runnable.now() - this.lastActivityAt);
        // Already quiet long enough: a 0ms timer would still cost a timer phase (1ms in Node).
        if (left <= 0) confirm(QUIET_CONFIRM_TURNS, started);
        else
          quiet = runnable.setTimeout(
            () => confirm(QUIET_CONFIRM_TURNS, started),
            left,
          );
      };
      const stopDeadline = this.deadline(timeoutMs, throughRateLimits, () => {
        cleanup();
        reject(
          new Error(
            `discordjs-test-kit: the bot was still busy after ${timeoutMs / 1000}s (${this.openRequests} requests open)`,
          ),
        );
      });
      const cleanup = () => {
        generation++;
        runnable.clearTimeout(quiet);
        stopDeadline();
        this.activity.off("change", restart);
      };
      this.activity.on("change", restart);
      restart();
    });
  }

  /**
   * Calls `late` after `ms` of runnable time, plus what discord.js spent waiting out rate limits meanwhile.
   * Returns a function that calls it off.
   */
  private deadline(ms: number, throughRateLimits: boolean, late: () => void) {
    const { sleptBeforeMs } = this.rest;
    let allowedMs = ms;
    let timer: ReturnType<typeof runnable.setTimeout>;
    const check = () => {
      const grantedMs = throughRateLimits
        ? ms + this.rest.sleptMs - sleptBeforeMs - allowedMs
        : 0;
      if (grantedMs <= 0) return late();
      allowedMs += grantedMs;
      timer = runnable.setTimeout(check, grantedMs);
    };
    timer = runnable.setTimeout(check, ms);
    return () => runnable.clearTimeout(timer);
  }

  /** Requests the bot is waiting on, those still on their way here included. */
  get openRequests(): number {
    return Math.max(this.inFlight, this.sending.size);
  }

  /** Follows the bot's requests from the moment it makes them, until the function it returns is called. */
  private watchRequests(): () => void {
    const made = (message: unknown) => {
      const { request } = message as { request: { origin?: unknown } };
      // The API is at an http url, files at an https one, on the same port.
      const origin = String(request.origin).replace(/^https:/, "http:");
      if (`${origin}/api` !== this.apiUrl) return;
      this.sending.add(request);
      if (this.thinking)
        this.longestThought = Math.max(
          this.longestThought,
          runnable.now() - this.lastActivityAt,
        );
      this.activity.emit("change");
    };
    const answered = (message: unknown) => {
      const { request } = message as { request: object };
      if (this.sending.delete(request)) this.activity.emit("change");
    };
    // undici's docs, api/DiagnosticsChannel.
    const channels = [
      ["undici:request:create", made],
      ["undici:request:headers", answered],
      ["undici:request:error", answered],
    ] as const;
    for (const [name, listener] of channels) subscribe(name, listener);
    return () => {
      for (const [name, listener] of channels) unsubscribe(name, listener);
    };
  }

  /**
   * Moves the bot's clock `ms` forward, and waits after each timer that left work under way for the bot to
   * go quiet, so one timer's requests land before the next fires.
   *
   * A request made straight away is known at once. The bot may do something the kit can't see first, such as
   * a query. The wait for that shrinks as timers fire, so a long loop costs half a second in all, unless the bot
   * turns out to do such work: then it lasts three times as long as the bot took, for 2 seconds in all.
   */
  private async passTime(ms: number, quietMs: number): Promise<void> {
    let working = 0;
    let left = 2_000;
    this.longestThought = 0;
    await skip(ms, async () => {
      let spell = quietMs / ++working;
      if (left > 0 && this.longestThought * 3 > spell) {
        spell = Math.min(quietMs, this.longestThought * 3);
        left -= spell;
      }
      // What the bot answers a timer with is still to come, so the quiet spell counts from here.
      this.activity.emit("change");
      this.thinking = true;
      try {
        await this.waitForIdle({
          // Under a millisecond, the turns it always waits are enough.
          quietMs: spell < 1 ? 0 : spell,
          timeoutMs: MAX_BUSY_WAIT_MS,
        });
      } finally {
        this.thinking = false;
      }
    });
    await this.waitForIdle({ quietMs });
  }

  /** `passTime`, stopping where a subscription renews or ends. */
  async skipTime(ms: number, quietMs: number): Promise<void> {
    const until = Date.now() + ms;
    for (;;) {
      const due = nextPeriodEnd(this.state, until);
      if (!due) break;
      const left = Date.parse(due.current_period_end) - Date.now();
      if (left > 0) await this.passTime(left, quietMs);
      closePeriod(this, due);
    }
    await this.passTime(Math.max(0, until - Date.now()), quietMs);
  }

  /** The next message created or edited that matches `predicate`. */
  waitForMessage(
    predicate: (m: APIMessage) => boolean,
    opts: { timeoutMs?: number } = {},
  ): Promise<APIMessage> {
    return this.waitForState(
      ["messageCreate", "messageUpdate"],
      predicate,
      opts.timeoutMs,
    );
  }

  /** Resolves with the first thread created from now on that `predicate` accepts. */
  waitForThread(
    predicate: (thread: APIChannel) => boolean,
    opts: { timeoutMs?: number } = {},
  ): Promise<APIChannel> {
    return this.waitForState(["threadCreate"], predicate, opts.timeoutMs);
  }

  /**
   * Resolves with the first value `find` returns, checked now and after every request the bot
   * makes or dispatch it's sent: what the bot creates appears through its own requests.
   */
  waitFor<T>(
    find: () => T | undefined,
    opts: { timeoutMs?: number } = {},
  ): Promise<T> {
    const now = find();
    if (now) return Promise.resolve(now);
    return new Promise((resolve, reject) => {
      const check = () => {
        const found = find();
        if (!found) return;
        cleanup();
        resolve(found);
      };
      const stopDeadline = this.deadline(opts.timeoutMs ?? 2_000, true, () => {
        cleanup();
        reject(new Error("discordjs-test-kit: no match"));
      });
      const cleanup = () => {
        stopDeadline();
        this.activity.off("change", check);
      };
      this.activity.on("change", check);
    });
  }

  private waitForState<T extends APIMessage | APIChannel>(
    events: ("messageCreate" | "messageUpdate" | "threadCreate")[],
    predicate: (value: T) => boolean,
    timeoutMs = 2_000,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const listener = (value: T) => {
        if (!predicate(value)) return;
        cleanup();
        resolve(value);
      };
      const stopDeadline = this.deadline(timeoutMs, true, () => {
        cleanup();
        reject(new Error(`discordjs-test-kit: no match within ${timeoutMs}ms`));
      });
      const on = this.state.on.bind(this.state) as (
        event: string,
        fn: (value: T) => void,
      ) => void;
      const off = this.state.off.bind(this.state) as typeof on;
      const cleanup = () => {
        stopDeadline();
        for (const event of events) off(event, listener);
      };
      for (const event of events) on(event, listener);
    });
  }

  // ---- acting as a user -----------------------------------------------------

  as(user: APIUser) {
    return {
      sendMessage: (channel: APIChannel, message: string | BotMessage) =>
        this.userSendsMessage(
          user,
          channel,
          typeof message === "string" ? { content: message } : message,
        ),
      /** Adds a unicode emoji reaction, dispatched as MESSAGE_REACTION_ADD. */
      /** Deletes their own message, announced as MESSAGE_DELETE. */
      deleteOwnMessage: (message: APIMessage) =>
        this.userDeletesMessage(user, message),
      /** Edits their own message's text, announced as MESSAGE_UPDATE. */
      editOwnMessage: (message: APIMessage, edit: string | BotEdit) =>
        this.userEditsMessage(
          user,
          message,
          typeof edit === "string" ? { content: edit } : edit,
        ),
      react: (message: APIMessage, emoji: string) =>
        this.userReacts(user, message, emoji),
      unreact: (message: APIMessage, emoji: string) =>
        this.userRemovesReaction(user, message, emoji),
      /**
       * A new forum post: a thread plus its starter message, which shares the thread's id. `tags`
       * are the forum's tag names.
       */
      forumPost: (
        forum: APIChannel,
        post: UserMessage & { title: string; tags?: string[] },
      ) => this.userPostsInForum(user, forum, post),
      /** Starts a thread in `parent`, or from `message` there. */
      startThread: (
        parent: APIChannel,
        thread: { name: string; isPrivate?: boolean; message?: APIMessage },
      ) => this.userStartsThread(user, parent, thread),
      slashCommand: (
        channel: APIChannel,
        name: string,
        options: Record<string, unknown> = {},
      ) => this.userRunsCommand(user, channel, name, options),
      /**
       * Types `value` into option `focused` of `/name`, with `input` already filled: an
       * autocomplete interaction. Resolve `.suggestions()` for the bot's choices.
       */
      autocomplete: (
        channel: APIChannel,
        name: string,
        focused: string,
        value: string | number,
        input: Record<string, unknown> = {},
      ) =>
        this.userRunsCommand(
          user,
          channel,
          name,
          { ...input, [focused]: value },
          focused,
        ),
      /** Picks the app `name` from the context menu of a member (or user) or a message in `channel`. */
      contextMenu: (
        channel: APIChannel,
        target: APIUser | APIMessage,
        name: string,
      ) => this.userRunsContextMenu(user, channel, target, name),
      /** Presses the button labelled `button` (or showing that emoji, when it has no label), or the one at that position. */
      clickButton: (message: APIMessage, button: string | RegExp | Position) =>
        this.userClicksButton(user, message, button),
      /** Fills the form the bot opened in answer to `run`, by field label, and submits it. */
      submitForm: (run: InteractionRun, values: Record<string, FormValue>) =>
        this.userSubmitsForm(user, run, values),
      /** Picks the option labelled `label` from the string select on `message` that offers it. */
      selectOption: (
        message: APIMessage,
        label: string | RegExp | (string | RegExp)[],
        row?: number,
      ) => this.userSelectsOption(user, message, label, row),
      /**
       * Picks users, roles or channels, by id, in the user, role, mentionable or channel select on
       * `message` that accepts them.
       */
      pickEntities: (message: APIMessage, ids: string[], row?: number) =>
        this.userPicksEntities(user, message, ids, row),
      /** Votes for the answers labelled `labels` in `message`'s poll. */
      vote: (message: APIMessage, labels: string[]) => {
        this.requireVisibleTo(user, message);
        this.requireMembership(
          user,
          this.state.requireChannel(message.channel_id),
          0n,
          "vote",
        );
        vote(this, user, message, labels);
      },
      /** Takes back their vote in `message`'s poll. */
      removeVote: (message: APIMessage) => removeVote(this, user, message),
      /** Makes stage channel `channel` live with `topic`, as one of its moderators. */
      startStage: (channel: APIChannel, topic: string) =>
        startStage(this, user, channel, topic),
      /** Ends the live stage in `channel`, as one of its moderators. */
      endStage: (channel: APIChannel) => endStage(this, user, channel),
      /** Starts typing in `channel`: TYPING_START. */
      startTyping: (channel: APIChannel) => {
        this.requireMembership(user, channel, Permission.SendMessages, "type");
        announceTyping(this, user, channel);
      },
    };
  }

  /**
   * A member deletes their own message, or with Manage Messages someone else's, which the audit log
   * then shows (resources/message#delete-message).
   */
  private userDeletesMessage(user: APIUser, message: APIMessage) {
    const channel = this.state.requireChannel(message.channel_id);
    this.requireVisibleTo(user, message);
    const others = message.author.id !== user.id;
    const { guild } =
      this.requireMembership(
        user,
        channel,
        others ? Permission.ManageMessages : 0n,
        `delete ${shown(message)}`,
      ) ?? {};
    if (others && !guild)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't delete ${shown(message)}: only its author can in a DM`,
      );
    this.requireUnarchived(user, channel, `delete ${shown(message)}`);
    this.deleteMessage(message);
    if (others) auditDeletion(this, guild!, message, user.id);
  }

  /** topics/threads: in an archived thread, nothing is edited, deleted or reacted to. */
  private requireUnarchived(
    user: APIUser,
    channel: APIChannel,
    action: string,
  ) {
    if ("thread_metadata" in channel && channel.thread_metadata?.archived)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't ${action}: the thread is archived`,
      );
  }

  /**
   * topics/threads: a new message "will automatically unarchive the thread, unless the thread has been
   * locked by a moderator"; in a locked one, only those with Manage Threads write.
   */
  private requireUnlocked(user: APIUser, channel: APIChannel) {
    if (
      "thread_metadata" in channel &&
      channel.thread_metadata?.locked &&
      !(permissionsIn(this.state, user, channel) & Permission.ManageThreads)
    )
      throw new Error(
        `discordjs-test-kit: ${user.username} can't post: the thread "${(channel as { name?: string }).name}" is locked`,
      );
  }

  /**
   * A member edits their own message's text; a bot, its embeds and components too. Discord's docs,
   * topics/threads: no edits in an archived thread. Announced as MESSAGE_UPDATE with edited_timestamp set.
   */
  private userEditsMessage(user: APIUser, message: APIMessage, edit: BotEdit) {
    const channel = this.state.requireChannel(message.channel_id);
    this.requireMembership(
      user,
      channel,
      partsNeed(edit),
      `edit ${shown(message)}`,
    );
    if (message.author.id !== user.id)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't edit ${shown(message)}: it's not theirs`,
      );
    this.requireUnarchived(user, channel, `edit ${shown(message)}`);
    onlyTakes(user, "edit a message's", edit, [
      "content",
      ...(user.bot ? BOTS_ONLY : []),
    ]);
    const { embeds, components } = botParts(user, edit);
    const before = this.state.requireMessage(channel.id, message.id);
    const written = edit.content?.trim() ?? before.content;
    const flags =
      (before.flags ?? 0) | (components && isV2(components) ? V2 : 0);
    requireSendable(user, {
      content: written,
      embeds: embeds ?? before.embeds,
      components: components ?? before.components ?? [],
      flags,
    });
    const updated = this.state.updateMessage(channel.id, message.id, {
      content: written,
      ...(embeds && { embeds }),
      ...(components && { components, flags }),
      ...pingsOf(this.state, {
        channel,
        authorId: user.id,
        texts: [
          written,
          ...textDisplaysIn(components ?? before.components ?? []),
        ],
        repliedTo: message.referenced_message?.author,
      }),
    });
    this.gateway.dispatchMessage("MESSAGE_UPDATE", updated);
    addMentionedToPrivateThread(this, updated);
    return updated;
  }

  private userSendsMessage(
    user: APIUser,
    channel: APIChannel,
    input: BotMessage,
    /** Tells the bot of the forum post this message starts. */
    started?: () => void,
  ): APIMessage {
    // topics/permissions: SEND_MESSAGES, ATTACH_FILES, EMBED_LINKS, and READ_MESSAGE_HISTORY to reply
    // (resources/message#create-message). What sees a post's own thread is the forum's Send Messages.
    this.requireMembership(
      user,
      channel,
      (started ? 0n : Permission.SendMessages) | partsNeed(input),
      "post",
    );
    this.requireUnlocked(user, channel);
    onlyTakes(user, "post", input, [
      "content",
      "files",
      "stickers",
      "replyTo",
      ...(user.bot ? BOTS_ONLY : []),
    ]);
    const content = (input.content ?? "").trim();
    const { embeds = [], components = [] } = botParts(user, input);
    const flags = isV2(components) ? V2 : 0;
    requireSendable(user, { content, embeds, components, flags });
    const stickers = this.stickersPosted(user, channel, input.stickers ?? []);
    let message: APIMessage | undefined;
    // Only once AutoMod lets it through does the thread open.
    const post = () => {
      if ("thread_metadata" in channel && channel.thread_metadata?.archived)
        unarchive(this, channel);
      started?.();
      message = this.state.createMessage({
        channelId: channel.id,
        authorId: user.id,
        content,
        files: input.files?.map((file) => messageFile(file)),
        embeds,
        components,
        flags,
        stickers,
        replyTo: input.replyTo?.id,
        id: started && channel.id,
        pings: pingsOf(this.state, {
          channel,
          authorId: user.id,
          texts: [content, ...textDisplaysIn(components)],
          repliedTo: input.replyTo?.author,
        }),
      });
      this.gateway.dispatchMessage("MESSAGE_CREATE", message);
      addMentionedToPrivateThread(this, message);
      return message;
    };
    const guildId = "guild_id" in channel ? channel.guild_id : undefined;
    const verdict = guildId
      ? moderateMessage(
          this,
          this.state.requireGuild(guildId),
          user,
          channel,
          content,
          post,
        )
      : (post(), undefined);
    if (verdict)
      throw new Error(
        `discordjs-test-kit: AutoMod blocked ${user.username}'s message${verdict.blocked ? `: "${verdict.blocked}"` : ""}`,
      );
    return message!;
  }

  /**
   * The stickers a member's message carries, as the bot reads them. "Up to 3" is Discord's docs'
   * (resources/message#create-message). Another server's takes Nitro, which no member here has.
   */
  private stickersPosted(
    user: APIUser,
    channel: APIChannel,
    stickers: readonly { id: string }[],
  ): APIStickerItem[] {
    const guild =
      "guild_id" in channel && channel.guild_id
        ? this.state.requireGuild(channel.guild_id)
        : undefined;
    if (stickers.length > 3)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't post ${stickers.length} stickers: a message has up to 3`,
      );
    return stickers.map((sticker) => {
      const own = guild?.stickers.get(sticker.id);
      const item = own
        ? { id: own.id, name: own.name, format_type: own.format_type }
        : standardStickerItem(sticker.id);
      if (!item)
        throw new Error(
          `discordjs-test-kit: ${user.username} can't post the sticker ${JSON.stringify(sticker)}: ${guild ? `${guild.name} has no such sticker. Pass what addSticker returned` : "a DM takes only Discord's own"}`,
        );
      return item;
    });
  }

  /** The emoji a member reacts with: `👍`, `:name:` as they type it, or `<:name:id>`. */
  private emojiTyped(user: APIUser, message: APIMessage, text: string) {
    const channel = this.state.requireChannel(message.channel_id);
    const guild =
      "guild_id" in channel && channel.guild_id
        ? this.state.requireGuild(channel.guild_id)
        : undefined;
    const own = [...(guild?.emojis.values() ?? [])].find(
      ({ name }) => `:${name}:` === text,
    );
    const emoji = reactionEmoji(
      this.state,
      message,
      own ? `${own.name}:${own.id}` : text,
    );
    if (!emoji)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't react with ${quote(text)}: it isn't an emoji. For a server's own, pass the emoji addEmoji returned, or ":name:"`,
      );
    return emoji;
  }

  private userRemovesReaction(
    user: APIUser,
    message: APIMessage,
    typed: string,
  ) {
    const channel = this.state.requireChannel(message.channel_id);
    this.requireMembership(user, channel, 0n, "take back a reaction");
    this.requireUnarchived(user, channel, "take back a reaction");
    this.removeReaction(
      user.id,
      message,
      this.emojiTyped(user, message, typed),
    );
  }

  /**
   * Takes away `userId`'s reaction: docs.discord.food/gateway/gateway-events#message-reaction-remove,
   * on the same intents as the add. Nothing happens when they hadn't reacted with it.
   */
  removeReaction(userId: string, message: APIMessage, emoji: APIPartialEmoji) {
    const channel = this.state.requireChannel(message.channel_id);
    if (!this.state.removeReaction(channel.id, message.id, emoji, userId))
      return;
    const guildId = "guild_id" in channel ? channel.guild_id : undefined;
    this.gateway.dispatch(
      GatewayDispatchEvents.MessageReactionRemove,
      {
        user_id: userId,
        channel_id: channel.id,
        message_id: message.id,
        ...(guildId ? { guild_id: guildId } : {}),
        emoji,
        type: 0,
        burst: false,
      },
      guildId
        ? GatewayIntentBits.GuildMessageReactions
        : GatewayIntentBits.DirectMessageReactions,
    );
  }

  private userReacts(user: APIUser, message: APIMessage, typed: string) {
    const channel = this.state.requireChannel(message.channel_id);
    this.requireVisibleTo(user, message);
    const emoji = this.emojiTyped(user, message, typed);
    this.requireMembership(
      user,
      channel,
      reactionNeeds(message, emoji),
      "react",
    );
    this.requireUnarchived(user, channel, "react");
    this.addReaction(user, message, emoji);
  }

  private addReaction(
    user: APIUser,
    message: APIMessage,
    emoji: APIPartialEmoji,
  ) {
    const channel = this.state.requireChannel(message.channel_id);
    if (!this.state.addReaction(channel.id, message.id, emoji, user.id)) return;
    const guildId = "guild_id" in channel ? channel.guild_id : undefined;
    const member = guildId
      ? this.state.requireGuild(guildId).members.get(user.id)
      : undefined;
    // docs.discord.food/gateway/gateway-events#message-reaction-add; GUILD_MESSAGE_REACTIONS
    // in guilds, DIRECT_MESSAGE_REACTIONS in DMs.
    this.gateway.dispatch(
      GatewayDispatchEvents.MessageReactionAdd,
      {
        user_id: user.id,
        channel_id: channel.id,
        message_id: message.id,
        message_author_id: message.author.id,
        ...(guildId ? { guild_id: guildId } : {}),
        ...(member ? { member } : {}),
        emoji,
        type: 0,
        burst: false,
      },
      guildId
        ? GatewayIntentBits.GuildMessageReactions
        : GatewayIntentBits.DirectMessageReactions,
    );
  }

  private userPostsInForum(
    user: APIUser,
    forum: APIChannel,
    {
      title,
      tags = [],
      ...post
    }: UserMessage & { title: string; tags?: string[] },
  ) {
    if (!isForum(forum))
      throw new Error(`discordjs-test-kit: ${forum.id} isn't a forum`);
    // Start Thread in Forum or Media Channel: SEND_MESSAGES. Its message's own permissions are checked
    // here too, before the bot hears of the thread.
    this.requireMembership(
      user,
      forum,
      Permission.SendMessages | partsNeed(post),
      "post",
    );
    const available = forum.available_tags ?? [];
    const appliedTags = tags.map((name) => {
      const tag = available.find((t) => t.name === name);
      if (!tag)
        throw new Error(
          `discordjs-test-kit: ${forum.name} has no tag "${name}"${available.length ? `; it has ${available.map((t) => t.name).join(", ")}` : ""}`,
        );
      return tag.id;
    });
    const thread = this.state.createThread({
      parentId: forum.id,
      name: title,
      ownerId: user.id,
      appliedTags,
    });
    // docs.discord.food/gateway/gateway-events#thread-create: newly_created on creation.
    const announce = () =>
      this.gateway.dispatch(
        GatewayDispatchEvents.ThreadCreate,
        { ...thread, newly_created: true },
        GatewayIntentBits.Guilds,
      );
    try {
      const message = this.userSendsMessage(user, thread, post, announce);
      return { thread, message };
    } catch (error) {
      // AutoMod blocked it: no post (inferred, not checked).
      this.state.deleteChannel(thread.id);
      throw error;
    }
  }

  /**
   * Starts a thread in a text or announcement channel, or from `message` in one. topics/permissions:
   * CREATE_PUBLIC_THREADS, or CREATE_PRIVATE_THREADS.
   */
  private userStartsThread(
    user: APIUser,
    parent: APIChannel,
    {
      name,
      isPrivate = false,
      message,
    }: { name: string; isPrivate?: boolean; message?: APIMessage },
  ) {
    const type =
      parent.type === ChannelType.GuildAnnouncement
        ? ChannelType.AnnouncementThread
        : isPrivate
          ? ChannelType.PrivateThread
          : ChannelType.PublicThread;
    if (typeof name !== "string")
      throw new Error(
        `discordjs-test-kit: ${user.username} can't start a thread named ${JSON.stringify(name)}: pass the name as text`,
      );
    // Start Thread from Message: in a text channel "creates a PUBLIC_THREAD".
    if (isPrivate && message)
      throw new Error(
        `discordjs-test-kit: a thread started from a message is always public; ${user.username} can start a private one from the channel`,
      );
    if (
      (parent.type !== ChannelType.GuildText &&
        parent.type !== ChannelType.GuildAnnouncement) ||
      (isPrivate && type !== ChannelType.PrivateThread)
    )
      throw new Error(
        `discordjs-test-kit: a ${isPrivate ? "private " : ""}thread can't start in ${parent.name}`,
      );
    this.requireMembership(
      user,
      parent,
      isPrivate
        ? Permission.CreatePrivateThreads
        : Permission.CreatePublicThreads,
      "start a thread",
    );
    if (threadNameError(name))
      throw new Error(
        `discordjs-test-kit: a thread's name has 1 to 100 characters, and "${name}" has ${name.length}`,
      );
    if (message) {
      this.requireVisibleTo(user, message);
      if (this.state.channels.has(message.id))
        throw new Error(
          `discordjs-test-kit: ${shown(message)} already has a thread`,
        );
    }
    return openThread(this, {
      type,
      parent,
      name,
      ownerId: user.id,
      ...(message ? { message } : {}),
    });
  }

  /** `name` is the command as a user types it: "ladder", or "admin-config set" for a subcommand. */
  private userRunsCommand(
    user: APIUser,
    channel: APIChannel,
    name: string,
    input: Record<string, unknown>,
    focused?: string,
  ) {
    const [commandName, ...path] = name.split(" ");
    const guildId = "guild_id" in channel ? channel.guild_id : undefined;
    const command = this.state.findCommand(guildId, commandName!);
    if (!command) {
      const servers = [...this.state.commands.values()].some((commands) =>
        [...commands.values()].some((c) => c.name === commandName),
      );
      if (!guildId && servers)
        throw new Error(
          `discordjs-test-kit: ${user.username} can't use /${commandName} in a DM: the bot registered it in a server, and only global commands work in DMs`,
        );
      const registered = this.state
        .commandsVisibleIn(guildId)
        .map((c) => `/${c.name}`);
      // A refused registration (a guild id from a stale config, say) is the likelier cause than
      // none at all, and the bot may have swallowed the error.
      const refused = this.rest.log.find(
        (r) =>
          (r.method === "PUT" || r.method === "POST") &&
          /^\/applications\/[^/]+\/(guilds\/[^/]+\/)?commands$/.test(r.path) &&
          r.status >= 400,
      );
      const none = refused
        ? `The bot registered no commands: its ${refused.method} ${refused.path} was answered ${refused.status}`
        : "The bot registered no commands (it never PUT any to /applications/.../commands)";
      throw new Error(
        `discordjs-test-kit: /${commandName} isn't registered. ${registered.length ? `Registered: ${registered.join(", ")}` : none}`,
      );
    }
    const guild = guildId ? this.state.requireGuild(guildId) : undefined;
    this.requireCommandAllowed(
      user,
      channel,
      guild,
      command,
      `/${commandName}`,
    );
    const { options, leaf } = commandOptions(
      command.options ?? [],
      path,
      input,
      name,
      focused,
    );
    const attachments = this.uploadAttachmentOptions(
      options as CommandOption[],
      channel.id,
    );
    return this.dispatchInteraction(
      user,
      channel,
      focused === undefined
        ? InteractionType.ApplicationCommand
        : InteractionType.ApplicationCommandAutocomplete,
      {
        id: command.id,
        name: command.name,
        type: command.type,
        ...registeredTo(command),
        options,
        resolved: resolvedFor(
          this.state,
          leaf,
          input,
          guild,
          user.id,
          attachments,
        ),
      },
    );
  }

  /**
   * docs.discord.food/interactions/receiving-and-responding: an ATTACHMENT option's value is the
   * attachment's id, and the attachment itself is in `resolved.attachments`. The file is stored so
   * the bot can download it, like a posted one.
   */
  private uploadAttachmentOptions(
    options: CommandOption[],
    channelId: string,
  ): APIAttachment[] {
    return options.flatMap((option) => {
      if (option.options)
        return this.uploadAttachmentOptions(option.options, channelId);
      if (option.type !== ApplicationCommandOptionType.Attachment) return [];
      const { attachment } = this.state.serveFile(
        channelId,
        messageFile(option.value as FileUpload),
      );
      option.value = attachment.id;
      return [attachment];
    });
  }

  // Discord's docs, interactions/application-commands#permissions: default_member_permissions
  // is what a member needs to use the command; "0" leaves only admins. Discord hides it from
  // everyone else, so they can't run it at all.
  private requireCommandAllowed(
    user: APIUser,
    channel: APIChannel,
    guild: GuildRecord | undefined,
    command: APIApplicationCommand,
    shownName: string,
  ) {
    // Discord's docs, interactions/application-commands: `contexts` is where a global command can be
    // used, GUILD (0) or BOT_DM (1), and `dm_permission` its deprecated form; "Guild commands don't
    // support the BOT_DM interaction context". Discord's app hides the command elsewhere.
    const here = guild
      ? InteractionContextType.Guild
      : InteractionContextType.BotDM;
    const usableIn = command.guild_id
      ? [InteractionContextType.Guild]
      : (command.contexts ??
        (command.dm_permission === false
          ? [InteractionContextType.Guild]
          : undefined));
    if (usableIn && !usableIn.includes(here))
      throw new Error(
        `discordjs-test-kit: ${user.username} can't use ${shownName} in ${guild ? "a server: its contexts leave servers out" : "a DM: its contexts (or dm_permission) leave DMs out"}`,
      );
    if (!guild) return;
    // topics/permissions, USE_APPLICATION_COMMANDS: "Allows members to use application commands,
    // including slash commands and context menu commands". Buttons and menus don't name it.
    this.requireMembership(
      user,
      channel,
      Permission.UseApplicationCommands,
      `use ${shownName}`,
    );
    this.requireUnarchived(user, channel, `use ${shownName}`);
    // A command-level override for this very member decides, over default_member_permissions
    // (change-log, "Upcoming Application Command Permission Changes"). Role, @everyone, channel
    // and app-level overrides aren't enforced: their precedence is only in a flowchart image.
    const own = overridesFor(this, guild, command.id)?.find(
      (p) =>
        p.type === ApplicationCommandPermissionType.User && p.id === user.id,
    );
    if (own?.permission) return;
    if (own)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't use ${shownName}: an override denies them`,
      );
    if (command.default_member_permissions == null) return;
    const needed = BigInt(command.default_member_permissions);
    const has = computePermissions(this.state, guild, user.id, channel);
    const allowed =
      has === ALL_PERMISSIONS || (needed !== 0n && (has & needed) === needed);
    if (!allowed)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't use ${shownName}: ${needed === 0n ? "it's for administrators only (default member permissions 0)" : `it needs permissions ${permissionNames(needed)}`}`,
      );
  }

  // Discord's docs, interactions/application-commands#user-commands and #message-commands: a
  // context-menu command is picked from the Apps menu of a user or a message. Its name keeps its
  // case and spaces. The interaction carries target_id and `resolved` with the target: the user
  // plus, in a guild, their partial member (no user, deaf or mute), or the full message.
  // discord.js reads resolved.users / resolved.messages without a guard
  // (ContextMenuCommandInteraction.resolveContextMenuOptions), so `resolved` is always sent.
  private userRunsContextMenu(
    user: APIUser,
    channel: APIChannel,
    target: APIUser | APIMessage,
    name: string,
  ) {
    const isMessage = "channel_id" in target;
    const type = isMessage
      ? ApplicationCommandType.Message
      : ApplicationCommandType.User;
    const guildId = "guild_id" in channel ? channel.guild_id : undefined;
    const command = this.state.findCommand(guildId, name, type);
    if (!command) {
      const kind = isMessage ? "message" : "user";
      const registered = this.state
        .commandsVisibleIn(guildId, type)
        .map((c) => `"${c.name}"`);
      throw new Error(
        `discordjs-test-kit: the ${kind} command "${name}" isn't registered. ${registered.length ? `Registered ${kind} commands: ${registered.join(", ")}` : `The bot registered no ${kind} commands (type ${type})`}`,
      );
    }
    const guild = guildId ? this.state.requireGuild(guildId) : undefined;
    this.requireCommandAllowed(user, channel, guild, command, `"${name}"`);
    let resolved: Record<string, unknown>;
    if (isMessage) {
      if (target.channel_id !== channel.id)
        throw new Error(
          `discordjs-test-kit: ${shown(target)} isn't in #${(channel as { name?: string }).name ?? channel.id}`,
        );
      this.requireVisibleTo(user, target);
      resolved = { messages: { [target.id]: target } };
    } else {
      // "A user must have permission to send text messages in the channel they invoke a user
      // command in" (Discord's docs, #user-commands); Discord shows them "Permission Denied".
      if (
        guild &&
        (computePermissions(this.state, guild, user.id, channel) &
          Permission.SendMessages) ===
          0n
      )
        throw new Error(
          `discordjs-test-kit: ${user.username} can't use "${name}" in #${(channel as { name?: string }).name}: they can't send messages there, so Discord answers "Permission Denied"`,
        );
      const member = guild?.members.get(target.id);
      const { user: _, deaf: _d, mute: _m, ...partial } = member ?? {};
      resolved = {
        users: { [target.id]: target },
        ...(member ? { members: { [target.id]: partial } } : {}),
      };
    }
    return this.dispatchInteraction(
      user,
      channel,
      InteractionType.ApplicationCommand,
      {
        id: command.id,
        name: command.name,
        type,
        ...registeredTo(command),
        target_id: target.id,
        resolved,
      },
    );
  }

  // Discord's docs, resources/message#message-object-message-flags: an EPHEMERAL message "is only
  // visible to the user who invoked the Interaction", so nobody else can use its components.
  private requireVisibleTo(user: APIUser, message: APIMessage | undefined) {
    // Plain JavaScript, or a `!` on a message that isn't there.
    if (!message)
      throw new Error(
        `discordjs-test-kit: ${user.username} was given no message to act on: it's ${message}. Wait for it with discord.waitForMessage(channel, text)`,
      );
    if ("channelId" in message)
      throw new Error(
        `discordjs-test-kit: ${user.username} was given the bot's own discord.js Message. Give them the one from discord.waitForMessage(channel, text)`,
      );
    if (!this.state.find(message))
      throw new Error(
        `discordjs-test-kit: ${user.username} can't see ${shown(message)}: it was deleted`,
      );
    if (
      (message.flags ?? 0) & MessageFlags.Ephemeral &&
      message.interaction_metadata?.user.id !== user.id
    )
      throw new Error(
        `discordjs-test-kit: ${user.username} can't see ${shown(message)}: it's ephemeral, only ${message.interaction_metadata?.user.username} can`,
      );
  }

  /** What's pressed on another bot's message goes to that bot, and yours hears nothing. */
  private requireTheBots(user: APIUser, message: APIMessage) {
    const { id, username, bot } = message.author;
    if (bot && id !== this.state.bot.id && this.state.users.has(id))
      throw new Error(
        `discordjs-test-kit: ${user.username} can't use ${shown(message)}: it's ${username}'s, so Discord tells ${username} and not your bot`,
      );
  }

  // A user finds a button by what it shows (its label, or its emoji when it has none) or by where
  // it is. A link button has no custom_id (docs.discord.food/resources/components#button-object):
  // it opens a URL in the client and sends the bot nothing. An overflow menu's item is pressed the same
  // way, and sends its own custom_id and type (components/reference#menu-action-item).
  private userClicksButton(
    user: APIUser,
    message: APIMessage,
    which: string | RegExp | Position,
  ) {
    this.requireVisibleTo(user, message);
    this.requireTheBots(user, message);
    const button =
      typeof which === "string" || which instanceof RegExp
        ? buttonLabelled(user, message, which)
        : buttonAt(user, message, which);
    if (button.disabled)
      throw new Error(
        `discordjs-test-kit: button ${visibleLabel(button)} on ${shown(message)} is disabled`,
      );
    // docs.discord.food/resources/components#button-object: a link button (style 5) opens its
    // URL and a premium button (style 6) opens a purchase; neither sends the bot an interaction.
    if (!("custom_id" in button))
      throw new Error(
        `discordjs-test-kit: button ${visibleLabel(button)} ${button.style === 6 ? "opens a purchase" : "opens a URL"}; the bot gets no interaction${button.style === 6 ? ". To buy, use alice.buy(sku)" : ""}`,
      );
    const channel = this.state.requireChannel(message.channel_id);
    return this.dispatchInteraction(
      user,
      channel,
      InteractionType.MessageComponent,
      { custom_id: button.custom_id, component_type: button.type },
      message,
    );
  }

  // docs.discord.food/resources/components: a string select offers `options`; the user picks
  // between min_values and max_values (default 1) of them. Picking one option by its label is
  // what a user does; multi-select is not modelled yet.
  // docs.discord.food/interactions/receiving-and-responding: the bot receives custom_id,
  // component_type and `values` (the picked options' values).
  private userSelectsOption(
    user: APIUser,
    message: APIMessage,
    labels: string | RegExp | (string | RegExp)[],
    row?: number,
  ) {
    this.requireVisibleTo(user, message);
    this.requireTheBots(user, message);
    const offered = menusOn(user, message, row)
      .filter((c) => c.type === ComponentType.StringSelect)
      .flatMap((select) =>
        (select.options ?? []).map((option) => ({ select, option })),
      );
    const picks = (Array.isArray(labels) ? labels : [labels]).map((label) => {
      const found = offered.filter(({ option }) =>
        matches(option.label, label),
      );
      if (found.length !== 1)
        throw new Error(
          found.length
            ? `discordjs-test-kit: ${quote(label)} matches ${found.length} options in ${shown(message)}: ${found.map(({ option }) => option.label).join(", ")}${sayWhichMenu(
                message,
                found.map((f) => f.select),
              )}`
            : `discordjs-test-kit: ${user.username} can't pick ${quote(label)}: ${shown(message)} ${offered.length ? `offers ${offered.map(({ option }) => option.label).join(", ")}` : "has no select menu"}`,
        );
      return found[0]!;
    });
    const select = picks[0]!.select;
    if (picks.some((p) => p.select !== select))
      throw new Error(
        `discordjs-test-kit: the options picked on ${shown(message)} are in different select menus`,
      );
    if (select.disabled)
      throw new Error(
        `discordjs-test-kit: the select menu on ${shown(message)} is disabled`,
      );
    // components/reference#string-select: min_values defaults to 1, max_values to 1 (max 25). The
    // Discord app won't send fewer or more.
    const min = select.min_values ?? 1;
    const max = select.max_values ?? 1;
    if (picks.length < min || picks.length > max)
      throw new Error(
        `discordjs-test-kit: the select menu on ${shown(message)} takes ${min === max ? min : `${min} to ${max}`} picks, not ${picks.length}`,
      );
    const channel = this.state.requireChannel(message.channel_id);
    return this.dispatchInteraction(
      user,
      channel,
      InteractionType.MessageComponent,
      {
        custom_id: select.custom_id,
        component_type: ComponentType.StringSelect,
        values: picks.map(({ option }) => option.value),
      },
      message,
    );
  }

  // components/reference#user-select (and role, mentionable, channel select): the user picks
  // members, roles or channels; the bot receives their ids as `values` and the entities in
  // `resolved` (interactions/receiving-and-responding#interaction-object-resolved-data-structure).
  // A user select offers the guild's members, a channel select the channels the user can view
  // (both inferred, not checked: the Discord app's picker isn't documented).
  private userPicksEntities(
    user: APIUser,
    message: APIMessage,
    ids: string[],
    row?: number,
  ) {
    this.requireVisibleTo(user, message);
    this.requireTheBots(user, message);
    const channel = this.state.requireChannel(message.channel_id);
    const guild =
      "guild_id" in channel && channel.guild_id
        ? this.state.requireGuild(channel.guild_id)
        : undefined;
    const picked = {
      users: [] as string[],
      roles: [] as string[],
      channels: [] as string[],
    };
    for (const id of ids) {
      if (guild?.roles.has(id)) picked.roles.push(id);
      else if (this.state.users.has(id)) {
        if (guild && !guild.members.has(id))
          throw new Error(
            `discordjs-test-kit: ${this.state.requireUser(id).username} isn't in ${guild.name}, so no select offers them`,
          );
        picked.users.push(id);
      } else if (this.state.channels.has(id)) {
        const target = this.state.requireChannel(id);
        if (
          guild &&
          !(
            computePermissions(this.state, guild, user.id, target) &
            Permission.ViewChannel
          )
        )
          throw new Error(
            `discordjs-test-kit: ${user.username} can't see ${"name" in target ? target.name : id}, so no select offers it`,
          );
        picked.channels.push(id);
      } else
        throw new Error(`discordjs-test-kit: no user, role or channel ${id}`);
    }
    // Which select accepts every pick: users and roles go in a mentionable select too.
    const accepts = (select: APIAutoPopulatedSelectMenuComponent) => {
      switch (select.type) {
        case ComponentType.UserSelect:
          return !picked.roles.length && !picked.channels.length;
        case ComponentType.RoleSelect:
          return !picked.users.length && !picked.channels.length;
        case ComponentType.MentionableSelect:
          return !picked.channels.length;
        case ComponentType.ChannelSelect:
          return (
            !picked.users.length &&
            !picked.roles.length &&
            picked.channels.every(
              (id) =>
                !select.channel_types?.length ||
                select.channel_types.includes(
                  this.state.requireChannel(id).type,
                ),
            )
          );
        default:
          return false;
      }
    };
    const selects = menusOn(user, message, row).filter(
      (c) =>
        c.type === ComponentType.UserSelect ||
        c.type === ComponentType.RoleSelect ||
        c.type === ComponentType.MentionableSelect ||
        c.type === ComponentType.ChannelSelect,
    );
    const found = selects.filter(accepts);
    if (found.length !== 1)
      throw new Error(
        found.length
          ? `discordjs-test-kit: ${found.length} select menus on ${shown(message)} accept those picks${sayWhichMenu(message, found)}`
          : `discordjs-test-kit: ${user.username} can't pick those: ${shown(message)} ${selects.length ? "has no select menu that offers them" : "has no user, role, mentionable or channel select"}`,
      );
    const select = found[0]!;
    if (select.disabled)
      throw new Error(
        `discordjs-test-kit: the select menu on ${shown(message)} is disabled`,
      );
    // components/reference#user-select: min_values and max_values default to 1.
    const min = select.min_values ?? 1;
    const max = select.max_values ?? 1;
    if (ids.length < min || ids.length > max)
      throw new Error(
        `discordjs-test-kit: the select menu on ${shown(message)} takes ${min === max ? min : `${min} to ${max}`} picks, not ${ids.length}`,
      );
    return this.dispatchInteraction(
      user,
      channel,
      InteractionType.MessageComponent,
      {
        custom_id: select.custom_id,
        component_type: select.type,
        values: ids,
        resolved: resolvedData(this.state, guild, user.id, picked),
      },
      message,
    );
  }

  // docs.discord.food/interactions/receiving-and-responding#modal-submit-component-data-structure:
  // the bot gets MODAL_SUBMIT (type 5) with the modal's custom_id and its components echoed back,
  // each carrying what the member entered; `message` only when a component opened the modal.
  // The per-type shapes (text input and radio group `value`, checkbox `value: boolean`, selects,
  // checkbox groups and file uploads `values`) and `resolved` for picked entities and files are
  // discord-api-types' ModalSubmitComponent, as discord.js's ModalSubmitFields reads them.
  private userSubmitsForm(
    user: APIUser,
    run: InteractionRun,
    values: Record<string, FormValue>,
  ) {
    const modal = run.modal;
    if (!modal || run.userId !== user.id)
      throw new Error(
        `discordjs-test-kit: the bot didn't open a form for ${user.username}`,
      );
    const fields = modalFields(modal);
    const unknown = Object.keys(values).filter(
      (label) => !fields.some((f) => f.label === label),
    );
    if (unknown.length)
      throw new Error(
        `discordjs-test-kit: the form ${describeModal(modal)} has no field ${unknown.map((l) => `"${l}"`).join(", ")}`,
      );
    const channel = this.state.requireChannel(run.channelId);
    const guild =
      "guild_id" in channel && channel.guild_id
        ? this.state.requireGuild(channel.guild_id)
        : undefined;
    const picked = {
      users: [] as string[],
      roles: [] as string[],
      channels: [] as string[],
    };
    const uploaded: APIAttachment[] = [];
    const answers = new Map<object, Record<string, unknown>>();
    for (const { label, input } of fields)
      answers.set(
        input,
        submittedField(
          input,
          values[label],
          `field "${label}" of ${describeModal(modal)}`,
          {
            pick: (ids, type) => {
              const isRole = (id: string) => guild?.roles.has(id) ?? false;
              if (type === ComponentType.ChannelSelect)
                picked.channels.push(...ids);
              else if (type === ComponentType.RoleSelect)
                picked.roles.push(...ids);
              else if (type === ComponentType.UserSelect)
                picked.users.push(...ids);
              else {
                picked.roles.push(...ids.filter(isRole));
                picked.users.push(...ids.filter((id) => !isRole(id)));
              }
            },
            upload: (files) =>
              files.map((file) => {
                const { attachment } = this.state.serveFile(
                  run.channelId,
                  messageFile(file),
                );
                uploaded.push(attachment);
                return attachment.id;
              }),
          },
        ),
      );
    // Discord numbers components it wasn't given an id for; the order here is inferred, not checked.
    let nextId = 1;
    const id = (c: { id?: number }) => c.id ?? nextId++;
    const input = (c: APIComponentInLabel) => ({
      type: c.type,
      id: id(c),
      custom_id: c.custom_id,
      ...answers.get(c),
    });
    const submitted = modal.components.map((top) => {
      if (top.type === ComponentType.ActionRow)
        return {
          type: top.type,
          id: id(top),
          components: top.components.map(input),
        };
      if (top.type === ComponentType.Label)
        return { type: top.type, id: id(top), component: input(top.component) };
      return { type: top.type, id: id(top) };
    });
    const resolved = resolvedData(this.state, guild, user.id, picked);
    run.modal = undefined;
    return this.dispatchInteraction(
      user,
      channel,
      InteractionType.ModalSubmit,
      {
        custom_id: modal.custom_id,
        components: submitted,
        ...(resolved || uploaded.length
          ? {
              resolved: {
                ...resolved,
                ...(uploaded.length
                  ? {
                      attachments: Object.fromEntries(
                        uploaded.map((a) => [a.id, a]),
                      ),
                    }
                  : {}),
              },
            }
          : {}),
      },
      run.source,
    );
  }

  /**
   * `channel`'s server and `user`'s member record in it, or undefined in a DM. A non-member can't see a
   * server's channels at all (Discord answers 50001 Missing Access), so the World refuses the
   * action rather than let a test act as someone the bot would never hear from. The same goes for a
   * channel they can't view, or one where they lack a permission of `needed` for what they `do`.
   */
  requireMembership(
    user: APIUser,
    channel: APIChannel,
    needed = 0n,
    action = "do anything",
  ) {
    if (!("guild_id" in channel) || !channel.guild_id) return undefined;
    const guild = this.state.requireGuild(channel.guild_id);
    const member = guild.members.get(user.id);
    if (!member)
      throw new Error(
        `discordjs-test-kit: ${user.username} isn't a member of ${guild.name}`,
      );
    requireAcceptedRules(guild, user);
    const place = `#${(channel as { name?: string }).name}`;
    const held = permissionsIn(this.state, user, channel);
    if (!(held & Permission.ViewChannel))
      throw new Error(
        `discordjs-test-kit: ${user.username} can't ${action} in ${place}: they can't see it without View Channel`,
      );
    if (!reachesThread(this.state, user.id, channel))
      throw new Error(
        `discordjs-test-kit: ${user.username} isn't in the private thread "${(channel as { name?: string }).name}"; the bot adds them with thread.members.add`,
      );
    const connects = opens(channel, held) ? 0n : Permission.Connect;
    const missing = connects || neededIn(channel, needed) & ~held;
    if (missing) {
      const until = member.communication_disabled_until;
      const why =
        until && Date.parse(until) > Date.now()
          ? `they're timed out until ${until}`
          : `it needs ${permissionNames(missing)}`;
      throw new Error(
        `discordjs-test-kit: ${user.username} can't ${action} in ${place}: ${why}`,
      );
    }
    return { guild, member };
  }

  private dispatchInteraction(
    user: APIUser,
    channel: APIChannel,
    type: InteractionType,
    data: unknown,
    message?: APIMessage,
  ) {
    const { guild, member } = this.requireMembership(user, channel) ?? {};
    if (guild && !this.state.botIn(guild.id))
      throw new Error(
        `discordjs-test-kit: the bot isn't in ${guild.name} any more (it left or was kicked), so ${user.username} can't use its commands there`,
      );
    const run = new InteractionRun(
      this,
      snowflake(),
      `itoken-${snowflake()}`,
      type,
      user.id,
      channel.id,
      guild?.id,
      message,
    );
    this.interactions.set(run.id, run);
    if (type === InteractionType.ApplicationCommand) {
      const command = data as APIApplicationCommandInteractionData;
      run.commandName = fullName(command);
      if (command.type === ApplicationCommandType.Message)
        run.target = { message: command.target_id };
      if (command.type === ApplicationCommandType.User)
        run.target = { user: command.target_id };
    }
    const botPerms = guild
      ? computePermissions(this.state, guild, this.state.bot.id, channel)
      : 0n;
    this.gateway.dispatch(GatewayDispatchEvents.InteractionCreate, {
      id: run.id,
      application_id: this.state.applicationId,
      type,
      data,
      token: run.token,
      version: 1,
      channel,
      channel_id: channel.id,
      ...(guild
        ? {
            guild_id: guild.id,
            guild: { id: guild.id, locale: "en-US", features: [] },
            member: interactionMember(this.state, guild, member!, channel),
          }
        : { user }),
      ...(message ? { message } : {}),
      app_permissions: String(botPerms),
      locale: "en-US",
      guild_locale: "en-US",
      entitlements: entitlementsFor(this.state, user.id, guild?.id),
      authorizing_integration_owners: { 0: guild?.id ?? "0" },
      context: guild ? 0 : 1,
      // reference#uploading-files: "The default limit is 20 MiB".
      attachment_size_limit: 20 * 1024 * 1024,
    });
    return run;
  }

  // ---- REST: the bot's side ---------------------------------------------------

  private registerRoutes() {
    const { rest, state } = this;
    const authed =
      (handler: RestHandler): RestHandler =>
      (req) => {
        if (req.headers.authorization !== `Bot ${this.token}`)
          return respond.unauthorized();
        // A guild the bot left or was kicked from. 50001 is what a channel there answers
        // (no VIEW_CHANNEL); that a guild route answers it too is inferred, not checked.
        const malformed = formError([
          ...Object.entries(req.params).flatMap(([name, id]) =>
            name.endsWith("Id") && !id.startsWith("@")
              ? idProblems(
                  [
                    name === "appId"
                      ? "application_id"
                      : name.replace("Id", "_id"),
                  ],
                  id,
                )
              : [],
          ),
          // Archived threads and pins page by date.
          ...(/\/threads\/archived\/|\/messages\/pins$/.test(req.path)
            ? []
            : ["after", "before", "around"].flatMap((name) =>
                req.query.has(name)
                  ? idProblems([name], req.query.get(name))
                  : [],
              )),
        ]);
        if (malformed) return malformed;
        const { appId, guildId } = req.params;
        // Another application's id, and its commands in a guild the bot isn't in (test guild, 2026-12-29).
        if (appId && appId !== state.applicationId)
          return respond.error(404, 10002, "Unknown Application");
        if (
          guildId &&
          !state.botIn(guildId) &&
          (appId || state.guilds.has(guildId))
        )
          return respond.missingAccess();
        return handler(req);
      };
    registerMessageRoutes(this, authed);
    registerCommandPermissionRoutes(this, authed);
    registerWebhookRoutes(this, authed);
    registerAuditLogRoutes(this, authed);

    // gateway/using-gateway#get-gateway: unauthenticated, `{ url }` only.
    rest.route("GET", "/gateway", () =>
      respond.json({ url: this.gateway.url }),
    );
    // events/gateway#session-start-limit-object: max_concurrency is how many identifies fit in 5
    // seconds. Discord gives a small bot 1, so its shards connect 5s apart (@discordjs/ws's
    // SimpleIdentifyThrottler). Here every shard connects at once, so a test doesn't wait for them.
    rest.route(
      "GET",
      "/gateway/bot",
      authed(() =>
        respond.json({
          url: this.gateway.url,
          shards: this.recommendedShards,
          session_start_limit: {
            total: 1000,
            remaining: 1000,
            reset_after: 86_400_000,
            max_concurrency: 1000,
          },
        }),
      ),
    );
    // Discord's REST answers give the banner on a message's author and the like too; the kit's only here.
    const account = () => ({ ...state.bot, banner: state.botBanner });
    rest.route(
      "GET",
      "/users/@me",
      authed(() => respond.json(account())),
    );
    // The bot's own user changed: USER_UPDATE (gateway-events#user-update, no intent), then
    // GUILD_MEMBER_UPDATE in each server when its picture did. The test guild sent both on 2026-12-26,
    // and only the first when the picture was already gone.
    const announceBot = (oldAvatar: string | null) => {
      this.gateway.dispatch(GatewayDispatchEvents.UserUpdate, account());
      if (state.bot.avatar === oldAvatar) return;
      for (const guild of state.guilds.values()) {
        const member = guild.members.get(state.bot.id);
        if (member) this.announceMember(guild, member);
      }
    };
    // docs.discord.food/resources/user#modify-current-user: returns the user. A bot changes
    // `username` (2-32 characters), `avatar` and `banner` (image data or null); the other fields are for user
    // accounts or premium, so they're a Gap. The `token` field the docs add is a user account's new
    // token: a bot's doesn't change, so it's left out (inferred). A broken picture isn't refused: it takes the avatar away (test guild, 2026-12-26).
    rest.route(
      "PATCH",
      "/users/@me",
      authed((req) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const other = Object.keys(body).find(
          (key) => !["username", "avatar", "banner"].includes(key),
        );
        if (other) return rest.gap(`PATCH the bot user's ${other}`);
        const malformed = formError(
          "username" in body
            ? badLength(["username"], body.username, 2, 32)
            : [],
        );
        if (malformed) return malformed;
        const picture = pictureFrom(body.avatar);
        const { avatar } = state.bot;
        if ("username" in body) state.bot.username = body.username as string;
        if (picture.hash !== undefined) state.bot.avatar = picture.hash;
        // Text that isn't a picture leaves the banner as it was (test guild, 2026-12-31).
        const banner = pictureFrom(body.banner).hash;
        if (banner !== undefined) state.botBanner = banner;
        announceBot(avatar);
        return respond.json(account());
      }),
    );
    // docs.discord.food/resources/application, Get Current Application: "Returns the application
    // object associated with the requestor." Fields per the Application Structure table; the owner
    // and verify_key values are placeholders (the World has no developer account).
    const application = () => ({
      id: state.applicationId,
      name: state.bot.username,
      icon: state.applicationIcon,
      description: state.applicationDescription,
      type: null,
      bot: state.bot,
      bot_public: true,
      bot_require_code_grant: false,
      redirect_uris: [],
      interactions_endpoint_url: null,
      role_connections_verification_url: null,
      approximate_guild_count: [...state.guilds.keys()].filter((id) =>
        state.botIn(id),
      ).length,
      approximate_user_install_count: 0,
      approximate_user_authorization_count: 0,
      owner: {
        id: this.developerId,
        username: state.users.get(this.developerId)?.username ?? "developer",
        discriminator: "0",
        avatar: null,
      },
      team: null,
      flags: applicationFlags(this.privilegedIntents),
      verify_key: "0".repeat(64),
      ...state.applicationInstall,
    });
    rest.route(
      "GET",
      "/applications/@me",
      authed(() => respond.json(application())),
    );
    // Get Current Bot Application Information (Discord's topics/oauth2): "Returns the bot's
    // application object", the same one.
    rest.route(
      "GET",
      "/oauth2/applications/@me",
      authed(() => respond.json(application())),
    );
    // Get Application Activity Instance (Discord's resources/application) returns the instance "if
    // it exists". No test can launch an Activity, so none does, and Discord answers any other id
    // with a bare 404, code 0 (test guild, 2026-12-30).
    rest.route(
      "GET",
      "/applications/:appId/activity-instances/:instance",
      authed(() => respond.error(404, 0, "404: Not Found")),
    );
    // docs.discord.food/resources/application, Modify Current Application: every param is
    // optional and it "Returns the updated application object on success". Modelled: the description, up
    // to 400 characters (test guild, 2026-12-29), the icon, the tags and how the app is added to a server. The icon becomes the bot's avatar
    // too, under the same hash, and taking it away takes both (test guild, 2026-12-26).
    rest.route(
      "PATCH",
      "/applications/@me",
      authed((req) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const {
          description,
          icon,
          tags,
          install_params,
          custom_install_url,
          ...others
        } = body;
        const other = Object.keys(others).find(
          (key) => others[key] !== undefined,
        );
        if (other) return rest.gap(`modify current application ${other}`);
        if (description != null && typeof description !== "string")
          return respond.invalidFormBody();
        const install = { ...state.applicationInstall };
        for (const [key, value] of Object.entries({
          tags,
          install_params,
          custom_install_url,
        }))
          if (value !== undefined)
            install[key] =
              value === null || (Array.isArray(value) && !value.length)
                ? undefined
                : value;
        const malformed =
          formError([
            ...tooLong(["description", "default"], description, 400),
            ...installProblems(body),
          ]) ?? formError(installConflicts(install));
        if (malformed) return malformed;
        const picture = pictureFrom(icon);
        if (picture.broken)
          return formError([
            {
              path: ["icon"],
              code: "IMAGE_INVALID",
              message: "Invalid image data",
            },
          ]);
        state.applicationInstall = install;
        if (description !== undefined)
          state.applicationDescription = description ?? "";
        if (picture.hash !== undefined) {
          const { avatar } = state.bot;
          state.applicationIcon = state.bot.avatar = picture.hash;
          announceBot(avatar);
        }
        return respond.json(application());
      }),
    );

    const putCommands = (
      scope: (p: Record<string, string>) => string,
    ): RestHandler =>
      authed((req) => {
        const wrong: Problem[] = [];
        const commands = listOf([], req.body, wrong);
        const refused =
          formError(wrong) ??
          formError(
            commandListProblems(
              commands,
              new Set(
                [
                  ...(state.commands.get(scope(req.params))?.values() ?? []),
                ].map((c) => c.id),
              ),
            ),
          ) ??
          guildEntryPoint(commands, req.params.guildId) ??
          tooManyCommands(commands);
        if (refused) return refused;
        return respond.json(
          state.setCommands(
            scope(req.params),
            commands as unknown as RESTPostAPIApplicationCommandsJSONBody[],
          ),
        );
      });
    rest.route(
      "PUT",
      "/applications/:appId/commands",
      putCommands(() => "global"),
    );
    rest.route(
      "PUT",
      "/applications/:appId/guilds/:guildId/commands",
      putCommands((p) => p.guildId!),
    );
    const scopeOf = (p: Record<string, string>) => p.guildId ?? "global";
    for (const base of [
      "/applications/:appId/commands",
      "/applications/:appId/guilds/:guildId/commands",
    ]) {
      rest.route(
        "GET",
        base,
        authed((req) =>
          respond.json([
            ...(state.commands.get(scopeOf(req.params))?.values() ?? []),
          ]),
        ),
      );
      // interactions/application-commands#create-global-application-command: an upsert, 201 for
      // a new name, 200 for one that exists.
      rest.route(
        "POST",
        base,
        authed((req) => {
          const body = req.body as RESTPostAPIApplicationCommandsJSONBody;
          const scope = scopeOf(req.params);
          const others = [...(state.commands.get(scope)?.values() ?? [])];
          const refused =
            formError(commandProblems(body as unknown as Fields)) ??
            guildEntryPoint([body], req.params.guildId) ??
            tooManyCommands([
              ...others.filter(
                (c) => c.name !== body.name || c.type !== (body.type ?? 1),
              ),
              body,
            ]);
          if (refused) return refused;
          const { command, created } = state.upsertCommand(scope, body);
          return respond.json(command, created ? 201 : 200);
        }),
      );
      rest.route(
        "GET",
        `${base}/:commandId`,
        authed((req) => {
          const command = state.commandById(
            scopeOf(req.params),
            req.params.commandId!,
          );
          return command ? respond.json(command) : unknownCommand();
        }),
      );
      // #edit-global-application-command: 200 with the command. Renaming onto a name the scope
      // already uses is 40041 (test guild, 2026-12-29).
      rest.route(
        "PATCH",
        `${base}/:commandId`,
        authed((req) => {
          const scope = scopeOf(req.params);
          const previous = state.commandById(scope, req.params.commandId!);
          if (!previous) return unknownCommand();
          const body = req.body as RESTPatchAPIApplicationCommandJSONBody;
          const patch = {
            type: previous.type,
            name: previous.name,
            ...body,
          };
          const refused = formError(
            commandProblems({ ...previous, ...body } as unknown as Fields),
          );
          if (refused) return refused;
          if (state.commandNamed(scope, patch, previous.id))
            return respond.error(
              400,
              40041,
              "An application command with that name already exists",
            );
          return respond.json(state.editCommand(scope, previous.id, body)!);
        }),
      );
      // #delete-global-application-command: "Returns 204 No Content".
      rest.route(
        "DELETE",
        `${base}/:commandId`,
        authed((req) =>
          state.deleteCommand(scopeOf(req.params), req.params.commandId!)
            ? respond.noContent()
            : unknownCommand(),
        ),
      );
    }

    rest.route(
      "GET",
      "/channels/:channelId",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        // docs.discord.food/resources/channel: requires VIEW_CHANNEL.
        return this.checkBotPerms(channel, 0n) ?? respond.json(channel);
      }),
    );

    // Get Guild Channels (resources/guild): no threads, and "omits any channel your bot doesn't
    // have permission to view". "Channel categories are viewable if any of their child channels
    // are viewable"; one the bot can view itself is listed too (inferred, not checked).
    rest.route(
      "GET",
      "/guilds/:guildId/channels",
      authed((req) => {
        const guild = state.guilds.get(req.params.guildId!);
        if (!guild) return respond.error(404, 10004, "Unknown Guild");
        const channels = guild.channelIds.map((id) => state.channels.get(id)!);
        const viewable = new Set(
          channels
            .filter((c) => sees(state, state.bot.id, c))
            .flatMap((c) => ("parent_id" in c ? [c.id, c.parent_id] : [c.id])),
        );
        return respond.json(channels.filter((c) => viewable.has(c.id)));
      }),
    );

    // docs.discord.food/resources/channel#modify-guild-channel-positions: an array of { id,
    // position?, lock_permissions?, parent_id? }, MANAGE_CHANNELS, 204, CHANNEL_UPDATE per channel.
    // "Setting `lock_permissions` additionally requires `MANAGE_ROLES`" (Discord's docs, same
    // endpoint); its 50013 is checked (contract run 50176028324).
    // The sorting conventions "are not required or enforced by the API", so positions are stored
    // as sent. The permissions count guild-wide: the test guild let the bot move a channel it can't
    // view (2026-12-27). One that isn't there is left out. Only
    // one entry may carry a parent_id, null included (2026-12-29).
    rest.route(
      "PATCH",
      "/guilds/:guildId/channels",
      authed((req) => {
        const guild = state.guilds.get(req.params.guildId!);
        if (!guild) return respond.error(404, 10004, "Unknown Guild");
        if (!Array.isArray(req.body)) return respond.invalidFormBody();
        const entries = req.body as {
          id?: string;
          position?: number | null;
          lock_permissions?: boolean | null;
          parent_id?: string | null;
        }[];
        if (entries.filter((entry) => "parent_id" in entry).length > 1)
          return respond.error(
            400,
            40009,
            "Only one channel can have a parent_id modified at a time",
          );
        const held = computePermissions(state, guild, state.bot.id);
        if (!(held & Permission.ManageChannels))
          return respond.missingPermissions();
        const changes = [];
        for (const [i, entry] of entries.entries()) {
          const channel = entry.id ? state.channels.get(entry.id) : undefined;
          if (
            !channel ||
            !("guild_id" in channel) ||
            channel.guild_id !== guild.id
          )
            continue;
          if (entry.lock_permissions && !(held & Permission.ManageRoles))
            return respond.missingPermissions();
          const parent = state.channels.get(entry.parent_id ?? "");
          const invalid =
            parentError(state, guild, entry.parent_id, channel.type) ??
            channelEditError({ position: entry.position }, { at: [i] });
          if (invalid) return invalid;
          changes.push({ channel, entry, parent });
        }
        const by = { id: state.bot.id, reason: reasonOf(req) };
        let moved = 0;
        for (const { channel, entry, parent } of changes) {
          const before = channelFacts(channel);
          const target = channel as {
            position?: number;
            parent_id?: string | null;
          };
          if (entry.position != null && entry.position !== target.position) {
            target.position = entry.position;
            moved++;
          }
          if ("parent_id" in entry) target.parent_id = parent?.id ?? null;
          if (entry.lock_permissions && parent)
            this.replaceOverwrites(channel, overwritesOf(parent), by);
          else this.announceUpdate(channel);
          auditChange(
            this,
            guild,
            AuditLogEvent.ChannelUpdate,
            channel.id,
            { before, after: channelFacts(channel) },
            by,
          );
        }
        // "CHANNEL_POSITION_UPDATE (16), for reordering channels" (change-log, 2026-10-29), its count
        // the "number of position updates". That it names no channel is inferred from the roles' one.
        if (moved)
          recordAudit(this, guild, {
            action_type: CHANNEL_POSITION_UPDATE,
            user_id: by.id,
            target_id: null,
            options: { count: String(moved) },
            reason: by.reason,
          });
        return respond.noContent();
      }),
    );

    // docs.discord.food/resources/channel#create-guild-channel: MANAGE_CHANNELS; "only permissions
    // you have in the guild can be allowed/denied" in permission_overwrites, and MANAGE_ROLES there
    // "is only possible for guild administrators". Fires CHANNEL_CREATE. Text, announcement, voice,
    // category, stage and forum channels; another type, or a param not listed here, is a Gap. Outside a
    // Community server, a stage is 50024 (test guild, 2026-12-27) and an announcement channel isn't among
    // the types Discord takes (2026-12-29). That Community is what it takes is inferred, not checked.
    rest.route(
      "POST",
      "/guilds/:guildId/channels",
      authed((req) => {
        const guild = state.guilds.get(req.params.guildId!);
        if (!guild) return respond.error(404, 10004, "Unknown Guild");
        const body = (req.body ?? {}) as Record<string, unknown>;
        const type = (body.type ?? ChannelType.GuildText) as ChannelType;
        const creatable = [
          ChannelType.GuildText,
          ChannelType.GuildAnnouncement,
          ChannelType.GuildVoice,
          ChannelType.GuildCategory,
          ChannelType.GuildStageVoice,
          ChannelType.GuildForum,
          ChannelType.GuildMedia,
        ];
        if (!creatable.includes(type)) {
          if (!(type in ChannelType))
            return formError([notInEnum("type", type)]);
          if (type === ChannelType.GuildDirectory)
            return rest.gap("create a directory channel");
          return formError([
            notOneOf(["type"], [0, 2, 4, 5, 6, 13, 14, 15, 16, 21]),
          ]);
        }
        if (body.name == null)
          return formError([{ path: ["name"], ...REQUIRED }]);
        body.name = channelName(body.name, type);
        // A bad field is refused before a missing permission (test guild, 2026-12-29).
        const invalid = channelEditError(
          { ...body, type },
          { created: true, boostLevel: guild.boostLevel },
        );
        if (invalid) return invalid;
        const known = [
          "name",
          "type",
          "topic",
          "nsfw",
          "rate_limit_per_user",
          ...VOICE_FIELDS,
          "position",
          "parent_id",
          "permission_overwrites",
          "flags",
          ...THREAD_DEFAULTS,
          ...(isForumType(type) ? FORUM_FIELDS : []),
        ];
        const other = Object.keys(body).find(
          (key) => !known.includes(key) && body[key] != null,
        );
        if (other) return rest.gap(`create channel with ${other}`);
        const perms = computePermissions(state, guild, state.bot.id);
        if (!(perms & Permission.ManageChannels))
          return respond.missingPermissions();
        if (
          (type === ChannelType.GuildStageVoice ||
            type === ChannelType.GuildMedia) &&
          !guild.community
        )
          return respond.wrongChannelType();
        if (type === ChannelType.GuildAnnouncement && !guild.community)
          return formError([
            {
              path: ["type"],
              code: "BASE_TYPE_CHOICES",
              message: "Value must be one of {0, 2, 4, 6, 13, 14, 15, 16, 21}.",
            },
          ]);
        const settings = isForumType(type)
          ? forumFields(state, guild.id, body)
          : { fields: {} };
        if ("refused" in settings) return settings.refused;
        const misplaced = parentError(state, guild, body.parent_id, type);
        if (misplaced) return misplaced;
        const parent = state.channels.get(String(body.parent_id));
        // One for a role or a member that isn't there is left out (test guild, 2026-12-29).
        const overwrites = (
          (body.permission_overwrites ?? []) as {
            id: string;
            type: 0 | 1;
            allow?: string;
            deny?: string;
          }[]
        ).filter((o) => overwriteFits(guild, o));
        const admin = (perms & Permission.Administrator) !== 0n;
        const refused = overwrites.some((o) => {
          const bits = BigInt(o.allow ?? 0) | BigInt(o.deny ?? 0);
          return (
            (bits & ~perms) !== 0n ||
            ((bits & Permission.ManageRoles) !== 0n && !admin)
          );
        });
        if (refused) return respond.missingPermissions();
        const name = body.name as string;
        const channel =
          type === ChannelType.GuildText ||
          type === ChannelType.GuildAnnouncement
            ? state.createTextChannel(guild.id, {
                name,
                announcement: type === ChannelType.GuildAnnouncement,
              })
            : type === ChannelType.GuildCategory
              ? state.createCategoryChannel(guild.id, { name })
              : isForumType(type)
                ? state.createForumChannel(guild.id, {
                    name,
                    media: type === ChannelType.GuildMedia,
                  })
                : state.createVoiceChannel(guild.id, {
                    name,
                    stage: type === ChannelType.GuildStageVoice,
                  });
        const flagged = flagsFrom(body, channel, { created: true });
        if ("refused" in flagged) return flagged.refused;
        Object.assign(channel, {
          ...channelFields(body, type),
          ...settings.fields,
          ...flagged,
          ...(parent ? { parent_id: parent.id } : {}),
          // Without any, or with an empty list, it starts with its category's (test guild, 2026-12-27).
          permission_overwrites: overwrites.length
            ? overwrites.map((o) => ({
                id: o.id,
                type: o.type,
                allow: o.allow ?? "0",
                deny: o.deny ?? "0",
              }))
            : structuredClone(parent ? overwritesOf(parent) : []),
        });
        this.announceChannel(channel);
        this.auditNewChannel(guild, channel, {
          id: state.bot.id,
          reason: reasonOf(req),
        });
        return respond.json(channel, 201);
      }),
    );

    rest.route(
      "DELETE",
      "/channels/:channelId",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        // resources/channel#delete-channel: MANAGE_CHANNELS, "or MANAGE_THREADS if the channel is a
        // thread". The test guild let a bot without Manage Threads delete a thread it started, as long
        // as no message was left in it (a forum post's first one doesn't count), and nobody else's; Manage Channels, held or denied, made no
        // difference (2026-12-29). Fires Thread Delete, "just the id, guild_id, parent_id, and type"
        // (gateway-events#thread-delete).
        const thread = "thread_metadata" in channel ? channel : undefined;
        const ownEmpty =
          thread?.owner_id === state.bot.id && !thread.message_count;
        const denied = this.checkBotPerms(
          channel,
          !thread
            ? Permission.ManageChannels
            : ownEmpty
              ? 0n
              : Permission.ManageThreads,
        );
        if (denied) return denied;
        this.deleteChannel(channel, {
          id: state.bot.id,
          reason: reasonOf(req),
        });
        return respond.json(channel);
      }),
    );

    // resources/channel#modify-channel-json-params-guild-channel: MANAGE_CHANNELS; overwrites also
    // need MANAGE_ROLES, and "only permissions your bot has in the guild or parent channel can be
    // allowed/denied (unless your bot has a MANAGE_ROLES overwrite in the channel)". Fires
    // CHANNEL_UPDATE. Threads have their own Route; fields not listed here are a Gap. Slowmode is
    // stored, but members' posts don't wait for it yet.
    rest.route(
      "PATCH",
      "/channels/:channelId",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        if ("thread_metadata" in channel || !("guild_id" in channel))
          return undefined;
        const body = (req.body ?? {}) as Record<string, unknown>;
        const known = [
          "name",
          "topic",
          "nsfw",
          "rate_limit_per_user",
          "position",
          ...VOICE_FIELDS,
          "parent_id",
          "permission_overwrites",
          "lock_permissions",
          "type",
          "flags",
          ...THREAD_DEFAULTS,
          ...(isForum(channel) ? FORUM_FIELDS : []),
        ];
        const guild = state.requireGuild(channel.guild_id!);
        const hidden = this.checkBotPerms(channel, 0n);
        if (hidden) return hidden;
        if (body.name != null) body.name = channelName(body.name, channel.type);
        const retyped =
          body.type === undefined
            ? undefined
            : typeProblem(channel, body.type, guild.community);
        // A bad field is refused before a missing permission (test guild, 2026-12-29).
        const invalid =
          body.name === null
            ? formError([{ path: ["name"], ...REQUIRED }])
            : (channelEditError(
                { ...body, type: channel.type },
                { boostLevel: guild.boostLevel },
              ) ??
              (retyped && formError([retyped])));
        if (invalid) return invalid;
        const other = Object.keys(body).find((key) => !known.includes(key));
        if (other) return rest.gap(`PATCH channel ${other}`);
        const overwrites = body.permission_overwrites as
          | { id: string; type: 0 | 1; allow?: string; deny?: string }[]
          | undefined;
        // lock_permissions alone needs no Manage Roles here, unlike on Modify Guild Channel
        // Positions: Discord answered 200 to a bot without it (contract run 50176028324).
        const denied = this.checkBotPerms(
          channel,
          Permission.ManageChannels |
            (overwrites ? Permission.ManageRoles : 0n),
        );
        if (denied) return denied;
        const before = {
          ...channelFacts(channel),
          position: (channel as { position?: number }).position,
        };
        const by = { id: state.bot.id, reason: reasonOf(req) };
        const settings = isForum(channel)
          ? forumFields(state, guild.id, body, channel)
          : { fields: {} };
        if ("refused" in settings) return settings.refused;
        const parentId =
          "parent_id" in body ? body.parent_id : channel.parent_id;
        const parent =
          typeof parentId === "string"
            ? state.channels.get(parentId)
            : undefined;
        const misplaced = parentError(state, guild, parentId, channel.type);
        if (misplaced) return misplaced;
        const next = overwrites
          ?.filter((o) => overwriteFits(guild, o))
          .map((o) => ({
            id: o.id,
            type: o.type,
            allow: o.allow ?? "0",
            deny: o.deny ?? "0",
          }));
        if (
          next &&
          this.changesUnheld(channel, next, {
            category: "parent_id" in body ? parent : undefined,
            orInServer: true,
          })
        )
          return respond.missingPermissions();
        const flagged = flagsFrom(body, {
          ...channel,
          ...channelFields(body, channel.type),
          ...settings.fields,
        } as APIChannel);
        if ("refused" in flagged) return flagged.refused;
        const lockTo =
          body.lock_permissions && parent
            ? structuredClone(overwritesOf(parent))
            : undefined;
        Object.assign(channel, {
          ...channelFields(body, channel.type),
          ...settings.fields,
          ...flagged,
          ...(body.type === undefined ? {} : { type: body.type }),
          ...("parent_id" in body ? { parent_id: parent?.id ?? null } : {}),
        });
        // No doc lists lock_permissions on Modify Channel (discord.js's setParent sends it). The
        // sync, as Modify Guild Channel Positions describes it, is inferred, not checked.
        const replaced = next ?? lockTo;
        if (replaced) this.replaceOverwrites(channel, replaced, by);
        else this.announceUpdate(channel);
        auditChange(
          this,
          guild,
          AuditLogEvent.ChannelUpdate,
          channel.id,
          {
            before,
            after: {
              ...channelFacts(channel),
              position: (channel as { position?: number }).position,
            },
          },
          by,
        );
        return respond.json(channel);
      }),
    );

    // resources/channel#edit-channel-permissions: needs MANAGE_ROLES on the channel, and "only
    // permissions your bot has in the guild or parent channel (if applicable) can be
    // allowed/denied (unless your bot has a MANAGE_ROLES overwrite in the channel)". The contract
    // run got 50013 for an overwrite allowing Manage Server, which the bot doesn't hold.
    rest.route(
      "PUT",
      "/channels/:channelId/permissions/:overwriteId",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        if ("thread_metadata" in channel) return respond.wrongChannelType();
        const hidden = this.checkBotPerms(channel, 0n);
        if (hidden) return hidden;
        const body = req.body as
          | RESTPutAPIChannelPermissionJSONBody
          | undefined;
        const malformed = formError(overwriteProblems([], body ?? {}));
        if (malformed) return malformed;
        const denied = this.checkBotPerms(channel, Permission.ManageRoles);
        if (denied) return denied;
        const next = {
          id: req.params.overwriteId!,
          type: body?.type ?? 0,
          allow: String(body?.allow ?? 0),
          deny: String(body?.deny ?? 0),
        };
        // For a role or a member the server doesn't have (test guild, 2026-12-29).
        if (
          "guild_id" in channel &&
          !overwriteFits(state.requireGuild(channel.guild_id!), next)
        )
          return respond.error(404, 10009, "Unknown Overwrite");
        const others = overwritesOf(channel).filter(({ id }) => id !== next.id);
        if (this.changesUnheld(channel, [...others, next]))
          return respond.missingPermissions();
        this.setOverwrite(
          channel,
          { id: req.params.overwriteId!, type: body?.type ?? 0 },
          {
            allow: BigInt(body?.allow ?? 0),
            deny: BigInt(body?.deny ?? 0),
          },
          { id: state.bot.id, reason: reasonOf(req) },
        );
        return respond.noContent();
      }),
    );

    // resources/channel#delete-channel-permission: needs MANAGE_ROLES, "Returns a 204 empty response
    // on success. Fires a Channel Update Gateway event." So is deleting one that isn't there (test
    // guild, 2026-12-29).
    rest.route(
      "DELETE",
      "/channels/:channelId/permissions/:overwriteId",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        const denied = this.checkBotPerms(channel, Permission.ManageRoles);
        if (denied) return denied;
        const overwrites =
          "permission_overwrites" in channel
            ? channel.permission_overwrites
            : undefined;
        const i =
          overwrites?.findIndex((o) => o.id === req.params.overwriteId) ?? -1;
        if (i === -1) return respond.noContent();
        const left = overwrites!.toSpliced(i, 1);
        if (this.changesUnheld(channel, left))
          return respond.missingPermissions();
        this.replaceOverwrites(channel, left, {
          id: state.bot.id,
          reason: reasonOf(req),
        });
        return respond.noContent();
      }),
    );

    // Permission-checked like Discord: VIEW_CHANNEL then SEND_MESSAGES, 50001 vs 50013. A category or a
    // forum takes no message: the test guild answered 50008 to a full or an empty one, with Send Messages
    // or without (2026-12-29). A bad field comes before the missing Send Messages, and a channel the bot
    // can't view before both (2026-12-29).
    rest.route(
      "POST",
      "/channels/:channelId/messages",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        if (
          channel.type === ChannelType.GuildCategory ||
          channel.type === ChannelType.GuildForum
        )
          return (
            this.checkBotPerms(channel, 0n) ??
            respond.error(
              400,
              50008,
              "Cannot send messages in a non-text channel",
            )
          );
        const hidden = this.checkBotPerms(channel, 0n);
        if (hidden) return hidden;
        const { answer, post, nonce } = newMessage(this, {
          route: "channel",
          channel,
          senderId: state.bot.id,
          body: req.body,
          files: req.files,
          denied: this.checkBotPerms(channel, Permission.SendMessages),
        });
        if (answer) return answer;
        // A user who turned off DMs from server members can't be messaged: 50007 "Cannot send
        // messages to this user" (Discord's code table). The 403 status is inferred, not checked.
        if (
          channel.type === ChannelType.DM &&
          channel.recipients?.some((u) => state.closedDms.has(u.id))
        )
          return respond.error(403, 50007, "Cannot send messages to this user");
        // Someone who shares no server with the bot, such as a member it just kicked: 50278 with this message
        // (Discord's code table). The 403 is what bots log, not checked: it takes messaging a stranger.
        if (
          channel.type === ChannelType.DM &&
          !channel.recipients?.some((u) => state.sharesGuild(u.id))
        )
          return respond.error(
            403,
            50278,
            "Cannot send messages to this user due to having no mutual guilds",
          );
        // topics/threads: "Sending a message will automatically unarchive the thread, unless the
        // thread has been locked by a moderator"; a locked one only unarchives with MANAGE_THREADS.
        const locked = lockedAnswer(this, channel);
        if (locked) return locked;
        if ("thread_metadata" in channel && channel.thread_metadata?.archived)
          unarchive(this, channel);
        return respond.json({ ...post(), ...nonce });
      }),
    );

    rest.route(
      "GET",
      "/channels/:channelId/messages",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        // docs.discord.food/resources/message#list-messages: needs VIEW_CHANNEL; without
        // READ_MESSAGE_HISTORY "this will return no messages".
        const denied = this.checkBotPerms(channel, 0n);
        if (denied) return denied;
        const malformed = formError(limitProblems(req.query, 100));
        if (malformed) return malformed;
        if (this.checkBotPerms(channel, Permission.ReadMessageHistory))
          return respond.json([]);
        const limit = Number(req.query.get("limit") ?? 50);
        const before = req.query.get("before");
        const after = req.query.get("after");
        let list = [...this.historyIn(channel)].reverse(); // newest first, as Discord returns
        // With both, the test guild went by `after` alone (2026-12-29).
        if (before && !after)
          list = list.filter((m) => BigInt(m.id) < BigInt(before));
        // "Get messages around this message ID": those on each side of it, the message included. That an
        // even `limit` leaves the older side one short is inferred, not checked.
        const around = req.query.get("around");
        if (around && !before && !after) {
          const at = list.filter((m) => BigInt(m.id) > BigInt(around)).length;
          const newer = Math.floor(limit / 2);
          list = list.slice(Math.max(0, at - newer), at - newer + limit);
        }
        if (after)
          list = list
            .filter((m) => BigInt(m.id) > BigInt(after))
            .reverse()
            .slice(0, limit)
            .reverse();
        return respond.json(list.slice(0, limit).map((m) => this.readable(m)));
      }),
    );

    rest.route(
      "PATCH",
      "/channels/:channelId/messages/:messageId",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        const denied =
          this.checkBotPerms(channel, 0n) ?? archivedAnswer(channel);
        if (denied) return denied;
        const message = this.historyIn(channel).find(
          (m) => m.id === req.params.messageId,
        );
        if (!message) return respond.unknownMessage();
        if (!ORDINARY.includes(message.type)) return systemMessage();
        const { answer, apply } = messageEdit(this, {
          route: "channel",
          message,
          senderId: state.bot.id,
          body: req.body,
          files: req.files,
        });
        return answer ?? respond.json(apply());
      }),
    );

    // Discord's docs, resources/message#delete-message: another user's message in a guild
    // channel needs MANAGE_MESSAGES. 204, fires MESSAGE_DELETE { id, channel_id, guild_id? }. In
    // a DM the bot can delete only its own: another user's answers 50003 "Cannot execute action
    // on a DM channel", as bulk delete does (Discord's code table; the pairing is inferred).
    rest.route(
      "DELETE",
      "/channels/:channelId/messages/:messageId",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        const message = this.historyIn(channel).find(
          (m) => m.id === req.params.messageId,
        );
        if (!message) return respond.unknownMessage();
        const others = message.author.id !== state.bot.id;
        if (others && !("guild_id" in channel && channel.guild_id))
          return respond.error(
            400,
            50003,
            "Cannot execute action on a DM channel",
          );
        const denied =
          this.checkBotPerms(
            channel,
            others ? Permission.ManageMessages : 0n,
          ) ?? archivedAnswer(channel);
        if (denied) return denied;
        if (UNDELETABLE.includes(message.type)) return systemMessage();
        this.deleteMessage(message);
        return respond.noContent();
      }),
    );

    // docs.discord.food/resources/message#get-message: READ_MESSAGE_HISTORY in guild channels.
    rest.route(
      "GET",
      "/channels/:channelId/messages/:messageId",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        const denied = this.checkBotPerms(
          channel,
          Permission.ReadMessageHistory,
        );
        if (denied) return denied;
        const message = this.historyIn(channel).find(
          (m) => m.id === req.params.messageId,
        );
        return message
          ? respond.json(this.readable(message))
          : respond.unknownMessage();
      }),
    );

    // docs.discord.food/resources/message#create-reaction: ADD_REACTIONS when nobody has reacted with
    // this emoji yet. It also names READ_MESSAGE_HISTORY, but the test guild took a reaction without it
    // (2026-12-29). 204, fires MESSAGE_REACTION_ADD.
    rest.route(
      "PUT",
      "/channels/:channelId/messages/:messageId/reactions/:emoji/@me",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        const message = this.historyIn(channel).find(
          (m) => m.id === req.params.messageId,
        );
        if (!message) return respond.unknownMessage();
        const emoji = reactionEmoji(state, message, req.params.emoji!);
        const denied =
          this.checkBotPerms(channel, reactionNeeds(message, emoji)) ??
          archivedAnswer(channel);
        if (denied) return denied;
        // "or the request will fail with 10014: Unknown Emoji".
        if (!emoji) return respond.error(400, 10014, "Unknown Emoji");
        this.addReaction(state.bot, message, emoji);
        return respond.noContent();
      }),
    );

    // docs.discord.food/resources/message#delete-own-reaction: 204, fires MESSAGE_REACTION_REMOVE.
    rest.route(
      "DELETE",
      "/channels/:channelId/messages/:messageId/reactions/:emoji/@me",
      authed((req) => {
        const channel = state.channels.get(req.params.channelId!);
        if (!channel) return respond.unknownChannel();
        const message = this.historyIn(channel).find(
          (m) => m.id === req.params.messageId,
        );
        if (!message) return respond.unknownMessage();
        const denied =
          this.checkBotPerms(channel, 0n) ?? archivedAnswer(channel);
        if (denied) return denied;
        const emoji = reactionEmoji(state, message, req.params.emoji!);
        if (!emoji) return respond.error(400, 10014, "Unknown Emoji");
        this.removeReaction(state.bot.id, message, emoji);
        return respond.noContent();
      }),
    );

    // docs.discord.food/resources/channel#list-guild-active-threads: the threads and, for each the bot
    // is in, its member. The test guild left out a private thread the bot had left, and listed the
    // public ones of a channel it couldn't view (2026-12-27).
    rest.route(
      "GET",
      "/guilds/:guildId/threads/active",
      authed((req) => {
        if (!state.guilds.has(req.params.guildId!))
          return respond.error(404, 10004, "Unknown Guild");
        const threads = [...state.channels.values()]
          .filter(
            (c) =>
              "thread_metadata" in c &&
              c.guild_id === req.params.guildId &&
              !c.thread_metadata?.archived &&
              reachesThread(state, state.bot.id, c),
          )
          .sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
        return respond.json({
          threads,
          members: threads.flatMap(
            (t) => state.threadMember(t.id, state.bot.id) ?? [],
          ),
        });
      }),
    );

    // docs.discord.food/resources/channel#list-public-archived-threads, #list-private-archived-threads
    // and #list-joined-private-archived-threads: archived threads of the channel, `limit` 2-100
    // (default 50). Public lists public and announcement threads, private lists private threads
    // and also needs MANAGE_THREADS, refused with 50001 Missing Access rather than 50013 (checked
    // by the contract run); both go newest archive_timestamp first with `before` an ISO
    // timestamp. Joined lists the private threads the bot is in, newest id first with `before` an
    // id. `members` has the bot's thread member for each thread it joined.
    type Thread = APIChannel & {
      parent_id?: string | null;
      thread_metadata: { archived: boolean; archive_timestamp: string };
    };
    const archivedRoute = (
      path: string,
      needed: bigint,
      include: (thread: Thread) => boolean,
      ordered: (threads: Thread[], before: string | null) => Thread[],
      /** Permissions whose absence Discord answers with 50001, not 50013. */
      access = 0n,
    ) =>
      rest.route(
        "GET",
        path,
        authed((req) => {
          const channel = state.channels.get(req.params.channelId!);
          if (!channel) return respond.unknownChannel();
          const denied = this.checkBotPerms(channel, needed);
          if (denied) return denied;
          if (channel.type === ChannelType.GuildVoice)
            return respond.wrongChannelType();
          const malformed = formError([
            ...limitProblems(req.query, 100, 2),
            // The joined ones page by id, which `authed` leaves to here.
            ...(path.includes("/@me/")
              ? req.query.has("before")
                ? idProblems(["before"], req.query.get("before"))
                : []
              : dateProblems(["before"], req.query.get("before"))),
          ]);
          if (malformed) return malformed;
          if (access && this.checkBotPerms(channel, access))
            return respond.missingAccess();
          const limit = Number(req.query.get("limit") ?? 50);
          const archived = ordered(
            [...state.channels.values()].filter(
              (c): c is Thread =>
                "thread_metadata" in c &&
                c.parent_id === channel.id &&
                !!c.thread_metadata?.archived &&
                include(c as Thread),
            ),
            req.query.get("before"),
          );
          const threads = archived.slice(0, limit);
          return respond.json({
            threads,
            members: threads.flatMap(
              (t) => state.threadMember(t.id, state.bot.id) ?? [],
            ),
            has_more: archived.length > limit,
          });
        }),
      );
    const byArchiveTime = (threads: Thread[], before: string | null) =>
      threads
        .filter(
          (t) =>
            !before ||
            t.thread_metadata.archive_timestamp <
              new Date(before).toISOString(),
        )
        .sort((a, b) =>
          b.thread_metadata.archive_timestamp.localeCompare(
            a.thread_metadata.archive_timestamp,
          ),
        );
    const isPrivate = (t: Thread) => t.type === ChannelType.PrivateThread;
    archivedRoute(
      "/channels/:channelId/threads/archived/public",
      Permission.ReadMessageHistory,
      (t) => !isPrivate(t),
      byArchiveTime,
    );
    archivedRoute(
      "/channels/:channelId/threads/archived/private",
      Permission.ReadMessageHistory,
      isPrivate,
      byArchiveTime,
      Permission.ManageThreads,
    );
    archivedRoute(
      "/channels/:channelId/users/@me/threads/archived/private",
      Permission.ReadMessageHistory,
      (t) => isPrivate(t) && !!state.threadMember(t.id, state.bot.id),
      (threads, before) =>
        threads
          .filter((t) => !before || BigInt(t.id) < BigInt(before))
          .sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1)),
    );

    // docs.discord.food/resources/user#get-user. 10013 Unknown User is from Discord's code table.
    rest.route(
      "GET",
      "/users/:userId",
      authed((req) => {
        const user = state.users.get(req.params.userId!);
        if (user === state.bot) return respond.json(account());
        return user
          ? respond.json(user)
          : respond.error(404, 10013, "Unknown User");
      }),
    );

    // docs.discord.food/resources/channel#create-private-channel: one recipient returns the DM.
    rest.route(
      "POST",
      "/users/@me/channels",
      authed((req) => {
        const body = req.body as
          | RESTPostAPICurrentUserCreateDMChannelJSONBody
          | undefined;
        const recipient = body?.recipient_id;
        const malformed = formError(
          recipient == null
            ? [
                {
                  path: [],
                  code: "CHANNEL_RECIPIENT_REQUIRED",
                  message: "At least one channel recipient is required.",
                },
              ]
            : idProblems(["recipient_id"], recipient),
        );
        if (malformed) return malformed;
        const user = state.users.get(recipient!);
        // Both as the test guild's bot was answered on 2026-12-29.
        if (!user) return respond.error(400, 50033, "Invalid Recipient(s)");
        if (user.id === state.bot.id)
          return respond.error(400, 50007, "Cannot send messages to this user");
        return respond.json(state.dmChannel(user.id));
      }),
    );

    // The CDN: attachment bytes, unauthenticated like cdn.discordapp.com.
    rest.route("GET", "/attachments/:channelId/:attachmentId/:name", (req) => {
      const file = state.files.get(req.params.attachmentId!);
      if (!file) return respond.error(404, 0, "404: Not Found");
      const { content_type: type = "application/octet-stream" } =
        file.attachment;
      return { status: 200, file: { data: file.data, contentType: type } };
    });

    // ---- interactions ----
    /** Who writes `run`'s reply, its follow-ups and their edits, and where. */
    const writtenBy = (run: InteractionRun, req: RestRequest) => ({
      route: "interaction" as const,
      channel: state.requireChannel(run.channelId),
      senderId: state.bot.id,
      files: req.files,
    });
    /** What makes a message an answer to `run`; a follow-up names the reply it follows. */
    const responseTo = (run: InteractionRun, followsUp?: string) => ({
      webhookId: state.applicationId,
      // "Responses to Message Components [include] a message reference object as components always
      // exist on preexisting messages" (receiving-and-responding#message-interaction-object).
      ...(run.source && !followsUp
        ? {
            about: {
              type: 0,
              message_id: run.source.id,
              channel_id: run.channelId,
              ...(run.guildId ? { guild_id: run.guildId } : {}),
            },
          }
        : {}),
      interaction: {
        id: run.id,
        type: run.type,
        userId: run.userId,
        guildId: run.guildId,
        ...(followsUp ? {} : { commandName: run.commandName }),
        target: run.target,
        interactedMessageId: run.source?.id,
        originalResponseMessageId: followsUp,
      },
    });
    const editOriginal = (
      run: InteractionRun,
      message: APIMessage,
      req: RestRequest,
    ) => {
      const { answer, apply } = messageEdit(this, {
        ...writtenBy(run, req),
        message,
        body: req.body,
      });
      if (answer) return answer;
      const updated = apply();
      run.state = "replied";
      run.emit("change");
      return respond.json(updated);
    };

    // An interaction whose message or channel the bot deleted meanwhile: 10008 or 10003, as the test
    // guild answered the channel routes on 2026-12-26 (inferred for these).
    rest.route("POST", "/interactions/:id/:token/callback", (req) => {
      const run = this.interactions.get(req.params.id!);
      if (!run || run.token !== req.params.token)
        return respond.unknownInteraction();
      if (run.state !== "pending") return respond.alreadyAcknowledged();
      if (botNow() - run.createdAt > this.interactionDeadlineMs)
        return respond.unknownInteraction();

      const body = req.body as RESTPostAPIInteractionCallbackJSONBody;
      const { type } = body;
      const data = "data" in body ? body.data : undefined;
      // receiving-and-responding#interaction-callback-type: AUTOCOMPLETE_RESULT (8) answers an
      // autocomplete, and an autocomplete takes nothing else. Discord's answer otherwise is unchecked.
      const isAutocomplete =
        run.type === InteractionType.ApplicationCommandAutocomplete;
      if (
        isAutocomplete !==
        (type === InteractionResponseType.ApplicationCommandAutocompleteResult)
      )
        return rest.gap(`callback type ${type} on a ${run.type} interaction`);
      const overLimit =
        type === InteractionResponseType.Modal
          ? modalLimitError(data)
          : isAutocomplete
            ? choicesLimitError(data)
            : undefined;
      if (overLimit) return overLimit;
      switch (body.type) {
        case InteractionResponseType.ChannelMessageWithSource: {
          if (!state.channels.has(run.channelId))
            return respond.unknownChannel();
          const { answer, post } = newMessage(this, {
            ...writtenBy(run, req),
            body: data,
          });
          if (answer) return answer;
          const message = post(responseTo(run));
          run.ephemeral = !!((message.flags ?? 0) & MessageFlags.Ephemeral);
          run.originalMessage = message;
          run.state = "replied";
          break;
        }
        // Its `data` holds flags alone, "only EPHEMERAL" (interactions/receiving-and-responding
        // #interaction-response-object-interaction-callback-type).
        case InteractionResponseType.DeferredChannelMessageWithSource: {
          if (!state.channels.has(run.channelId))
            return respond.unknownChannel();
          const flags = (body.data?.flags ?? 0) & MessageFlags.Ephemeral;
          run.ephemeral = flags !== 0;
          const message = state.createMessage({
            channelId: run.channelId,
            authorId: state.bot.id,
            flags: flags | MessageFlags.Loading,
            ...responseTo(run),
          });
          run.originalMessage = message;
          run.state = "deferred";
          this.gateway.dispatchMessage("MESSAGE_CREATE", message);
          break;
        }
        // docs.discord.food/interactions/receiving-and-responding: types 6 and 7 are for
        // MESSAGE_COMPONENT and MODAL_SUBMIT only. What Discord answers otherwise is unchecked: a Gap.
        case InteractionResponseType.DeferredMessageUpdate:
          if (!run.source)
            return rest.gap(`callback type 6 on a ${run.type} interaction`);
          run.state = "deferred";
          break;
        case InteractionResponseType.UpdateMessage: {
          if (!run.source)
            return rest.gap(`callback type 7 on a ${run.type} interaction`);
          if (!run.original) return respond.unknownMessage();
          const { answer, apply } = messageEdit(this, {
            ...writtenBy(run, req),
            message: run.original,
            body: data,
          });
          if (answer) return answer;
          apply();
          run.state = "replied";
          break;
        }
        // docs.discord.food/interactions/receiving-and-responding: MODAL (9) is allowed by
        // APPLICATION_COMMAND and MESSAGE_COMPONENT only. What Discord answers otherwise is unchecked.
        case InteractionResponseType.ApplicationCommandAutocompleteResult:
          run.choices = body.data?.choices ?? [];
          run.state = "replied";
          break;
        case InteractionResponseType.Modal:
          if (
            run.type !== InteractionType.ApplicationCommand &&
            run.type !== InteractionType.MessageComponent
          )
            return rest.gap(`callback type 9 on a ${run.type} interaction`);
          run.modal = body.data;
          run.state = "modal";
          break;
        default:
          return rest.gap(`interaction callback type ${type}`);
      }
      run.responseType = type;
      run.emit("change");
      if (req.query.get("with_response") !== "true") return respond.noContent();
      // Discord's docs give a deferral no message, but Discord does: a deferred reply's resource is of
      // type 4 and holds the loading message, an update's holds the updated message, and a deferred
      // update has none. Recorded on Discord on 2026-11-15 by github.com/meocord/meocord (pull 977),
      // and the `interaction` keys on 2026-11-14 by github.com/draca/CordSharp
      // (Vectors/Live/Interactive.ResponseWithResult.json). For a form: inferred, not checked.
      const message =
        type === InteractionResponseType.Modal ? undefined : run.original;
      const resourceType =
        type === InteractionResponseType.DeferredChannelMessageWithSource
          ? InteractionResponseType.ChannelMessageWithSource
          : type;
      const flags = message?.flags ?? 0;
      return respond.json({
        interaction: {
          id: run.id,
          type: run.type,
          ...(message && {
            response_message_id: message.id,
            response_message_loading: !!(flags & MessageFlags.Loading),
            response_message_ephemeral: !!(flags & MessageFlags.Ephemeral),
          }),
          channel_id: run.channelId,
          ...(run.guildId && { guild_id: run.guildId }),
        },
        ...(message &&
          type !== InteractionResponseType.DeferredMessageUpdate && {
            resource: { type: resourceType, message },
          }),
      });
    });

    const runFor = (req: { params: Record<string, string> }) => {
      if (req.params.appId !== state.applicationId) return undefined;
      return [...this.interactions.values()].find(
        (r) => r.token === req.params.token,
      );
    };

    /** A Route an interaction's token gives access to. Once the token expires, it's refused. */
    const tokenRoute = (
      method: string,
      path: string,
      handler: (
        req: RestRequest,
        run: InteractionRun | undefined,
      ) => ReturnType<RestHandler>,
    ) =>
      rest.route(method, `/webhooks/:appId/:token${path}`, (req) => {
        const run = runFor(req);
        return run && botNow() - run.createdAt > INTERACTION_TOKEN_MS
          ? respond.invalidWebhookToken()
          : handler(req, run);
      });

    tokenRoute("PATCH", "/messages/@original", (req, run) => {
      if (!run || run.state === "pending") return respond.unknownWebhook();
      const original = run.original;
      if (!original) return respond.unknownMessage();
      return editOriginal(run, original, req);
    });

    tokenRoute("GET", "/messages/@original", (req, run) => {
      if (!run) return respond.unknownWebhook();
      return run.original
        ? respond.json(run.original)
        : respond.unknownMessage();
    });

    // interactions/receiving-and-responding#delete-original-interaction-response: 204.
    tokenRoute("DELETE", "/messages/@original", (req, run) => {
      if (!run || run.state === "pending") return respond.unknownWebhook();
      const original = run.original;
      if (!original) return respond.unknownMessage();
      this.deleteMessage(original);
      run.emit("change");
      return respond.noContent();
    });

    // Get, Modify and Delete Followup Message "do not support ephemeral followups"; what Discord
    // answers for one is undocumented, so it's a Gap.
    const followupFor = (req: RestRequest, run: InteractionRun | undefined) => {
      const sent = run?.followups.find((m) => m.id === req.params.messageId);
      const message = sent && state.find(sent);
      if (!run || !message) return { refused: respond.unknownMessage() };
      if ((message.flags ?? 0) & MessageFlags.Ephemeral)
        return { refused: rest.gap(`${req.method} an ephemeral followup`) };
      return { run, message };
    };

    tokenRoute("GET", "/messages/:messageId", (req, run) => {
      const { refused, message } = followupFor(req, run);
      return refused ?? respond.json(message);
    });

    tokenRoute("PATCH", "/messages/:messageId", (req, byToken) => {
      const { refused, run, message } = followupFor(req, byToken);
      if (refused) return refused;
      const { answer, apply } = messageEdit(this, {
        ...writtenBy(run, req),
        message,
        body: req.body,
      });
      if (answer) return answer;
      const updated = apply();
      run.emit("change");
      return respond.json(updated);
    });

    tokenRoute("DELETE", "/messages/:messageId", (req, byToken) => {
      const { refused, run, message } = followupFor(req, byToken);
      if (refused) return refused;
      this.deleteMessage(message);
      run.followups.splice(run.followups.indexOf(message), 1);
      run.emit("change");
      return respond.noContent();
    });

    tokenRoute("POST", "", (req, run) => {
      if (!run || run.state === "pending") return respond.unknownWebhook();
      // Discord's docs (discord-api-docs, Create Followup Message): right after a
      // DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE, a followup edits the loading message instead of
      // creating one, and the ephemeral flag is ignored.
      const original = run.original;
      if (
        run.state === "deferred" &&
        run.responseType ===
          InteractionResponseType.DeferredChannelMessageWithSource &&
        original
      )
        return editOriginal(run, original, req);
      if (!state.channels.has(run.channelId)) return respond.unknownChannel();
      const { answer, post } = newMessage(this, {
        ...writtenBy(run, req),
        body: req.body,
      });
      if (answer) return answer;
      const message = post(responseTo(run, run.originalMessage?.id));
      run.followups.push(message);
      run.emit("change");
      return respond.json(message);
    });
    registerMemberRoutes(this, authed);
    registerGuildRoutes(this, authed);
    registerGuildSettingsRoutes(this, authed);
    registerSearchRoute(this, authed);
    registerPermissionRoutes(this, authed);
    registerMonetizationRoutes(this, authed);
    registerInviteRoutes(this, authed);
    registerTemplateRoutes(this, authed);
    registerVoiceRoutes(this, authed);
    registerScheduledEventRoutes(this, authed);
    registerExpressionRoutes(this, authed);
    registerSoundboardRoutes(this, authed);
    registerAutoModRoutes(this, authed);
    registerPollRoutes(this, authed);
    registerTypingRoute(this, authed);
    registerStageRoutes(this, authed);
    registerThreadRoutes(this, authed);
  }

  /**
   * Removes `message` and announces MESSAGE_DELETE { id, channel_id, guild_id? }
   * (gateway-events#message-delete), with GUILD_MESSAGES in guilds and DIRECT_MESSAGES in DMs. An
   * ephemeral message lived only in the user's client, so its deletion isn't announced (inferred).
   */
  deleteMessage(message: APIMessage) {
    const channel = this.state.requireChannel(message.channel_id);
    this.state.deleteMessage(channel.id, message.id);
    if ((message.flags ?? 0) & MessageFlags.Ephemeral) return;
    const guildId =
      "guild_id" in channel && channel.guild_id ? channel.guild_id : undefined;
    this.gateway.dispatch(
      GatewayDispatchEvents.MessageDelete,
      {
        id: message.id,
        channel_id: channel.id,
        ...(guildId ? { guild_id: guildId } : {}),
      },
      guildId
        ? GatewayIntentBits.GuildMessages
        : GatewayIntentBits.DirectMessages,
    );
  }

  /**
   * `message` as REST returns it. Without the Message Content intent turned on in the Developer
   * Portal, Discord empties "fields that expose message content across Discord's APIs"
   * (events/gateway#message-content-intent), REST included, whatever intents the bot identified
   * with; DMs, the bot's own messages and messages that mention it keep theirs.
   */
  readable(message: APIMessage): APIMessage {
    if (this.privilegedIntents & GatewayIntentBits.MessageContent)
      return message;
    const channel = this.state.channels.get(message.channel_id);
    const inGuild = !!channel && "guild_id" in channel && !!channel.guild_id;
    if (
      !inGuild ||
      message.author.id === this.state.bot.id ||
      message.mentions.some((u) => u.id === this.state.bot.id)
    )
      return message;
    return withoutContent(message);
  }

  /**
   * Whether going from `channel`'s overwrites to `next` changes a permission the bot may not grant: one
   * it lacks in the category, or in the server without one. Only what changes counts: the test guild
   * took an overwrite that kept a denied permission the bot lacked in the category, and refused one
   * that lifted it and the deletion of the overwrite that held it. Modify Channel did take all of them,
   * from a bot that held the permission in the server, hence `orInServer` (2026-12-27).
   */
  private changesUnheld(
    channel: APIChannel,
    next: APIOverwrite[],
    {
      category,
      orInServer = false,
    }: { category?: APIChannel | undefined; orInServer?: boolean } = {},
  ): boolean {
    const guild = this.state.requireGuild(
      (channel as { guild_id: string }).guild_id,
    );
    const parentId = "parent_id" in channel ? channel.parent_id : null;
    const parent =
      category ?? (parentId ? this.state.channels.get(parentId) : undefined);
    const bot = this.state.bot.id;
    const held =
      computePermissions(this.state, guild, bot, parent) |
      (orInServer ? computePermissions(this.state, guild, bot) : 0n);
    const before = overwritesOf(channel);
    const changed = [...before, ...next].reduce((bits, { id }) => {
      const a = before.find((o) => o.id === id);
      const b = next.find((o) => o.id === id);
      return (
        bits |
        (BigInt(a?.allow ?? 0) ^ BigInt(b?.allow ?? 0)) |
        (BigInt(a?.deny ?? 0) ^ BigInt(b?.deny ?? 0))
      );
    }, 0n);
    return (changed & ~held) !== 0n && !this.hasManageRolesOverwrite(channel);
  }

  /** Whether an overwrite in `channel`, for the bot or one of its roles, allows Manage Roles. */
  private hasManageRolesOverwrite(channel: APIChannel): boolean {
    const guild = this.state.requireGuild(
      (channel as { guild_id: string }).guild_id,
    );
    const roles = guild.members.get(this.state.bot.id)?.roles ?? [];
    const overwrites =
      "permission_overwrites" in channel
        ? (channel.permission_overwrites ?? [])
        : [];
    return overwrites.some(
      (o) =>
        (o.id === this.state.bot.id || roles.includes(o.id)) &&
        (BigInt(o.allow) & Permission.ManageRoles) !== 0n,
    );
  }

  /**
   * The refusal the bot gets in `channel` without `needed`. VIEW_CHANNEL first: without it "other
   * channel permissions are effectively ignored" (docs.discord.food/topics/permissions). In a voice or
   * stage channel CONNECT comes next, with the same answer: the test guild refused every request about one
   * without it, giving itself CONNECT back included, but for a new invite (2026-12-27). That's `unconnected`.
   */
  checkBotPerms(
    channel: APIChannel,
    needed: bigint,
    { unconnected = false }: { unconnected?: boolean } = {},
  ) {
    if (!("guild_id" in channel) || !channel.guild_id) return undefined;
    const guild = this.state.requireGuild(channel.guild_id);
    const perms = computePermissions(
      this.state,
      guild,
      this.state.bot.id,
      channel,
    );
    if (
      !(perms & Permission.ViewChannel) ||
      !reachesThread(this.state, this.state.bot.id, channel)
    )
      return respond.missingAccess();
    if (!unconnected && !opens(channel, perms)) return respond.missingAccess();
    const missing = neededIn(channel, needed) & ~perms;
    // The test guild answers a missing Send Messages in Threads as if the thread weren't there, and a
    // missing Read Message History likewise, even when Pin Messages is missing too (2026-12-29).
    if (
      missing &
      (Permission.SendMessagesInThreads | Permission.ReadMessageHistory)
    )
      return respond.missingAccess();
    return missing ? respond.missingPermissions() : undefined;
  }
}

const systemMessage = () =>
  respond.error(403, 50021, "Cannot execute action on a system message");

const unknownCommand = () =>
  respond.error(404, 10063, "Unknown application command");

export async function createDiscordMock(
  options?: DiscordMockOptions,
): Promise<DiscordMock> {
  return new DiscordMock(options).listen();
}

/**
 * docs.discord.food/resources/message#create-reaction: ADD_REACTIONS when nobody has reacted with this
 * emoji yet. Not the READ_MESSAGE_HISTORY it also names, which the test guild didn't ask of the bot.
 * A member's is taken to be the same as the bot's (inferred, not checked).
 */
const reactionNeeds = (message: APIMessage, emoji?: APIPartialEmoji) =>
  emoji && message.reactions?.some((r) => emojiKey(r.emoji) === emojiKey(emoji))
    ? 0n
    : Permission.AddReactions;

/** discord.com/developers/docs/resources/message#message-object-message-types: "Deletable" false. */
const UNDELETABLE = [
  MessageType.RecipientAdd,
  MessageType.RecipientRemove,
  MessageType.Call,
  MessageType.ChannelNameChange,
  MessageType.ChannelIconChange,
  MessageType.ThreadStarterMessage,
];

/** Whether `guild` has the role or the member `overwrite` is for. */
const overwriteFits = (
  guild: GuildRecord,
  { id, type }: { id: string; type?: unknown },
) => (Number(type ?? 0) === 1 ? guild.members.has(id) : guild.roles.has(id));

/** Why `parentId` can't hold a channel of `type` in `guild` (test guild, 2026-12-29). */
function parentError(
  state: DiscordState,
  guild: GuildRecord,
  parentId: unknown,
  type: ChannelType,
) {
  if (parentId == null) return undefined;
  const parent = state.channels.get(String(parentId));
  const refused = (code: string, message: string) =>
    formError([{ path: ["parent_id"], code, message }]);
  if (!parent || !("guild_id" in parent) || parent.guild_id !== guild.id)
    return refused("CHANNEL_PARENT_INVALID", "Category does not exist");
  if (parent.type !== ChannelType.GuildCategory)
    return refused("CHANNEL_PARENT_INVALID_TYPE", "Not a category");
  return type === ChannelType.GuildCategory
    ? refused(
        "CHANNEL_PARENT_INVALID_PARENT",
        "Categories cannot have subcategories",
      )
    : undefined;
}

/** What a bot can post and a member can't. */
const BOTS_ONLY = ["embeds", "components"];
const V2 = MessageFlags.IsComponentsV2;

/** Types stop these. In JavaScript, a field left out in silence would fail the test for another reason. */
function onlyTakes(
  user: APIUser,
  what: string,
  input: object,
  takes: string[],
) {
  const other = Object.entries(input).find(
    ([field, value]) => value !== undefined && !takes.includes(field),
  )?.[0];
  if (!other) return;
  throw new Error(
    `discordjs-test-kit: ${user.username} can't ${what} ${other}: ${!user.bot && BOTS_ONLY.includes(other) ? "only a bot can, such as one made with bot: true" : `${what === "post" ? "a post" : "an edit"} takes ${takes.join(", ")}`}`,
  );
}

/** The embeds and components of another bot's message, its builders as the JSON they make. */
function botParts(user: APIUser, { embeds, components }: BotEdit) {
  const plain = <T>(value: unknown) =>
    value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as T);
  const parts = {
    embeds: plain<APIEmbed[]>(embeds),
    components: plain<APIMessageTopLevelComponent[]>(components),
  };
  const refused = formError(
    messageProblems(parts, isV2(parts.components ?? [])),
  );
  if (refused)
    throw new Error(
      `discordjs-test-kit: ${user.username} can't post that, Discord refuses it: ${JSON.stringify((refused.body as { errors: unknown }).errors)}`,
    );
  return { ...parts, components: componentTexts(parts.components) };
}

/** Anything but a row of buttons or a menu takes IS_COMPONENTS_V2 (components/reference). */
const isV2 = (components: APIMessageTopLevelComponent[]) =>
  components.some(({ type }) => type !== ComponentType.ActionRow);

/** components/reference: with IS_COMPONENTS_V2, `content` and `embeds` "will no longer work". */
function requireSendable(
  user: APIUser,
  message: {
    content: string;
    embeds: APIEmbed[];
    components: APIMessageTopLevelComponent[];
    flags: number;
  },
) {
  if (message.flags & V2 && (message.content || message.embeds.length))
    throw new Error(
      `discordjs-test-kit: ${user.username} can't post content or embeds with containers, sections or text displays: Discord refuses both in one message. Put the text in a text display`,
    );
}

/** The permissions a member's post takes for what it carries. */
const partsNeed = ({
  files,
  embeds,
  replyTo,
}: Pick<BotMessage, "files" | "embeds" | "replyTo">) =>
  (files?.length ? Permission.AttachFiles : 0n) |
  (embeds?.length ? Permission.EmbedLinks : 0n) |
  (replyTo ? Permission.ReadMessageHistory : 0n);

const overwritesOf = (channel: APIChannel): APIOverwrite[] =>
  "permission_overwrites" in channel
    ? (channel.permission_overwrites ?? [])
    : [];

/** Whether both lists allow and deny the same, in any order. */
const sameOverwrites = (a: APIOverwrite[], b: APIOverwrite[]) =>
  a.length === b.length &&
  a.every((one) =>
    b.some(
      (o) => o.id === one.id && o.allow === one.allow && o.deny === one.deny,
    ),
  );

/** What only a voice or stage channel has. */
const VOICE_FIELDS = [
  "user_limit",
  "bitrate",
  "rtc_region",
  "video_quality_mode",
];

/**
 * What new threads start with, on a text or an announcement channel; a forum's are in `forumFields`.
 * resources/channel#channel-object: only the Discord app reads `default_auto_archive_duration`, "not
 * the API". That other types take these and leave them out is inferred, not checked.
 */
const THREAD_DEFAULTS = [
  "default_auto_archive_duration",
  "default_thread_rate_limit_per_user",
];

/**
 * The fields a channel of `type` takes from `body`. The test guild took a voice field on a text channel,
 * and a slowmode and `nsfw` on a category, and left them out (2026-12-29).
 */
const channelFields = (body: Record<string, unknown>, type: ChannelType) => {
  const defaults = {
    user_limit: 0,
    bitrate: 64_000,
    video_quality_mode: 1,
    nsfw: false,
    rate_limit_per_user: 0,
  };
  const picked = pick(body, [
    "name",
    "position",
    ...(type === ChannelType.GuildCategory
      ? []
      : ["topic", "nsfw", "rate_limit_per_user"]),
    ...(isVoice({ type }) ? VOICE_FIELDS : []),
    ...(type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement
      ? THREAD_DEFAULTS
      : []),
  ]);
  if (picked.topic != null) picked.topic = String(picked.topic);
  for (const [field, value] of Object.entries(defaults))
    if (field in picked) picked[field] ??= value;
  if (picked.position === null) delete picked.position;
  return picked;
};

/** The fields of `body` named in `keys` that it has. */
function pick(body: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(
    keys.filter((k) => k in body).map((k) => [k, body[k]]),
  );
}

const OPTION_CHECKS: Partial<
  Record<ApplicationCommandOptionType, (v: unknown) => boolean>
> = {
  [ApplicationCommandOptionType.String]: (v) => typeof v === "string",
  [ApplicationCommandOptionType.Integer]: (v) => Number.isInteger(v),
  [ApplicationCommandOptionType.Number]: (v) => typeof v === "number",
  [ApplicationCommandOptionType.Boolean]: (v) => typeof v === "boolean",
  [ApplicationCommandOptionType.User]: (v) => typeof v === "string",
  [ApplicationCommandOptionType.Channel]: (v) => typeof v === "string",
  [ApplicationCommandOptionType.Role]: (v) => typeof v === "string",
  [ApplicationCommandOptionType.Mentionable]: (v) => typeof v === "string",
  [ApplicationCommandOptionType.Attachment]: (v) =>
    typeof v === "object" && v !== null && "data" in v && "name" in v,
};

/** An option as the interaction carries it, nested under its subcommand. */
type CommandOption = {
  type: number;
  value?: unknown;
  options?: CommandOption[];
};

const SUBCOMMAND_TYPES: ApplicationCommandOptionType[] = [
  ApplicationCommandOptionType.Subcommand,
  ApplicationCommandOptionType.SubcommandGroup,
];

/**
 * Walk `path` (subcommand group, subcommand) down the registered schema, and nest the typed
 * options under it the way Discord sends them. Returns the leaf schema for `resolved`.
 */
function commandOptions(
  schema: APIApplicationCommandOption[],
  path: string[],
  input: Record<string, unknown>,
  command: string,
  focused?: string,
): { options: unknown[]; leaf: APIApplicationCommandOption[] } {
  const subcommands = schema.filter((o) => SUBCOMMAND_TYPES.includes(o.type));
  if (!path.length) {
    if (subcommands.length)
      throw new Error(
        `discordjs-test-kit: /${command} needs a subcommand: ${subcommands.map((o) => o.name).join(", ")}`,
      );
    return {
      options: buildOptions(schema, input, command, focused),
      leaf: schema,
    };
  }
  const [next, ...rest] = path;
  const sub = subcommands.find((o) => o.name === next);
  if (!sub)
    throw new Error(
      `discordjs-test-kit: /${command} has no subcommand "${next}". ${subcommands.length ? `It has: ${subcommands.map((o) => o.name).join(", ")}` : "It has none"}`,
    );
  const nested = commandOptions(
    ("options" in sub ? sub.options : undefined) ?? [],
    rest,
    input,
    command,
    focused,
  );
  return {
    options: [{ name: sub.name, type: sub.type, options: nested.options }],
    leaf: nested.leaf,
  };
}

/**
 * Turn `{ text: "hi" }` into Discord's typed option list, validated against what the bot registered.
 * With `focused`, it's an autocomplete: interactions/application-commands#autocomplete says the
 * focused option carries `focused: true` and may be partial, and required options "might not be
 * present". The option must have `autocomplete` set, or the Discord app never asks the bot.
 */
function buildOptions(
  schema: APIApplicationCommandOption[],
  input: Record<string, unknown>,
  command: string,
  focused?: string,
) {
  if (focused !== undefined) {
    const option = schema.find((o) => o.name === focused);
    if (!option || !("autocomplete" in option && option.autocomplete))
      throw new Error(
        `discordjs-test-kit: /${command} option "${focused}" ${option ? "doesn't have autocomplete" : "doesn't exist"}, so the Discord app doesn't ask the bot for suggestions`,
      );
  }
  for (const key of Object.keys(input)) {
    if (!schema.some((o) => o.name === key))
      throw new Error(
        `discordjs-test-kit: /${command} has no option "${key}". ${schema.length ? `It has: ${schema.map((o) => o.name).join(", ")}` : "It takes no options"}`,
      );
  }
  return schema.flatMap((opt) => {
    const value = input[opt.name];
    if (value === undefined) {
      if ("required" in opt && opt.required && focused === undefined)
        throw new Error(
          `discordjs-test-kit: /${command} requires option "${opt.name}"`,
        );
      return [];
    }
    const check = OPTION_CHECKS[opt.type];
    if (!check)
      throw new Error(
        `discordjs-test-kit: option type ${opt.type} not supported yet`,
      );
    if (!check(value))
      throw new Error(
        `discordjs-test-kit: /${command} option "${opt.name}" has the wrong type`,
      );
    const choices = "choices" in opt ? opt.choices : undefined;
    if (choices?.length && !choices.some((c) => c.value === value)) {
      throw new Error(
        `discordjs-test-kit: /${command} option "${opt.name}" must be one of: ${choices.map((c) => (c.name === c.value ? c.name : `${JSON.stringify(c.value)} (${c.name})`)).join(", ")}`,
      );
    }
    // discord-api-docs interactions/application-commands, option structure: min/max_value and
    // min/max_length bound what a user can submit. The Discord app enforces them before sending
    // ("client-side only"), so the Actor refuses what the app would.
    const bound = (key: string) =>
      key in opt
        ? (opt as unknown as Record<string, number | undefined>)[key]
        : undefined;
    const tooSmall = bound("min_value"),
      tooBig = bound("max_value");
    if (typeof value === "number") {
      if (tooSmall !== undefined && value < tooSmall)
        throw new Error(
          `discordjs-test-kit: /${command} option "${opt.name}" must be at least ${tooSmall}`,
        );
      if (tooBig !== undefined && value > tooBig)
        throw new Error(
          `discordjs-test-kit: /${command} option "${opt.name}" must be at most ${tooBig}`,
        );
    }
    const minLength = bound("min_length"),
      maxLength = bound("max_length");
    if (typeof value === "string") {
      if (
        minLength !== undefined &&
        value.length < minLength &&
        opt.name !== focused
      )
        throw new Error(
          `discordjs-test-kit: /${command} option "${opt.name}" must be at least ${minLength} characters`,
        );
      if (maxLength !== undefined && value.length > maxLength)
        throw new Error(
          `discordjs-test-kit: /${command} option "${opt.name}" must be at most ${maxLength} characters`,
        );
    }
    return [
      {
        name: opt.name,
        type: opt.type,
        value,
        ...(opt.name === focused ? { focused: true } : {}),
      },
    ];
  });
}

/**
 * interactions/receiving-and-responding#interaction-object-application-command-data-structure:
 * guild_id is the "ID of the guild the command is registered to", so a global command has none.
 * From the docs, not checked against Discord.
 */
function registeredTo(command: APIApplicationCommand) {
  return command.guild_id ? { guild_id: command.guild_id } : {};
}

/** docs.discord.food/interactions/receiving-and-responding#resolved-data-object */
function resolvedFor(
  state: DiscordState,
  schema: APIApplicationCommandOption[],
  input: Record<string, unknown>,
  guild: GuildRecord | undefined,
  invokerId: string,
  attachments: APIAttachment[] = [],
) {
  const idsOf = (type: ApplicationCommandOptionType) =>
    schema
      .filter((o) => o.type === type && typeof input[o.name] === "string")
      .map((o) => input[o.name] as string);
  // The option's channel_types limit what the user can pick.
  for (const o of schema) {
    if (o.type !== ApplicationCommandOptionType.Channel) continue;
    if (typeof input[o.name] !== "string") continue;
    const channel = state.requireChannel(input[o.name] as string);
    const allowed = "channel_types" in o ? o.channel_types : undefined;
    if (allowed?.length && !allowed.includes(channel.type as never))
      throw new Error(
        `discordjs-test-kit: option "${o.name}" only offers channel types ${allowed.join(", ")}`,
      );
  }
  // A MENTIONABLE option's value is a user's or a role's id; the resolved map it lands in says which.
  const mentioned = idsOf(ApplicationCommandOptionType.Mentionable);
  const isRole = (id: string) => guild?.roles.has(id) ?? false;
  const resolved = resolvedData(state, guild, invokerId, {
    users: [
      ...idsOf(ApplicationCommandOptionType.User),
      ...mentioned.filter((id) => !isRole(id)),
    ],
    roles: [
      ...idsOf(ApplicationCommandOptionType.Role),
      ...mentioned.filter(isRole),
    ],
    channels: idsOf(ApplicationCommandOptionType.Channel),
  });
  if (!attachments.length) return resolved;
  return {
    ...resolved,
    attachments: Object.fromEntries(attachments.map((a) => [a.id, a])),
  };
}

/**
 * The `resolved` object of an interaction for these ids (interactions/receiving-and-responding#
 * interaction-object-resolved-data-structure), or undefined when there are none.
 */
function resolvedData(
  state: DiscordState,
  guild: GuildRecord | undefined,
  invokerId: string,
  ids: { users: string[]; roles: string[]; channels: string[] },
) {
  const users = ids.users.map((id) => state.requireUser(id));
  // Resolved members carry no user, deaf or mute; the user is in `users`.
  const members = users.flatMap((u) => {
    const m = guild?.members.get(u.id);
    if (!m) return [];
    const { user: _, deaf: _d, mute: _m, ...partial } = m;
    return [[u.id, partial] as const];
  });
  const roles = ids.roles.map((id) => {
    const role = guild?.roles.get(id);
    if (!role) throw new Error(`discordjs-test-kit: unknown role ${id}`);
    return [id, role] as const;
  });
  // Discord's docs: a resolved channel is partial (id, name, type, permissions, parent_id, …);
  // `permissions` are the invoker's in that channel.
  const channels = ids.channels.map((id) => {
    const channel = state.requireChannel(id);
    const c = channel as APIChannel & Record<string, unknown>;
    return [
      channel.id,
      {
        id: c.id,
        name: c.name,
        type: c.type,
        parent_id: c.parent_id ?? null,
        guild_id: c.guild_id,
        flags: c.flags ?? 0,
        ...("position" in c ? { position: c.position } : {}),
        ...("thread_metadata" in c
          ? { thread_metadata: c.thread_metadata }
          : {}),
        permissions: String(
          guild ? computePermissions(state, guild, invokerId, channel) : 0n,
        ),
      },
    ] as const;
  });
  if (!users.length && !roles.length && !channels.length) return undefined;
  return {
    ...(users.length
      ? { users: Object.fromEntries(users.map((u) => [u.id, u])) }
      : {}),
    ...(members.length ? { members: Object.fromEntries(members) } : {}),
    ...(roles.length ? { roles: Object.fromEntries(roles) } : {}),
    ...(channels.length ? { channels: Object.fromEntries(channels) } : {}),
  };
}

/** The text a user reads in a message: its content, each embed's text, and what it forwards. */
export function readable(
  message: Pick<
    APIMessage,
    "content" | "embeds" | "components" | "message_snapshots"
  >,
): string {
  return [
    message.content,
    ...(message.embeds ?? []).flatMap((embed) => [
      embed.title,
      embed.description,
      ...(embed.fields ?? []).flatMap((field) => [field.name, field.value]),
      embed.footer?.text,
    ]),
    // Components V2 Text Displays carry a message's text in place of content.
    ...componentsIn(message).flatMap((c) =>
      c.type === ComponentType.TextDisplay
        ? [c.content]
        : (c.type as number) === COLLAPSIBLE
          ? (c as APICollapsibleComponent).items.flatMap((item) => [
              item.label,
              item.description,
            ])
          : [],
    ),
    ...(message.message_snapshots ?? []).map((s) => readable(s.message)),
  ]
    .filter(Boolean)
    .join("\n");
}

export const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

/**
 * Names a message by the start of what a user reads in it, for error messages. `clean` takes out what
 * mustn't be printed, before the text is cut.
 */
export function shown(
  message: APIMessage,
  clean = (text: string) => text,
): string {
  const text = readable(message).split("\n").find(Boolean);
  return text ? JSON.stringify(cut(clean(text), 40)) : "a message with no text";
}

/** Every component on `message`, nested ones included, top to bottom. */
export function componentsIn(
  message: Pick<APIMessage, "components">,
): APIMessageComponent[] {
  const found: APIMessageComponent[] = [];
  const walk = (component: APIMessageComponent) => {
    found.push(component);
    for (const { child } of childrenOf(component)) walk(child);
  };
  for (const component of message.components ?? []) walk(component);
  return found;
}

/** Where a button is on a message: its row, and its place in that row, both counted from 1. */
export interface Position {
  row: number;
  column: number;
  /** When an overflow menu (the "…" button) is there: the label of the item to click in it. */
  item?: string | RegExp;
}

/** What a member can press: a button, or an item of an overflow menu, which looks like one once opened. */
type Pressable = APIButtonComponent;

const isPressable = (c: { type: number }): c is Pressable =>
  c.type === ComponentType.Button || c.type === MENU_ACTION_ITEM;
const isMenu = (c: { type: number } | undefined) => c?.type === OVERFLOW_MENU;
const itemsOf = (menu: APIMessageComponent) =>
  childrenOf(menu).map(({ child }) => child as Pressable);

function buttonLabelled(
  user: APIUser,
  message: APIMessage,
  label: string | RegExp,
) {
  const buttons = componentsIn(message).filter(isPressable);
  const found = buttons.filter((b) => matches(buttonLabel(b), label));
  if (found.length !== 1)
    throw new Error(
      found.length
        ? `discordjs-test-kit: ${quote(label)} matches ${found.length} buttons on ${shown(message)}: ${found.map(visibleLabel).join(", ")}. To press one of them, say where it is, such as ${positionOf(message, found.at(-1)!)}`
        : `discordjs-test-kit: ${user.username} can't click ${quote(label)}: ${shown(message)} has ${buttons.length ? `buttons ${buttons.map(visibleLabel).join(", ")}` : "no buttons"}`,
    );
  return found[0]!;
}

/**
 * The rows of buttons and menus a member sees, top to bottom. A select fills a row of its own. So does
 * the button or overflow menu beside a Components V2 section, whose text takes the rest of the line.
 */
function rowsOn(message: APIMessage): APIMessageComponent[][] {
  return componentsIn(message).flatMap((c): APIMessageComponent[][] => {
    if (c.type === ComponentType.ActionRow) return [c.components];
    if (
      c.type === ComponentType.Section &&
      (c.accessory.type === ComponentType.Button || isMenu(c.accessory))
    )
      return [[c.accessory]];
    return [];
  });
}

/** The menus on `message`, or the one in its `row`. */
function menusOn(user: APIUser, message: APIMessage, row?: number) {
  if (row === undefined) return componentsIn(message);
  const there = rowsOn(message)[row - 1] ?? [];
  if (there.some((c) => "custom_id" in c && !isPressable(c))) return there;
  throw new Error(
    `discordjs-test-kit: ${user.username} can't pick in row ${row}: ${shown(message)} has no select menu there. ${listRows(message)}`,
  );
}

/** How to choose between menus that offer the same, when they are in different rows. */
function sayWhichMenu(message: APIMessage, menus: APIMessageComponent[]) {
  const rows = rowsOn(message);
  const at = new Set(menus.map((m) => rows.findIndex((r) => r.includes(m))));
  return at.size > 1
    ? `. Say which one: { row: ${[...at].map((i) => i + 1).join(" or ")}, pick: … }`
    : "";
}

function positionOf(message: APIMessage, button: APIMessageComponent) {
  const rows = rowsOn(message);
  const holds = (c: APIMessageComponent) =>
    c === button || (isMenu(c) && itemsOf(c).includes(button as Pressable));
  const row = rows.findIndex((r) => r.some(holds));
  const column = rows[row]!.findIndex(holds);
  const item = isMenu(rows[row]![column])
    ? `, item: ${JSON.stringify(buttonLabel(button as Pressable))}`
    : "";
  return `{ row: ${row + 1}, column: ${column + 1}${item} }`;
}

function buttonAt(
  user: APIUser,
  message: APIMessage,
  { row, column, item }: Position,
): Pressable {
  const rows = rowsOn(message);
  const button = rows[row - 1]?.[column - 1];
  if (button && isMenu(button)) {
    const items = itemsOf(button);
    const offers = `The overflow menu there offers ${items.map(visibleLabel).join(", ")}`;
    const at = `row ${row}, column ${column} of ${shown(message)}`;
    if (item === undefined)
      throw new Error(
        `discordjs-test-kit: ${user.username} can't click ${at}: opening an overflow menu sends the bot nothing. Say which item to click, such as { row: ${row}, column: ${column}, item: ${JSON.stringify(buttonLabel(items[0]!))} }. ${offers}`,
      );
    const found = items.filter((i) => matches(buttonLabel(i), item));
    if (found.length === 1) return found[0]!;
    throw new Error(
      `discordjs-test-kit: ${user.username} can't click ${quote(item)} at ${at}: it matches ${found.length} items. ${offers}`,
    );
  }
  if (item !== undefined && button)
    throw new Error(
      `discordjs-test-kit: ${user.username} can't click ${quote(item)} at row ${row}, column ${column} of ${shown(message)}: there's no overflow menu there`,
    );
  if (button?.type === ComponentType.Button) return button;
  throw new Error(
    `discordjs-test-kit: ${user.username} can't click row ${row}, column ${column}: ${shown(message)} has no button there. ${listRows(message)}`,
  );
}

function listRows(message: APIMessage): string {
  const rows = rowsOn(message);
  if (!rows.length) return "It has no rows of buttons";
  const listed = rows.map(
    (shownRow, i) =>
      `\n  row ${i + 1}: ${shownRow.map((c) => (isPressable(c) ? visibleLabel(c) : isMenu(c) ? "(an overflow menu)" : "(a select menu)")).join(", ")}`,
  );
  return `Counted from 1, it has:${listed.join("")}`;
}

/** Bots label a board's blank tiles with a zero-width space, which would print as nothing. */
function visibleLabel(button: APIButtonComponent): string {
  const label = buttonLabel(button);
  return /^[\s\p{Cf}]*$/u.test(label) ? "(blank)" : label;
}

export function buttonLabel(button: APIButtonComponent): string {
  if (button.style === ButtonStyle.Premium) return "(no label)";
  return button.label ?? button.emoji?.name ?? "(no label)";
}

/** `text` equals `want` (or contains it, with `partial`), or matches it when it's a RegExp. */
export function matches(
  text: string | undefined,
  want: string | RegExp,
  { partial = false } = {},
) {
  if (text === undefined) return false;
  if (typeof want === "string")
    return partial ? text.includes(want) : text === want;
  want.lastIndex = 0; // a /g RegExp would otherwise resume from its last match
  return want.test(text);
}

export function quote(label: string | RegExp) {
  return typeof label === "string" ? JSON.stringify(label) : String(label);
}

/**
 * A modal's fields as the user sees them: each Label's input (components/reference#label), or a
 * text input in a deprecated action row, labelled by its own `label`.
 */
/** What a member enters in a form field, by the field's component type. */
export type FormValue =
  | string
  | string[]
  | boolean
  | { id: string }
  | { id: string }[]
  | FileUpload
  | FileUpload[];

/**
 * One field's submitted part, checked the way the Discord app checks it before it lets the member
 * submit (docs.discord.food/resources/components): `required` (true by default, false for a file
 * upload), min_length/max_length for text, min_values/max_values for picks. `given` undefined
 * leaves the field as the bot pre-filled it.
 */
function submittedField(
  input: APIComponentInLabel,
  given: FormValue | undefined,
  at: string,
  world: {
    pick: (ids: string[], type: ComponentType) => void;
    upload: (files: FileUpload[]) => string[];
  },
): Record<string, unknown> {
  const list = <T>(v: T | T[] | undefined): T[] =>
    v === undefined ? [] : Array.isArray(v) ? v : [v];
  const wrong = (what: string) =>
    new Error(`discordjs-test-kit: ${at} takes ${what}`);
  const required =
    ("required" in input ? input.required : undefined) ??
    input.type !== ComponentType.FileUpload;
  const count = (n: number, min = required ? 1 : 0, max = 1) => {
    if (required && n === 0)
      throw new Error(
        `discordjs-test-kit: ${at} is required, so the Discord app won't submit the form without it`,
      );
    if (n > 0 && (n < min || n > max))
      throw new Error(
        `discordjs-test-kit: ${at} takes ${min === max ? min : `${min} to ${max}`} picks, not ${n}`,
      );
  };
  const byLabel = (
    options: { label: string; value: string }[],
    labels: string[],
  ) =>
    labels.map((label) => {
      const option = options.find((o) => o.label === label);
      if (!option)
        throw new Error(
          `discordjs-test-kit: ${at} has no option "${label}". It offers: ${options.map((o) => `"${o.label}"`).join(", ")}`,
        );
      return option.value;
    });
  switch (input.type) {
    case ComponentType.TextInput: {
      if (given !== undefined && typeof given !== "string") throw wrong("text");
      const value = (given as string | undefined) ?? input.value ?? "";
      if (required && value === "") count(0);
      if (value !== "" && value.length < (input.min_length ?? 0))
        throw new Error(
          `discordjs-test-kit: ${at} needs at least ${input.min_length} characters`,
        );
      if (value.length > (input.max_length ?? 4000))
        throw new Error(
          `discordjs-test-kit: ${at} takes at most ${input.max_length ?? 4000} characters`,
        );
      return { value };
    }
    case ComponentType.StringSelect:
    case ComponentType.CheckboxGroup: {
      if (list(given).some((v) => typeof v !== "string"))
        throw wrong("option labels");
      const values =
        given === undefined
          ? input.options.filter((o) => o.default).map((o) => o.value)
          : byLabel(input.options, list(given as string | string[]));
      count(
        values.length,
        input.min_values ?? (required ? 1 : 0),
        input.max_values ??
          (input.type === ComponentType.StringSelect
            ? 1
            : input.options.length),
      );
      return { values };
    }
    case ComponentType.RadioGroup: {
      if (given !== undefined && typeof given !== "string")
        throw wrong("one option label");
      const value =
        given === undefined
          ? (input.options.find((o) => o.default)?.value ?? null)
          : byLabel(input.options, [given])[0]!;
      count(value === null ? 0 : 1);
      return { value };
    }
    case ComponentType.Checkbox:
      if (given !== undefined && typeof given !== "boolean")
        throw wrong("true or false");
      return { value: given ?? input.default ?? false };
    case ComponentType.UserSelect:
    case ComponentType.RoleSelect:
    case ComponentType.MentionableSelect:
    case ComponentType.ChannelSelect: {
      const picks = list(
        given as { id: string } | { id: string }[] | undefined,
      );
      if (picks.some((p) => typeof p !== "object" || !("id" in p)))
        throw wrong("members, roles or channels");
      const values =
        given === undefined
          ? ((input.default_values ?? []) as { id: string }[]).map((d) => d.id)
          : picks.map((p) => p.id);
      count(
        values.length,
        input.min_values ?? (required ? 1 : 0),
        input.max_values ?? 1,
      );
      world.pick(values, input.type);
      return { values };
    }
    case ComponentType.FileUpload: {
      const files = list(given as FileUpload | FileUpload[] | undefined);
      if (files.some((f) => typeof f !== "object" || !("data" in f)))
        throw wrong("files");
      count(files.length, input.min_values ?? 0, input.max_values ?? 10);
      return { values: world.upload(files) };
    }
    // components/reference#color-picker: `value` is the color as a number, or null when none is chosen.
    // What a member types there, #5865F2, is discord.js's way to write a color too.
    case COLOR_PICKER as ComponentType.ColorPicker: {
      if (
        given !== undefined &&
        !(typeof given === "string" && /^#[\da-f]{6}$/i.test(given))
      )
        throw wrong('a color, such as "#5865F2"');
      const value =
        given === undefined
          ? (input.default ?? null)
          : Number.parseInt((given as string).slice(1), 16);
      count(value === null ? 0 : 1);
      return { value };
    }
    // The types list every component a label holds; a bot can still send a newer one.
    default:
      throw new Error(
        `discordjs-test-kit: ${at} is a component of type ${(input as { type: number }).type}, which forms don't model yet`,
      );
  }
}

function modalFields(
  modal: APIModalInteractionResponseCallbackData,
): { label: string; input: APIComponentInLabel }[] {
  return modal.components.flatMap((top) => {
    if (top.type === ComponentType.Label)
      return [{ label: top.label, input: top.component }];
    if (top.type === ComponentType.ActionRow)
      return top.components.map((input) => ({
        label: input.label ?? "",
        input,
      }));
    return [];
  });
}

function describeModal(modal: APIModalInteractionResponseCallbackData): string {
  const labels = modalFields(modal).map((f) => `"${f.label}"`);
  return `"${modal.title}" (fields ${labels.join(", ") || "none"})`;
}
