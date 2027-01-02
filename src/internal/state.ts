import { EventEmitter } from "node:events";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ChannelType,
  GuildOnboardingMode,
  type APIGuildOnboarding,
  type APIGuildWelcomeScreen,
  type APIApplicationRoleConnectionMetadata,
  type APIApplicationCommand,
  type APIApplicationCommandOption,
  type APIAutoModerationRule,
  type APIApplicationCommandPermission,
  type APIAuditLogEntry,
  type APIBan,
  type ChannelFlags,
  type GuildMemberFlags,
  MessageFlags,
  PermissionFlagsBits as Permission,
  type UserFlags,
  type RoleFlags,
  type APIChannel,
  type APIEmoji,
  type GatewayPresenceUpdate,
  type APIGuildMember,
  type APIGuildScheduledEvent,
  type APIMessage,
  type APIOverwrite,
  type APIPartialEmoji,
  type APIRole,
  type APIStageInstance,
  type APISoundboardSound,
  type APISticker,
  type APIStickerItem,
  type APIThreadChannel,
  type APIUser,
  type APIVoiceState,
  MessageType,
  type RESTPostAPIApplicationCommandsJSONBody,
} from "discord-api-types/v10";
import {
  componentsWithFiles,
  shownParts,
  type MessageFile,
  type MessageParts,
} from "./attachments.js";
import { channelName } from "./channel-names.js";
import { childrenOf } from "./component-tree.js";
import { emojiKey } from "./emojis.js";
import type { BoostLevel } from "./limits.js";
import type {
  EntitlementRecord,
  SkuRecord,
  SubscriptionRecord,
} from "./monetization.js";
import type { Pings } from "./pings.js";
import type { Screening } from "./screening.js";
import { snowflake } from "./snowflake.js";

/** A change to a message. `files` replaces its `attachments`, which follow from it. */
export type MessagePatch = Omit<Partial<APIMessage>, "attachments"> & {
  files?: MessageFile[];
};

/** A new message, as `createMessage` takes it. */
export interface MessageInput {
  channelId: string;
  /** Who wrote it, unless `author` says. */
  authorId: string;
  /** A webhook's message has an author who is no user. */
  author?: APIUser;
  /** On what an app's webhook sends. */
  applicationId?: string;
  /** Use this id, e.g. a forum post's starter message shares the thread's id. */
  id?: string;
  /** When `replyTo` and `interaction` don't say it. */
  type?: MessageType;
  content?: string;
  tts?: boolean;
  pings?: Pings;
  /** Every file on the message, those its embeds show included. */
  files?: MessageFile[];
  /** As the author sent them: an `attachment://` url is resolved here. */
  embeds?: APIMessage["embeds"];
  components?: APIMessage["components"];
  stickers?: APIStickerItem[];
  flags?: number;
  poll?: APIMessage["poll"];
  /** The message this one replies to. */
  replyTo?: string;
  /** What a message Discord writes by itself is about. */
  about?: APIMessage["message_reference"];
  /** What this message forwards: a copy of it, and where it came from. */
  forward?: Pick<APIMessage, "message_reference" | "message_snapshots">;
  /** docs.discord.food/resources/message#message-interaction-metadata-structure */
  interaction?: {
    id: string;
    type: number;
    userId: string;
    guildId?: string;
    /** The command, with its subcommand: what the reply to it is named after. */
    commandName?: string;
    /** Context-menu commands only: the message or the user it was used on. */
    target?: { message: string } | { user: string };
    /** Component interactions only. */
    interactedMessageId?: string;
    /** Followups only. */
    originalResponseMessageId?: string;
  };
  webhookId?: string;
}

/** A guild template (resources/guild-template): a snapshot of its guild, kept until synced. */
export interface TemplateRecord {
  code: string;
  guildId: string;
  creatorId: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  /** The guild as it was when the template was made or last synced. */
  snapshot: Record<string, unknown>;
}

/** An invite: Discord's invite object plus its metadata (resources/invite). */
export interface InviteRecord {
  code: string;
  guildId: string;
  channelId: string;
  inviterId: string;
  uses: number;
  max_uses: number;
  max_age: number;
  temporary: boolean;
  created_at: string;
  /** Who alone can use it, when it was given a list. */
  targets?: { userIds: string[]; at: number } | undefined;
  /** The roles whoever uses it gets. */
  roleIds?: string[] | undefined;
}

/** A channel webhook (resources/webhook, type 1 Incoming). */
export interface WebhookRecord {
  id: string;
  guildId: string;
  channelId: string;
  creatorId: string;
  name: string;
  /** The hash of its picture. */
  avatar?: string | null | undefined;
  /** Incoming webhooks only; a channel follower webhook has none. */
  token?: string;
  /** The announcement channel a channel follower webhook copies posts from. */
  sourceChannelId?: string;
}

/** How someone joins a guild: their nickname in it, and whether they still have its rules to accept. */
export interface Joining {
  nick?: string | undefined;
  pending?: boolean | undefined;
  roles?: string[] | undefined;
}

/** What a bot with Manage Server changes about a guild, besides its name (resources/guild). */
export interface GuildSettings {
  icon?: string | null;
  verification_level?: number;
  default_message_notifications?: number;
  explicit_content_filter?: number;
  afk_channel_id?: string | null;
  afk_timeout?: number;
  system_channel_id?: string | null;
  system_channel_flags?: number;
  rules_channel_id?: string | null;
  public_updates_channel_id?: string | null;
  safety_alerts_channel_id?: string | null;
  preferred_locale?: string;
  description?: string | null;
  premium_progress_bar_enabled?: boolean;
  banner?: string | null;
  splash?: string | null;
}

/** What Modify Guild changes: a setting, the name, or a feature turned on or off. */
export type GuildChanges = { name?: string } & GuildSettings &
  Partial<Pick<GuildRecord, "community" | "invitesPaused">>;

/** resources/guild#incidents-data-object. */
export interface Incidents {
  invites_disabled_until: string | null;
  dms_disabled_until: string | null;
  lockdown_duration_hours: null;
}

export type WelcomeScreen = APIGuildWelcomeScreen & { enabled: boolean };
export type Onboarding = Omit<APIGuildOnboarding, "guild_id">;

export interface GuildRecord {
  id: string;
  name: string;
  ownerId: string;
  /** A Community server, the only kind with stage channels. */
  community: boolean;
  /** Has the INVITES_DISABLED feature, until a bot takes it off. */
  invitesPaused: boolean;
  /** The invite each member came in with, by user id. */
  joinedWith: Map<string, { code: string; inviterId: string }>;
  /** Has the ENHANCED_ROLE_COLORS feature, which a role with several colors takes. */
  gradientRoles: boolean;
  /** Its premium_tier: resources/guild#guild-object-premium-tier. */
  boostLevel: BoostLevel;
  roles: Map<string, APIRole>;
  members: Map<string, APIGuildMember>;
  bans: Map<string, APIBan>;
  channelIds: string[];
  /** Custom emojis by id, each with the user who uploaded it. */
  emojis: Map<string, APIEmoji & { id: string; user: APIUser }>;
  /** Guild stickers by id, each with the user who uploaded it. */
  stickers: Map<string, APISticker & { user: APIUser }>;
  /** Soundboard sounds by id, each with the user who uploaded it. */
  soundboardSounds: Map<string, APISoundboardSound & { user: APIUser }>;
  settings: Required<GuildSettings>;
  /** The widget settings; disabled with no invite channel until changed (inferred, not checked). */
  widget: { enabled: boolean; channel_id: string | null };
  /** Until when invites and DMs are paused; null until a bot first says. */
  incidents: Incidents | null;
  /** What a new member is shown first, on a Community server that has it. */
  welcomeScreen: WelcomeScreen | undefined;
  /** The rules new members accept first, once a bot has set some. */
  screening: Screening | undefined;
  onboarding: Onboarding;
  /** The integration each bot came with, by the bot's id. */
  integrationIds: Map<string, string>;
  /** When members were last seen, by user id; a member not listed was seen just now. */
  lastSeen: Map<string, number>;
  /** What the bot says about itself in this guild; only editing itself shows it. */
  botBio: string;
}

/**
 * What a new guild's @everyone holds. A new Discord server gives everyone all of these (the test
 * guild's @everyone), and more, which a bot is granted here.
 */
export const EVERYONE_PERMISSIONS =
  Permission.ViewChannel |
  Permission.SendMessages |
  Permission.ReadMessageHistory |
  Permission.UseApplicationCommands |
  Permission.EmbedLinks |
  Permission.SendMessagesInThreads |
  Permission.Connect |
  Permission.Speak;

/**
 * The fake Discord's in-memory truth. REST writes mutate it; the gateway
 * announces the mutations. Tests read it to assert what the bot did.
 */
export class DiscordState extends EventEmitter<{
  messageCreate: [APIMessage];
  messageUpdate: [APIMessage];
  threadCreate: [APIChannel];
}> {
  readonly users = new Map<string, APIUser>();
  readonly guilds = new Map<string, GuildRecord>();
  /** Guilds in an outage: the bot hears nothing from them (gateway-events#guild-delete). */
  readonly outages = new Set<string>();
  /** Live stages, by stage channel id (resources/stage-instance). */
  readonly stageInstances = new Map<string, APIStageInstance>();
  readonly channels = new Map<string, APIChannel>();
  readonly messages = new Map<string, APIMessage[]>();
  /** Users who turned off DMs from server members, so the bot can't message them. */
  readonly closedDms = new Set<string>();
  /** Thread id to its members' join timestamps, by user id. */
  private readonly threadMemberIds = new Map<string, Map<string, string>>();
  /** What each attachment url serves, keyed by attachment id. */
  readonly files = new Map<string, MessageFile>();
  /** By message id: files an embed shows and embeds the message hides aren't on the message itself. */
  readonly parts = new Map<string, MessageParts>();
  /** The last message the bot sent with each nonce, for `enforce_nonce`. */
  readonly nonces = new Map<
    string,
    { channelId: string; messageId: string; nonce: string | number; at: number }
  >();
  /** Base for attachment urls; the mock gives it once its server listens. */
  cdnUrl = (): string => "";
  /** Keyed by guild id or "global", then by `${type}:${name}`: names are unique per type and scope. */
  readonly commands = new Map<string, Map<string, APIApplicationCommand>>();
  /** Who is in a voice channel, by guild id, then user id. */
  readonly voiceStates = new Map<string, Map<string, APIVoiceState>>();
  /** What a voice channel last had for a status and a session, by channel id. */
  readonly voiceSessions = new Map<
    string,
    { status?: string | null; voice_start_time?: number | null }
  >();
  /** Command permission overrides by guild id, then command id (or the application id for all). */
  readonly commandPermissions = new Map<
    string,
    Map<string, APIApplicationCommandPermission[]>
  >();
  /** Audit log entries by guild id, oldest first. */
  readonly auditLog = new Map<string, APIAuditLogEntry[]>();
  /** Channel webhooks by id. */
  readonly webhooks = new Map<string, WebhookRecord>();
  /** Invites by code. */
  readonly invites = new Map<string, InviteRecord>();
  /** Poll votes by message id, then user id: the answer ids they picked. */
  readonly pollVotes = new Map<string, Map<string, number[]>>();
  /** AutoMod rules by id. */
  readonly autoModRules = new Map<string, APIAutoModerationRule>();
  /** Guild scheduled events by id. */
  readonly scheduledEvents = new Map<string, APIGuildScheduledEvent>();
  /** Guild templates by code. */
  readonly templates = new Map<string, TemplateRecord>();
  /** Each user's presence once they set one; nobody in it is offline. */
  readonly presences = new Map<
    string,
    Omit<GatewayPresenceUpdate, "guild_id">
  >();
  /** Emojis the app uploaded for its own use, by id. */
  readonly applicationEmojis = new Map<string, APIEmoji>();
  /** Who marked each scheduled event Interested, by event id. */
  readonly eventSubscribers = new Map<string, Set<string>>();

  deleteScheduledEvent(id: string) {
    this.scheduledEvents.delete(id);
    this.eventSubscribers.delete(id);
  }

  readonly applicationId: string;
  /** The app's description, which a bot can rewrite with PATCH /applications/@me. */
  applicationDescription = "";
  /** The application icon's hash. */
  applicationIcon: string | null = null;
  /** The app's `tags`, `install_params` and `custom_install_url`. One that isn't set isn't sent. */
  applicationInstall: Record<string, unknown> = {};
  /** The banner's hash of the bot's account. */
  botBanner: string | null = null;
  /** The app's linked-role metadata records, set with PUT role-connections/metadata. */
  applicationRoleConnectionMetadata: APIApplicationRoleConnectionMetadata[] =
    [];
  /** What the app sells, by SKU id. */
  readonly skus = new Map<string, SkuRecord>();
  readonly entitlements = new Map<string, EntitlementRecord>();
  readonly deletedEntitlements = new Map<string, EntitlementRecord>();
  readonly subscriptions = new Map<string, SubscriptionRecord>();
  readonly bot: APIUser;

  constructor() {
    super();
    this.applicationId = snowflake();
    this.bot = this.createUser({
      username: "bot",
      bot: true,
      id: this.applicationId,
    });
  }

  createUser(input: { username: string; bot?: boolean; id?: string }): APIUser {
    const user: APIUser = {
      id: input.id ?? snowflake(),
      username: input.username,
      discriminator: "0",
      global_name: null,
      avatar: null,
      public_flags: 0 as UserFlags,
      ...(input.bot ? { bot: true } : {}),
    };
    this.users.set(user.id, user);
    return user;
  }

  createGuild(input: {
    id?: string;
    name: string;
    ownerId?: string;
    community?: boolean;
    gradientRoles?: boolean;
    boostLevel?: BoostLevel;
  }): GuildRecord {
    const id = input.id ?? snowflake();
    // Every role is copied from @everyone. Discord sends `description` on roles (the contract run
    // saw it); discord-api-types doesn't list it yet.
    const everyone: APIRole & { description: string | null } = {
      id,
      name: "@everyone",
      description: null,
      color: 0,
      colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
      hoist: false,
      icon: null,
      unicode_emoji: null,
      position: 0,
      permissions: String(EVERYONE_PERMISSIONS),
      managed: false,
      mentionable: false,
      flags: 0 as RoleFlags,
    };
    const guild: GuildRecord = {
      id,
      name: input.name,
      community: input.community ?? false,
      invitesPaused: false,
      joinedWith: new Map(),
      gradientRoles: input.gradientRoles ?? false,
      boostLevel: input.boostLevel ?? 0,
      // Never the bot by default: owners bypass every permission check, which would hide permission bugs.
      ownerId:
        input.ownerId ??
        this.createUser({ username: `${input.name}-owner` }).id,
      roles: new Map([[id, everyone]]),
      members: new Map(),
      bans: new Map(),
      channelIds: [],
      emojis: new Map(),
      stickers: new Map(),
      soundboardSounds: new Map(),
      incidents: null,
      welcomeScreen: undefined,
      screening: undefined,
      onboarding: {
        prompts: [],
        default_channel_ids: [],
        enabled: false,
        mode: GuildOnboardingMode.OnboardingDefault,
      },
      integrationIds: new Map(),
      settings: {
        icon: null,
        verification_level: 0,
        default_message_notifications: 0,
        explicit_content_filter: 0,
        afk_channel_id: null,
        afk_timeout: 300,
        system_channel_id: null,
        system_channel_flags: 0,
        rules_channel_id: null,
        public_updates_channel_id: null,
        safety_alerts_channel_id: null,
        preferred_locale: "en-US",
        description: null,
        premium_progress_bar_enabled: false,
        banner: null,
        splash: null,
      },
      widget: { enabled: false, channel_id: null },
      lastSeen: new Map(),
      botBio: "",
    };
    this.guilds.set(id, guild);
    this.addMember(guild.id, guild.ownerId);
    this.addMember(guild.id, this.bot.id);
    return guild;
  }

  addMember(
    guildId: string,
    userId: string,
    input: Joining = {},
  ): APIGuildMember {
    const guild = this.requireGuild(guildId);
    const user = this.requireUser(userId);
    const member: APIGuildMember = {
      user,
      roles: input.roles ?? [],
      joined_at: new Date().toISOString(),
      nick: input.nick ?? null,
      avatar: null,
      banner: null,
      // "Bot users will always bypass member verification" (docs.discord.food/resources/guild).
      pending:
        !user.bot && (input.pending ?? guild.screening?.enabled ?? false),
      premium_since: null,
      communication_disabled_until: null,
      deaf: false,
      mute: false,
      flags: 0 as GuildMemberFlags,
    };
    guild.members.set(userId, member);
    return member;
  }

  createRole(
    guildId: string,
    input: { name: string; permissions: bigint; botId?: string },
  ): APIRole {
    const guild = this.requireGuild(guildId);
    const role: APIRole = {
      ...guild.roles.get(guild.id)!,
      id: snowflake(),
      name: input.name,
      position:
        1 + Math.max(...[...guild.roles.values()].map((r) => r.position)),
      permissions: String(input.permissions),
      // topics/permissions#role-object: the role a bot joins with is managed, and names the bot in
      // its tags, which discord.js's guild.roles.botRoleFor reads.
      ...(input.botId && { managed: true, tags: { bot_id: input.botId } }),
    };
    guild.roles.set(role.id, role);
    return role;
  }

  assignRole(guildId: string, userId: string, roleId: string) {
    const member = this.requireGuild(guildId).members.get(userId);
    if (!member)
      throw new Error(`discordjs-test-kit: ${userId} isn't a member`);
    if (!member.roles.includes(roleId)) member.roles.push(roleId);
  }

  /** Deletes a channel, with its threads and webhooks. */
  deleteChannel(id: string): APIChannel {
    const channel = this.requireChannel(id);
    for (const thread of [...this.channels.values()])
      if ("thread_metadata" in thread && thread.parent_id === id)
        this.deleteChannel(thread.id);
    for (const [webhookId, webhook] of this.webhooks)
      if (webhook.channelId === id) this.webhooks.delete(webhookId);
    // The test guild answered a deleted channel's invite with 10006, and sent no INVITE_DELETE (2027-01-01).
    for (const [code, invite] of this.invites)
      if (invite.channelId === id) this.invites.delete(code);
    // Inferred, not checked, and so is that no STAGE_INSTANCE_DELETE comes: the test guild has no stages.
    this.stageInstances.delete(id);
    this.channels.delete(id);
    this.voiceSessions.delete(id);
    for (const message of this.messages.get(id) ?? [])
      this.parts.delete(message.id);
    this.messages.delete(id);
    // The test guild's message no longer had `thread` or HAS_THREAD once its thread was deleted (2027-01-01).
    if ("thread_metadata" in channel && channel.parent_id) {
      const started = this.messages
        .get(channel.parent_id)
        ?.find((m) => m.id === id);
      if (started) {
        delete started.thread;
        started.flags = (started.flags ?? 0) & ~MessageFlags.HasThread;
      }
    }
    if ("guild_id" in channel && channel.guild_id) {
      const guild = this.requireGuild(channel.guild_id);
      guild.channelIds = guild.channelIds.filter((c) => c !== id);
      // The test guild's settings no longer named a deleted channel (2026-12-29).
      const { settings } = guild;
      for (const key of [
        "afk_channel_id",
        "system_channel_id",
        "rules_channel_id",
        "public_updates_channel_id",
        "safety_alerts_channel_id",
      ] as const)
        if (settings[key] === id) settings[key] = null;
    }
    return channel;
  }

  /** What a channel made in the category `parentId` starts with: the category's overwrites. */
  private overwritesFrom(parentId?: string): APIOverwrite[] {
    const parent = parentId ? this.requireChannel(parentId) : undefined;
    return parent && "permission_overwrites" in parent
      ? structuredClone(parent.permission_overwrites ?? [])
      : [];
  }

  createCategoryChannel(guildId: string, input: { name: string }): APIChannel {
    const guild = this.requireGuild(guildId);
    const channel = {
      id: snowflake(),
      type: ChannelType.GuildCategory,
      guild_id: guild.id,
      name: input.name,
      position: guild.channelIds.length,
      permission_overwrites: [],
      flags: 0 as ChannelFlags,
    } satisfies APIChannel;
    this.channels.set(channel.id, channel);
    guild.channelIds.push(channel.id);
    return channel;
  }

  createTextChannel(
    guildId: string,
    input: { name: string; parentId?: string; announcement?: boolean },
  ): APIChannel {
    const guild = this.requireGuild(guildId);
    const type = input.announcement
      ? ChannelType.GuildAnnouncement
      : ChannelType.GuildText;
    const channel = {
      id: snowflake(),
      type,
      guild_id: guild.id,
      name: channelName(input.name, type),
      position: guild.channelIds.length,
      permission_overwrites: this.overwritesFrom(input.parentId),
      parent_id: input.parentId ?? null,
      nsfw: false,
      topic: null,
      last_message_id: null,
      rate_limit_per_user: 0,
      flags: 0 as ChannelFlags,
    } satisfies APIChannel;
    this.channels.set(channel.id, channel);
    this.messages.set(channel.id, []);
    guild.channelIds.push(channel.id);
    return channel;
  }

  /** A voice channel (resources/channel#channel-object-example-guild-voice-channel). */
  createVoiceChannel(
    guildId: string,
    input: { name: string; stage?: boolean },
  ): APIChannel {
    const guild = this.requireGuild(guildId);
    if (input.stage) guild.community = true;
    const channel = {
      id: snowflake(),
      type: input.stage ? ChannelType.GuildStageVoice : ChannelType.GuildVoice,
      guild_id: guild.id,
      name: input.name,
      position: guild.channelIds.length,
      permission_overwrites: [],
      parent_id: null,
      nsfw: false,
      last_message_id: null,
      rate_limit_per_user: 0,
      bitrate: 64000,
      user_limit: 0,
      rtc_region: null,
      flags: 0 as ChannelFlags,
    } satisfies APIChannel;
    this.channels.set(channel.id, channel);
    this.messages.set(channel.id, []);
    guild.channelIds.push(channel.id);
    return channel;
  }

  /**
   * A forum (thread-only) channel. Its posts are threads; see `createThread`.
   * docs.discord.food/topics/threads#thread-only-channels
   */
  createForumChannel(
    guildId: string,
    input: { name: string; tags?: string[]; media?: boolean },
  ): APIChannel {
    const guild = this.requireGuild(guildId);
    const type = input.media ? ChannelType.GuildMedia : ChannelType.GuildForum;
    const channel = {
      id: snowflake(),
      type,
      guild_id: guild.id,
      name: channelName(input.name, type),
      position: guild.channelIds.length,
      permission_overwrites: [],
      parent_id: null,
      nsfw: false,
      topic: null,
      last_message_id: null,
      rate_limit_per_user: 0,
      flags: 0 as ChannelFlags,
      // resources/channel#forum-tag-object.
      available_tags: (input.tags ?? []).map((name) => ({
        id: snowflake(),
        name,
        moderated: false,
        emoji_id: null,
        emoji_name: null,
      })),
      default_reaction_emoji: null,
      default_sort_order: null,
      // "default_forum_layout: the default forum layout view used to display posts in GUILD_FORUM channels".
      ...(input.media ? {} : { default_forum_layout: 0 }),
    } as unknown as APIChannel;
    this.channels.set(channel.id, channel);
    guild.channelIds.push(channel.id);
    return channel;
  }

  /**
   * A public thread under `parentId`. In a forum, the starter message shares the thread's id
   * (docs.discord.food/topics/threads#thread-only-channels); `archived` files it under the
   * archived list instead of the active one.
   */
  createThread(input: {
    parentId: string;
    name: string;
    ownerId: string;
    archived?: boolean;
    /** A thread started from a message takes the message's id. */
    id?: string;
    type?: ChannelType;
    autoArchiveDuration?: number;
    /** Slowmode in seconds; Discord's docs, Start Thread from Message: rate_limit_per_user. */
    rateLimitPerUser?: number;
    invitable?: boolean;
    /** Tag ids, for a post in a forum. */
    appliedTags?: string[];
  }): APIChannel {
    const parent = this.requireChannel(input.parentId);
    if (!("guild_id" in parent) || !parent.guild_id)
      throw new Error("discordjs-test-kit: threads live in guild channels");
    const now = new Date().toISOString();
    const thread = {
      id: input.id ?? snowflake(),
      type: input.type ?? ChannelType.PublicThread,
      guild_id: parent.guild_id,
      parent_id: parent.id,
      owner_id: input.ownerId,
      name: input.name,
      last_message_id: null,
      // "this field is copied to the thread at creation time" (resources/channel, default_thread_rate_limit_per_user).
      rate_limit_per_user:
        input.rateLimitPerUser ??
        (parent as { default_thread_rate_limit_per_user?: number })
          .default_thread_rate_limit_per_user ??
        0,
      message_count: 0,
      member_count: 0,
      total_message_sent: 0,
      flags: 0 as ChannelFlags,
      // Left out of a post without tags (contract run 52033176819).
      ...(input.appliedTags?.length ? { applied_tags: input.appliedTags } : {}),
      thread_metadata: {
        archived: !!input.archived,
        // docs.discord.food/resources/channel#start-thread-from-message: default 4320.
        auto_archive_duration: input.autoArchiveDuration ?? 4320,
        archive_timestamp: now,
        locked: false,
        create_timestamp: now,
        ...(input.invitable === undefined
          ? {}
          : { invitable: input.invitable }),
      },
    } as unknown as APIChannel;
    this.channels.set(thread.id, thread);
    this.messages.set(thread.id, []);
    this.threadMemberIds.set(thread.id, new Map());
    // A webhook that starts a post isn't in it: the test guild counted no member (2026-12-27).
    if (this.users.has(input.ownerId))
      this.addThreadMember(thread.id, input.ownerId);
    this.emit("threadCreate", thread);
    return thread;
  }

  /** True when `userId` wasn't in the thread yet. */
  addThreadMember(threadId: string, userId: string): boolean {
    const members = this.threadMemberIds.get(threadId)!;
    if (members.has(userId)) return false;
    members.set(userId, new Date().toISOString());
    this.syncMemberCount(threadId);
    return true;
  }

  /** True when `userId` was in the thread. */
  removeThreadMember(threadId: string, userId: string): boolean {
    const removed = this.threadMemberIds.get(threadId)!.delete(userId);
    this.syncMemberCount(threadId);
    return removed;
  }

  /** resources/channel#thread-member-object: id, user_id, join_timestamp, flags. */
  threadMember(threadId: string, userId: string) {
    const joined = this.threadMemberIds.get(threadId)?.get(userId);
    return joined === undefined
      ? undefined
      : { id: threadId, user_id: userId, join_timestamp: joined, flags: 0 };
  }

  threadMembers(threadId: string) {
    return [...(this.threadMemberIds.get(threadId)?.keys() ?? [])].map(
      (userId) => this.threadMember(threadId, userId)!,
    );
  }

  // resources/channel#channel-object: member_count "stops counting at 50".
  private syncMemberCount(threadId: string) {
    const thread = this.requireChannel(threadId) as { member_count?: number };
    thread.member_count = Math.min(
      50,
      this.threadMemberIds.get(threadId)!.size,
    );
  }

  /** Whether `userId` is in a server the bot is in. */
  sharesGuild(userId: string): boolean {
    return [...this.guilds.values()].some(
      (g) => this.botIn(g.id) && g.members.has(userId),
    );
  }

  /** The DM channel between the bot and `userId`, created on first use. */
  dmChannel(userId: string): APIChannel {
    const existing = [...this.channels.values()].find(
      (c) =>
        c.type === ChannelType.DM && c.recipients?.some((u) => u.id === userId),
    );
    if (existing) return existing;
    const channel = {
      id: snowflake(),
      type: ChannelType.DM,
      last_message_id: null,
      recipients: [this.requireUser(userId)],
      flags: 0 as ChannelFlags,
    } as unknown as APIChannel;
    this.channels.set(channel.id, channel);
    this.messages.set(channel.id, []);
    return channel;
  }

  /** The channel a thread's permissions come from: its parent. Any other channel is its own. */
  permissionChannel(channel: APIChannel): APIChannel {
    return "thread_metadata" in channel && channel.parent_id
      ? this.requireChannel(channel.parent_id)
      : channel;
  }

  addReaction(
    channelId: string,
    messageId: string,
    emoji: APIPartialEmoji,
    userId: string,
  ) {
    const message = this.requireMessage(channelId, messageId);
    const reactions = (message.reactions ??= []);
    const key = `${messageId}:${emojiKey(emoji)}`;
    let reaction = reactions.find((r) => emojiKey(r.emoji) === emojiKey(emoji));
    if (!reaction) {
      reaction = {
        count: 0,
        count_details: { burst: 0, normal: 0 },
        me: false,
        me_burst: false,
        burst_colors: [],
        emoji,
      };
      reactions.push(reaction);
    }
    const by = this.reactors.get(key) ?? new Set<string>();
    if (by.has(userId)) return false;
    by.add(userId);
    this.reactors.set(key, by);
    reaction.count++;
    reaction.count_details.normal++;
    if (userId === this.bot.id) reaction.me = true;
    return true;
  }

  removeReaction(
    channelId: string,
    messageId: string,
    emoji: APIPartialEmoji,
    userId: string,
  ) {
    const message = this.requireMessage(channelId, messageId);
    const by = this.reactors.get(`${messageId}:${emojiKey(emoji)}`);
    if (!by?.delete(userId)) return false;
    const reaction = message.reactions!.find(
      (r) => emojiKey(r.emoji) === emojiKey(emoji),
    )!;
    reaction.count--;
    reaction.count_details.normal--;
    if (userId === this.bot.id) reaction.me = false;
    if (!reaction.count)
      message.reactions = message.reactions!.filter((r) => r !== reaction);
    return true;
  }

  /** Removes every reaction on `message`, or only `emoji`'s. False when there was none. */
  clearReactions(message: APIMessage, emoji?: APIPartialEmoji) {
    const before = message.reactions?.length ?? 0;
    message.reactions = (message.reactions ?? []).filter(
      (r) => emoji !== undefined && emojiKey(r.emoji) !== emojiKey(emoji),
    );
    for (const key of this.reactors.keys())
      if (
        (emoji && key === `${message.id}:${emojiKey(emoji)}`) ||
        (!emoji && key.startsWith(`${message.id}:`))
      )
        this.reactors.delete(key);
    return message.reactions.length < before;
  }

  /** Who reacted with what, keyed by message id and `emojiKey`. */
  readonly reactors = new Map<string, Set<string>>();

  /** Serves `file` from the CDN route, and gives its attachment the url. */
  serveFile(channelId: string, file: MessageFile): MessageFile {
    const { attachment } = file;
    this.files.set(attachment.id, file);
    // Real urls point at cdn.discordapp.com and carry signed ex/is/hm params; inferred shape.
    attachment.url = `${this.cdnUrl()}/attachments/${channelId}/${attachment.id}/${encodeURIComponent(attachment.filename)}`;
    attachment.proxy_url = attachment.url;
    return file;
  }

  createMessage(input: MessageInput): APIMessage {
    const channel = this.requireChannel(input.channelId);
    // No guild_id: Discord sends it on gateway dispatches only, not in REST message objects.
    const id = input.id ?? snowflake();
    const parts: MessageParts = {
      files: (input.files ?? []).map((file) =>
        this.serveFile(channel.id, file),
      ),
      embeds: input.embeds ?? [],
    };
    this.parts.set(id, parts);
    const target = input.interaction?.target;
    // "The original response message will also have message_reference and referenced_message pointing
    // to this message": Discord's docs, resources/message, on target_message_id.
    const usedOn =
      target && "message" in target && input.interaction!.commandName
        ? this.messages.get(channel.id)?.find((m) => m.id === target.message)
        : undefined;
    const answered = input.replyTo ?? usedOn?.id;
    const flags =
      (input.flags ?? 0) | (input.forward ? MessageFlags.HasSnapshot : 0);
    const message: APIMessage = {
      id,
      channel_id: channel.id,
      author: input.author ?? this.requireUser(input.authorId),
      content: input.content ?? "",
      timestamp: new Date().toISOString(),
      edited_timestamp: null,
      tts: input.tts ?? false,
      mention_everyone: false,
      mentions: [],
      mention_roles: [],
      ...input.pings,
      ...shownParts(parts, flags),
      components: withIds(
        componentsWithFiles(input.components ?? [], parts.files),
      ),
      ...(input.stickers?.length ? { sticker_items: input.stickers } : {}),
      pinned: false,
      // 23 CONTEXT_MENU_COMMAND for the answer to a message command. 20 CHAT_INPUT_COMMAND for any
      // other interaction response, followups, component replies and user commands included:
      // inferred, not checked (the docs only describe 20 as the slash command reply).
      // A reply to a component points at its message, as a REPLY does (inferred).
      type:
        input.about && input.interaction
          ? 19
          : input.interaction
            ? usedOn
              ? 23
              : 20
            : input.replyTo
              ? 19
              : (input.type ?? 0),
      ...(answered
        ? {
            message_reference: {
              type: 0,
              message_id: answered,
              channel_id: channel.id,
              ...("guild_id" in channel && channel.guild_id
                ? { guild_id: channel.guild_id }
                : {}),
            },
          }
        : {}),
      ...(input.about ? { message_reference: input.about } : {}),
      ...input.forward,
      flags,
      ...(input.poll ? { poll: input.poll } : {}),
      ...(input.webhookId ? { webhook_id: input.webhookId } : {}),
      ...(input.applicationId ? { application_id: input.applicationId } : {}),
      ...(input.interaction
        ? {
            interaction_metadata: {
              id: input.interaction.id,
              type: input.interaction.type,
              user: this.requireUser(input.interaction.userId),
              authorizing_integration_owners: {
                0: input.interaction.guildId ?? "0",
              },
              ...(target && "message" in target
                ? { target_message_id: target.message }
                : {}),
              ...(target && "user" in target
                ? { target_user: this.requireUser(target.user) }
                : {}),
              ...(input.interaction.interactedMessageId
                ? {
                    interacted_message_id:
                      input.interaction.interactedMessageId,
                  }
                : {}),
              ...(input.interaction.originalResponseMessageId
                ? {
                    original_response_message_id:
                      input.interaction.originalResponseMessageId,
                  }
                : {}),
            } as APIMessage["interaction_metadata"],
            // The deprecated `interaction`, "sent when the message is a response to an Interaction
            // without an existing message" (interactions/receiving-and-responding#message-interaction-object),
            // which bots still read to tell who opened a menu. That a form's answer and a follow-up
            // go without it is inferred.
            ...(input.interaction.commandName
              ? {
                  interaction: {
                    id: input.interaction.id,
                    type: input.interaction.type,
                    name: input.interaction.commandName,
                    user: this.requireUser(input.interaction.userId),
                  },
                }
              : {}),
          }
        : {}),
    };
    // docs.discord.food/resources/message: referenced_message accompanies a REPLY. discord.js reads
    // mentions.repliedUser from its author, and caches the message (Message#_patch), so an old copy
    // undoes an edit there. The test guild shows the message as it is now, and null once it's deleted
    // (2027-01-01).
    if (answered)
      Object.defineProperty(message, "referenced_message", {
        enumerable: true,
        get: () => this.referenced(channel.id, answered),
      });
    this.messages.get(channel.id)!.push(message);
    const thread = this.countingThread(message);
    if (thread) {
      thread.message_count = (thread.message_count ?? 0) + 1;
      thread.total_message_sent = (thread.total_message_sent ?? 0) + 1;
    }
    (channel as { last_message_id?: string | null }).last_message_id =
      message.id;
    this.emit("messageCreate", message);
    return message;
  }

  /**
   * The thread whose message_count and total_message_sent count `message`: docs.discord.food/topics/threads
   * counts MESSAGE_CREATEs, though not a forum post's first message, which has the thread's id (contract
   * run 52033176819), nor the one that points at the message a thread started from (contract run
   * 52179681023). That a private reply, which isn't in the channel's history, doesn't count either is
   * inferred, not checked.
   */
  private countingThread(message: APIMessage): APIThreadChannel | undefined {
    const channel = this.requireChannel(message.channel_id);
    return "thread_metadata" in channel &&
      message.id !== channel.id &&
      message.type !== MessageType.ThreadStarterMessage &&
      !((message.flags ?? 0) & MessageFlags.Ephemeral)
      ? (channel as APIThreadChannel)
      : undefined;
  }

  private referenced(channelId: string, messageId: string) {
    const message = this.messages
      .get(channelId)
      ?.find((m) => m.id === messageId);
    if (!message) return null;
    const { referenced_message: _, ...referenced } = message;
    return referenced;
  }

  deleteMessage(channelId: string, messageId: string) {
    const messages = this.messages.get(channelId) ?? [];
    const index = messages.findIndex((m) => m.id === messageId);
    if (index >= 0) {
      const [message] = messages.splice(index, 1);
      // total_message_sent "will not decrement the number when a message is deleted"
      // (resources/channel#channel-object); message_count does (test guild, 2026-12-29).
      const thread = this.countingThread(message!);
      if (thread) thread.message_count = (thread.message_count ?? 1) - 1;
    }
    this.parts.delete(messageId);
  }

  /**
   * Changes the message: `files` and `embeds` as `createMessage` takes them. It counts as an edit,
   * with a new `edited_timestamp`, unless `patch` has one.
   */
  updateMessage(
    channelId: string,
    messageId: string,
    { files, embeds, components, ...rest }: MessagePatch,
  ): APIMessage {
    const message = this.requireMessage(channelId, messageId);
    const parts = this.parts.get(messageId)!;
    // A file the message already had keeps the url it has.
    if (files)
      parts.files = files.map((file) => {
        const { id, url } = file.attachment;
        if (!url) return this.serveFile(channelId, file);
        this.files.set(id, file);
        return file;
      });
    if (embeds) parts.embeds = embeds;
    Object.assign(
      message,
      { edited_timestamp: new Date().toISOString() },
      rest,
      components && {
        components: withIds(componentsWithFiles(components, parts.files)),
      },
    );
    Object.assign(message, shownParts(parts, message.flags ?? 0));
    this.emit("messageUpdate", message);
    return message;
  }

  setCommands(
    scope: string,
    bodies: RESTPostAPIApplicationCommandsJSONBody[],
  ): APIApplicationCommand[] {
    const existing = this.commands.get(scope);
    const next = new Map<string, APIApplicationCommand>();
    // docs.discord.food/interactions/application-commands: bulk overwrite replaces the scope;
    // a command whose name (and type) already exists keeps its id.
    // One that brings the id of a registered command is that command, renamed or not (test guild, 2026-12-31).
    // That a name whose id another one takes gets a new id is inferred, not checked.
    const given = bodies.map((body) => (body as { id?: string }).id);
    bodies.forEach((body, i) => {
      const key = commandKey(body);
      const named = existing?.get(key)?.id;
      const id =
        given[i] ?? (named && given.includes(named) ? undefined : named);
      next.set(key, this.buildCommand(scope, body, id));
    });
    this.commands.set(scope, next);
    return [...next.values()];
  }

  /**
   * Create Application Command is an upsert: "Returns 201 if a command with the same name does not
   * already exist, or a 200 if it does (in which case the previous command will be overwritten)".
   */
  upsertCommand(
    scope: string,
    body: RESTPostAPIApplicationCommandsJSONBody,
  ): { command: APIApplicationCommand; created: boolean } {
    const commands = this.scopeCommands(scope);
    const key = commandKey(body);
    const previous = commands.get(key);
    const command = this.buildCommand(scope, body, previous?.id);
    commands.set(key, command);
    return { command, created: !previous };
  }

  /** Edit Application Command: "any fields provided will entirely overwrite the existing values". */
  editCommand(
    scope: string,
    id: string,
    patch: Partial<RESTPostAPIApplicationCommandsJSONBody>,
  ): APIApplicationCommand | undefined {
    const commands = this.scopeCommands(scope);
    const [key, previous] =
      [...commands].find(([, command]) => command.id === id) ?? [];
    if (!key || !previous) return undefined;
    const command = {
      ...previous,
      ...patch,
      ...("options" in patch && patch.options
        ? { options: optionsKept(patch.options) }
        : {}),
      id: previous.id,
      application_id: previous.application_id,
      guild_id: previous.guild_id,
      version: snowflake(),
    } as APIApplicationCommand;
    commands.delete(key);
    commands.set(commandKey(command), command);
    return command;
  }

  deleteCommand(scope: string, id: string): boolean {
    const commands = this.scopeCommands(scope);
    const key = [...commands].find(([, command]) => command.id === id)?.[0];
    // "Deleting or renaming a command will permanently delete all permissions for the command"
    // (Edit Application Command Permissions). Renaming isn't modelled.
    for (const overrides of this.commandPermissions.values())
      overrides.delete(id);
    return key ? commands.delete(key) : false;
  }

  /** The command named like `body` in `scope`, other than `id`: a rename onto it collides. */
  commandNamed(
    scope: string,
    body: { name?: string; type?: number },
    id: string,
  ): APIApplicationCommand | undefined {
    const found = this.commands.get(scope)?.get(commandKey(body));
    return found && found.id !== id ? found : undefined;
  }

  commandById(scope: string, id: string): APIApplicationCommand | undefined {
    return [...(this.commands.get(scope)?.values() ?? [])].find(
      (command) => command.id === id,
    );
  }

  private scopeCommands(scope: string) {
    let commands = this.commands.get(scope);
    if (!commands) this.commands.set(scope, (commands = new Map()));
    return commands;
  }

  private buildCommand(
    scope: string,
    body: RESTPostAPIApplicationCommandsJSONBody,
    id = snowflake(),
  ): APIApplicationCommand {
    return {
      default_member_permissions: null,
      type: 1,
      description: "",
      ...body,
      ...("options" in body && body.options
        ? { options: optionsKept(body.options) }
        : {}),
      // Discord sets these, whatever a copied command's body says (test guild, 2026-12-29 and 2026-12-31).
      id,
      application_id: this.applicationId,
      version: snowflake(),
      guild_id: scope === "global" ? undefined : scope,
    } as APIApplicationCommand;
  }

  findCommand(
    guildId: string | undefined,
    name: string,
    type: ApplicationCommandType = ApplicationCommandType.ChatInput,
  ): APIApplicationCommand | undefined {
    return this.commandsVisibleIn(guildId, type).find((c) => c.name === name);
  }

  /**
   * The commands of `type` a user can use in `guildId` (or a DM): the guild's, then the global
   * ones. Names are unique per type and scope (Discord's docs, application-command-naming).
   */
  commandsVisibleIn(
    guildId: string | undefined,
    type: ApplicationCommandType = ApplicationCommandType.ChatInput,
  ): APIApplicationCommand[] {
    return [
      ...((guildId && this.commands.get(guildId)?.values()) || []),
      ...(this.commands.get("global")?.values() ?? []),
    ].filter((command) => command.type === type);
  }

  requireUser(id: string): APIUser {
    const user = this.users.get(id);
    if (!user) throw new Error(`discordjs-test-kit: unknown user ${id}`);
    return user;
  }
  /** Whether the bot is still in guild `id`: it can leave, or be kicked. */
  botIn(id: string): boolean {
    return !!this.guilds.get(id)?.members.has(this.bot.id);
  }
  requireGuild(id: string): GuildRecord {
    const guild = this.guilds.get(id);
    if (!guild) throw new Error(`discordjs-test-kit: unknown guild ${id}`);
    return guild;
  }
  requireChannel(id: string): APIChannel {
    const channel = this.channels.get(id);
    if (!channel) throw new Error(`discordjs-test-kit: unknown channel ${id}`);
    return channel;
  }
  /** The message with `id` in its channel, unless it was deleted. */
  find({ channel_id, id }: { channel_id: string; id: string }) {
    return this.messages.get(channel_id)?.find((m) => m.id === id);
  }
  requireMessage(channelId: string, id: string): APIMessage {
    const message = this.find({ channel_id: channelId, id });
    if (!message)
      throw new Error(
        `discordjs-test-kit: unknown message ${id} in ${channelId}`,
      );
    return message;
  }
}

/**
 * A command's options as Discord keeps them: a number option's choices are numbers, whether the bot
 * sent 7 or "7", and an integer's lose their decimals (test guild, 2026-12-29).
 */
function optionsKept(
  options: APIApplicationCommandOption[],
): APIApplicationCommandOption[] {
  const { Integer, Number: Float, String: Text } = ApplicationCommandOptionType;
  return options.map(({ ...option }) => {
    // Only these three can suggest: on another type it's left out (test guild, 2026-12-31).
    if (![Integer, Float, Text].includes(option.type))
      delete (option as { autocomplete?: boolean }).autocomplete;
    if ("options" in option && option.options)
      return {
        ...option,
        options: optionsKept(option.options),
      } as typeof option;
    if (option.type !== Integer && option.type !== Float) return option;
    if (!("choices" in option) || !option.choices) return option;
    const kept = (value: unknown) =>
      option.type === Integer ? Math.trunc(Number(value)) : Number(value);
    return {
      ...option,
      choices: option.choices.map((c) => ({ ...c, value: kept(c.value) })),
    } as typeof option;
  });
}

/** Names are unique "per application, per type, within each scope". */
function commandKey(body: { name?: string; type?: number }) {
  return `${body.type ?? 1}:${body.name}`;
}

/**
 * components/reference, anatomy of a component: `id` "must be unique within the message and is
 * generated sequentially if left empty", skipping ids already used, and 0 counts as empty. The test
 * guild numbered them depth first from 1, accessories after children (2026-12-29).
 */
function withIds<T>(components: T[]): T[] {
  type Node = { id?: number };
  const copy = structuredClone(components) as Node[];
  const all: Node[] = [];
  const walk = (c: Node) => {
    all.push(c);
    for (const { child } of childrenOf(c)) walk(child);
  };
  copy.forEach(walk);
  const used = new Set(all.map((c) => c.id).filter(Boolean));
  let next = 1;
  for (const c of all) {
    if (c.id) continue;
    while (used.has(next)) next++;
    c.id = next++;
  }
  return copy as T[];
}
