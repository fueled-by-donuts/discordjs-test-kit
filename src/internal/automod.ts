import {
  AuditLogEvent,
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleKeywordPresetType,
  AutoModerationRuleTriggerType,
  ChannelType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  MessageType,
  type APIAutoModerationAction,
  type APIAutoModerationRule,
  type APIChannel,
  type APIGuildMember,
  type APIUser,
} from "discord-api-types/v10";
import { reasonOf, recordAudit } from "./audit.js";
import { readRegex } from "./automod-regex.js";
import {
  badLength,
  formError,
  notInEnum,
  notOneOf,
  outOfRange,
  type Problem,
  REQUIRED,
  tooLong,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import { respond, type RestHandler } from "./rest.js";
import { snowflake } from "./snowflake.js";
import type { GuildRecord } from "./state.js";

// AutoMod: the bot's rules, and what they do to members' messages. Sources: discord-api-docs
// resources/auto-moderation (the rule and action objects, trigger metadata limits, keyword
// matching strategies, "MANAGE_GUILD permission to access all Auto Moderation resources", TIMEOUT
// needs MODERATE_MEMBERS, max rules per trigger type, the five Routes), events/gateway-events
// (rule create/update/delete carry the rule; Action Execution fields; "only sent to bot users which
// have the MANAGE_GUILD permission"; content and matched_content need MESSAGE_CONTENT),
// events/gateway (AUTO_MODERATION_CONFIGURATION, AUTO_MODERATION_EXECUTION), resources/audit-log
// (140-145), docs.discord.food/resources/auto-moderation (the alert message: type
// AUTO_MODERATION_ACTION, an `auto_moderation_message` embed whose description is the content and
// whose fields are rule_name, channel_id, keyword and keyword_matched_content).
//
// Modelled: KEYWORD and MENTION_SPAM rules on messages members send, with BLOCK_MESSAGE,
// SEND_ALERT_MESSAGE and TIMEOUT. SPAM and KEYWORD_PRESET rules are kept and answered as the test
// guild did on 2026-12-29, but no message trips one: Discord publishes neither its word lists nor
// what it counts as spam. MEMBER_PROFILE rules are kept too, on a Community server: docs.discord.food
// calls them USER_PROFILE ("when a user's profile contains words", on a join or a profile update).
// What Discord does to a member whose name matches isn't modelled, so such a name is a Gap. The test
// guild isn't a Community server and refused the rule (2027-01-01); that a Community server takes it
// comes from the docs, not checked. Members editing messages isn't modelled. Nobody is exempt beyond the rule's exempt roles and channels; whether Discord exempts
// admins is undocumented (inferred, not checked).

type Rule = APIAutoModerationRule;

// resources/auto-moderation#trigger-types, "Max per Guild".
const MAX_PER_GUILD: Partial<Record<AutoModerationRuleTriggerType, number>> = {
  [AutoModerationRuleTriggerType.Keyword]: 6,
  [AutoModerationRuleTriggerType.Spam]: 1,
  [AutoModerationRuleTriggerType.KeywordPreset]: 1,
  [AutoModerationRuleTriggerType.MentionSpam]: 1,
  [AutoModerationRuleTriggerType.MemberProfile]: 1,
};

/** The trigger metadata Discord stores for a rule of each type, before what the bot sent. */
const METADATA: Partial<
  Record<AutoModerationRuleTriggerType, Rule["trigger_metadata"]>
> = {
  [AutoModerationRuleTriggerType.Keyword]: {
    keyword_filter: [],
    regex_patterns: [],
    allow_list: [],
  },
  [AutoModerationRuleTriggerType.KeywordPreset]: {
    presets: [],
    allow_list: [],
  },
  [AutoModerationRuleTriggerType.MentionSpam]: {
    mention_total_limit: 0,
    mention_raid_protection_enabled: false,
  },
  [AutoModerationRuleTriggerType.MemberProfile]: {
    keyword_filter: [],
    regex_patterns: [],
    allow_list: [],
  },
};

/** What Discord stores of the metadata sent: the fields a rule of its type has, so none for a SPAM rule. */
const stored = (
  triggerType: AutoModerationRuleTriggerType,
  sent: Partial<Rule["trigger_metadata"]> | null | undefined,
): Rule["trigger_metadata"] => ({
  ...METADATA[triggerType],
  ...Object.fromEntries(
    Object.entries(sent ?? {}).filter(
      ([field]) => field in (METADATA[triggerType] ?? {}),
    ),
  ),
});

/** The actions as Discord stores them: a timeout without a length is one of 0 seconds. */
const storedActions = (actions: APIAutoModerationAction[]) =>
  actions.map((action) =>
    action.type === AutoModerationActionType.Timeout
      ? { ...action, metadata: { duration_seconds: 0, ...action.metadata } }
      : action,
  );

/**
 * The rule as Create answers and announces it: a Block Message action's metadata also has
 * `custom_message: null`, which Get, List, Modify and the later events leave out (contract runs
 * 48617148198 and 48618315147).
 */
const asCreated = (rule: Rule): Rule => ({
  ...rule,
  actions: rule.actions.map((a) =>
    a.type === AutoModerationActionType.BlockMessage
      ? { ...a, metadata: { custom_message: null, ...a.metadata } }
      : a,
  ),
});

const rulesIn = (mock: DiscordMock, guildId: string) =>
  [...mock.state.autoModRules.values()].filter((r) => r.guild_id === guildId);

/** Whether the bot hears AutoMod events in `guild`: it needs MANAGE_GUILD. */
const botHears = (mock: DiscordMock, guild: GuildRecord) =>
  (computePermissions(mock.state, guild, mock.state.bot.id) &
    Permission.ManageGuild) !==
  0n;

function announceRule(
  mock: DiscordMock,
  guild: GuildRecord,
  t:
    | GatewayDispatchEvents.AutoModerationRuleCreate
    | GatewayDispatchEvents.AutoModerationRuleUpdate
    | GatewayDispatchEvents.AutoModerationRuleDelete,
  rule: Rule,
) {
  if (botHears(mock, guild))
    mock.gateway.dispatch(
      t,
      rule,
      GatewayIntentBits.AutoModerationConfiguration,
    );
}

/** keyword matching strategies: `*` at either end widens the match; without one, a whole word. */
function keywordPattern(keyword: string) {
  const prefix = keyword.startsWith("*");
  const suffix = keyword.endsWith("*") && keyword.length > 1;
  const word = keyword
    .replace(/^\*|\*$/g, "")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // "surrounded by whitespace": the start and end of the content count as whitespace (inferred).
  const before = prefix ? "" : "(?<=^|\\s)";
  const after = suffix ? "" : "(?=\\s|$)";
  // Prefix and suffix match the rest of the word, so matched content is the whole word (inferred).
  return new RegExp(
    `${before}${prefix ? "\\S*" : ""}${word}${suffix ? "\\S*" : ""}${after}`,
    "i",
  );
}

/** The keyword and content a KEYWORD rule matches in `content`, if any. */
function keywordMatch(rule: Rule, content: string) {
  const meta = rule.trigger_metadata;
  const allowed = (text: string) =>
    (meta.allow_list ?? []).some((a) => keywordPattern(a).test(text));
  for (const keyword of meta.keyword_filter ?? []) {
    const found = keywordPattern(keyword).exec(content)?.[0];
    if (found && !allowed(found)) return { keyword, matched: found };
  }
  for (const pattern of meta.regex_patterns ?? []) {
    const read = readRegex(pattern);
    // A rule with any other pattern was never made.
    if (typeof read === "string") continue;
    const found = read.regex.exec(content)?.[0];
    if (found !== undefined && !allowed(found))
      return { keyword: pattern, matched: found };
  }
  return undefined;
}

/** A Gap when one of the guild's MEMBER_PROFILE rules matches the names `member` now has there. */
export function watchProfile(
  mock: DiscordMock,
  guild: GuildRecord,
  member: APIGuildMember,
) {
  const names = [member.nick, member.user.global_name, member.user.username];
  for (const rule of rulesIn(mock, guild.id))
    if (
      rule.enabled &&
      rule.trigger_type === AutoModerationRuleTriggerType.MemberProfile &&
      !rule.exempt_roles.some((id) => member.roles.includes(id)) &&
      names.some((name) => name && keywordMatch(rule, name))
    )
      mock.rest.gap(
        `what AutoMod does to ${member.user.username}, whose name the rule "${rule.name}" matches`,
      );
}

/** MENTION_SPAM: more unique user and role mentions than mention_total_limit. */
function mentionMatch(rule: Rule, content: string) {
  const mentions = new Set(content.match(/<@[!&]?\d+>/g) ?? []);
  // That 0, which Discord stores for a rule without a limit, blocks nothing is inferred.
  const limit = rule.trigger_metadata.mention_total_limit || Infinity;
  return mentions.size > limit ? { keyword: null, matched: null } : undefined;
}

/**
 * Runs the guild's enabled MESSAGE_SEND rules on what `user` is sending in `channel`. Returns the
 * custom message of a BLOCK_MESSAGE action if one blocked it; `post` creates the message when no
 * rule blocks it, so alerts and execution events can name it.
 */
export function moderateMessage(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  channel: APIChannel,
  content: string,
  post: () => { id: string },
): { blocked: string | null } | undefined {
  const member = guild.members.get(user.id);
  const parentId = "parent_id" in channel ? channel.parent_id : null;
  const hits = rulesIn(mock, guild.id).flatMap((rule) => {
    if (
      !rule.enabled ||
      rule.event_type !== AutoModerationRuleEventType.MessageSend
    )
      return [];
    if (
      rule.exempt_channels.includes(channel.id) ||
      (parentId && rule.exempt_channels.includes(parentId)) ||
      rule.exempt_roles.some((id) => member?.roles.includes(id))
    )
      return [];
    const match =
      rule.trigger_type === AutoModerationRuleTriggerType.Keyword
        ? keywordMatch(rule, content)
        : rule.trigger_type === AutoModerationRuleTriggerType.MentionSpam
          ? mentionMatch(rule, content)
          : undefined;
    return match ? [{ rule, ...match }] : [];
  });
  if (!hits.length) {
    post();
    return undefined;
  }
  const block = hits
    .flatMap(({ rule }) => rule.actions)
    .find((a) => a.type === AutoModerationActionType.BlockMessage);
  const messageId = block ? undefined : post().id;
  for (const hit of hits)
    for (const action of hit.rule.actions)
      execute(mock, guild, user, channel, content, hit, action, messageId);
  return block
    ? { blocked: block.metadata?.custom_message ?? null }
    : undefined;
}

function execute(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
  channel: APIChannel,
  content: string,
  hit: { rule: Rule; keyword: string | null; matched: string | null },
  action: APIAutoModerationAction,
  messageId: string | undefined,
) {
  const { state } = mock;
  const { rule } = hit;
  const options = {
    auto_moderation_rule_name: rule.name,
    auto_moderation_rule_trigger_type: String(rule.trigger_type),
    channel_id: channel.id,
  };
  let alertId: string | undefined;
  if (action.type === AutoModerationActionType.BlockMessage)
    recordAudit(mock, guild, {
      action_type: AuditLogEvent.AutoModerationBlockMessage,
      user_id: state.bot.id,
      target_id: user.id,
      options: options as never,
    });
  if (action.type === AutoModerationActionType.SendAlertMessage) {
    const alert = state.createMessage({
      channelId: action.metadata!.channel_id!,
      authorId: user.id,
      content: "",
      embeds: [
        {
          type: "auto_moderation_message" as never,
          description: content,
          fields: [
            { name: "rule_name", value: rule.name },
            { name: "channel_id", value: channel.id },
            ...(hit.keyword
              ? [
                  { name: "keyword", value: hit.keyword },
                  { name: "keyword_matched_content", value: hit.matched! },
                ]
              : []),
          ],
        },
      ],
    });
    alert.type = MessageType.AutoModerationAction;
    alertId = alert.id;
    mock.gateway.dispatchMessage("MESSAGE_CREATE", alert);
    recordAudit(mock, guild, {
      action_type: AuditLogEvent.AutoModerationFlagToChannel,
      user_id: state.bot.id,
      target_id: user.id,
      options: options as never,
    });
  }
  if (action.type === AutoModerationActionType.Timeout) {
    const member = guild.members.get(user.id)!;
    const seconds = action.metadata!.duration_seconds!;
    member.communication_disabled_until = new Date(
      Date.now() + seconds * 1000,
    ).toISOString();
    mock.gateway.dispatch(
      GatewayDispatchEvents.GuildMemberUpdate,
      { ...member, guild_id: guild.id },
      GatewayIntentBits.GuildMembers,
    );
    recordAudit(mock, guild, {
      action_type: AuditLogEvent.AutoModerationUserCommunicationDisabled,
      user_id: state.bot.id,
      target_id: user.id,
      options: options as never,
    });
  }
  if (!botHears(mock, guild)) return;
  mock.gateway.dispatchFor(
    GatewayDispatchEvents.AutoModerationActionExecution,
    guild.id,
    GatewayIntentBits.AutoModerationExecution,
    (intents) => {
      const withContent = (intents & GatewayIntentBits.MessageContent) !== 0;
      return {
        guild_id: guild.id,
        action,
        rule_id: rule.id,
        rule_trigger_type: rule.trigger_type,
        user_id: user.id,
        channel_id: channel.id,
        ...(messageId ? { message_id: messageId } : {}),
        ...(alertId ? { alert_system_message_id: alertId } : {}),
        content: withContent ? content : "",
        matched_keyword: hit.keyword,
        matched_content: withContent ? hit.matched : "",
      };
    },
  );
}

/** What Discord refuses about a regex Rust can't compile. */
const badRegex = (pattern: string): Problem => ({
  path: ["trigger_metadata", "regex_patterns", pattern],
  code: "AUTO_MODERATION_REGEX_SYNTAX",
  message: `"${pattern}" has invalid syntax`,
});

/**
 * A rule body's problem: a Gap for what isn't modelled, 50035 for what Discord refuses. The names it
 * gives the problems are the test guild's of 2026-12-29; for a list that's too long they're inferred.
 */
function invalid(
  mock: DiscordMock,
  guild: GuildRecord,
  body: Partial<Rule> & Record<string, unknown>,
  triggerType: AutoModerationRuleTriggerType,
) {
  const { rest } = mock;
  if (![1, 3, 4, 5, 6, 7, 8].includes(triggerType))
    return formError([
      {
        path: [],
        code: "UNION_TYPE_CHOICES",
        message:
          'Value of field "trigger_type" must be one of (1, 3, 4, 5, 6, 7, 8).',
      },
    ]);
  if (!(triggerType in MAX_PER_GUILD))
    return rest.gap(`an AutoMod rule with trigger_type ${triggerType}`);
  const meta = body.trigger_metadata ?? {};
  const at = (field: string) => ["trigger_metadata", field];
  const problems: Problem[] = [
    ...(body.name === null ? [{ path: ["name"], ...REQUIRED }] : []),
    ...tooLong(["name"], body.name, 100),
    ...(body.event_type === undefined ||
    typeof AutoModerationRuleEventType[body.event_type] === "string"
      ? []
      : [notInEnum("event_type", body.event_type)]),
    ...tooLong(["exempt_roles"], body.exempt_roles ?? [], 20),
    ...tooLong(["exempt_channels"], body.exempt_channels ?? [], 50),
    ...(body.actions === undefined
      ? []
      : badLength(["actions"], body.actions, 1, 5)),
  ];
  // Trigger Metadata Field Limits.
  for (const [field, length, chars] of [
    ["keyword_filter", 1000, 60],
    ["regex_patterns", 10, 260],
    ["allow_list", 100, 60],
  ] as const) {
    const list = meta[field] ?? [];
    problems.push(
      ...tooLong(at(field), list, length),
      ...list.flatMap((item, i) =>
        badLength([...at(field), i], item, 1, chars),
      ),
    );
  }
  if (triggerType === AutoModerationRuleTriggerType.MentionSpam)
    problems.push(
      ...outOfRange(at("mention_total_limit"), meta.mention_total_limit, 0, 50),
    );
  meta.presets?.forEach((preset, i) => {
    if (!AutoModerationRuleKeywordPresetType[preset])
      problems.push(notInEnum([...at("presets"), i], preset));
  });
  for (const pattern of meta.regex_patterns ?? []) {
    const read = readRegex(pattern);
    if (read === "refused") problems.push(badRegex(pattern));
    if (read === "unread") return rest.gap(`the AutoMod regex ${pattern}`);
  }
  for (const [i, action] of (body.actions ?? []).entries()) {
    const path = ["actions", i, "metadata"];
    if (typeof AutoModerationActionType[action.type] !== "string")
      problems.push({
        path: ["actions", i],
        code: "UNION_TYPE_CHOICES",
        message: 'Value of field "type" must be one of (1, 2, 3, 4).',
      });
    if (action.type === AutoModerationActionType.BlockMessage)
      problems.push(
        ...tooLong(
          [...path, "custom_message"],
          action.metadata?.custom_message,
          300,
        ),
      );
    if (action.type === AutoModerationActionType.SendAlertMessage) {
      const id = action.metadata?.channel_id;
      const target = mock.state.channels.get(id ?? "");
      if (id == null)
        problems.push({ path: [...path, "channel_id"], ...REQUIRED });
      else if (
        !target ||
        !("guild_id" in target) ||
        target.guild_id !== guild.id
      )
        problems.push({
          path,
          code: "INVALID_AUTO_MODERATION_CHANNEL_FLAG_ACTION",
          message: "Alert channel id specified no longer exists",
        });
      // Checked for a voice channel only.
      else if (
        target.type !== ChannelType.GuildText &&
        target.type !== ChannelType.GuildAnnouncement
      )
        problems.push({
          path,
          code: "INVALID_AUTO_MODERATION_CHANNEL_FLAG_ACTION_TYPE",
          message: "Alert channel type not allowed",
        });
    }
    if (action.type === AutoModerationActionType.Timeout)
      problems.push(
        ...outOfRange(
          [...path, "duration_seconds"],
          action.metadata?.duration_seconds ?? 0,
          0,
          2419200,
        ),
      );
    // docs.discord.food: BLOCK_MEMBER_INTERACTION needs MODERATE_MEMBERS too.
    if (
      action.type === AutoModerationActionType.Timeout ||
      action.type === AutoModerationActionType.BlockMemberInteraction
    ) {
      if (
        !(
          computePermissions(mock.state, guild, mock.state.bot.id) &
          Permission.ModerateMembers
        )
      )
        return respond.missingPermissions();
    }
  }
  const malformed = formError(problems);
  if (malformed) return malformed;
  const missing = (
    ids: string[] | null | undefined,
    has: (id: string) => boolean,
  ) => ids?.some((id) => !has(id));
  if (missing(body.exempt_roles, (id) => guild.roles.has(id)))
    problems.push({
      path: ["exempt_roles"],
      code: "INVALID_AUTO_MODERATION_ROLE_IN_EXEMPTIONS",
      message: "An exempt role id specified no longer exists",
    });
  if (missing(body.exempt_channels, (id) => guild.channelIds.includes(id)))
    problems.push({
      path: ["exempt_channels"],
      code: "INVALID_AUTO_MODERATION_CHANNEL_IN_EXEMPTIONS",
      message: "An exempt channel id specified no longer exists",
    });
  return formError(problems);
}

/**
 * What a rule of its type can't have: a TIMEOUT ("can be set up for KEYWORD and MENTION_SPAM"), or the
 * action and the event of a member's profile. The test guild refused the last two on a KEYWORD rule
 * (2026-12-29); on the other types they're inferred, and so is refusing a profile rule the event and
 * the message block of the others.
 */
const disallowed = (
  triggerType: AutoModerationRuleTriggerType,
  body: Partial<Rule>,
  /** How Discord counts the rule: after those the guild has. */
  index: number,
) => {
  const profile = triggerType === AutoModerationRuleTriggerType.MemberProfile;
  const event = profile
    ? AutoModerationRuleEventType.MemberUpdate
    : AutoModerationRuleEventType.MessageSend;
  const actions = [
    AutoModerationActionType.SendAlertMessage,
    profile
      ? AutoModerationActionType.BlockMemberInteraction
      : AutoModerationActionType.BlockMessage,
    ...(triggerType === AutoModerationRuleTriggerType.Keyword ||
    triggerType === AutoModerationRuleTriggerType.MentionSpam
      ? [AutoModerationActionType.Timeout]
      : []),
  ];
  const path = ["rules", index];
  return formError([
    ...(body.event_type !== undefined && body.event_type !== event
      ? [
          {
            path,
            code: "AUTO_MODERATION_EVENT_TYPE_DISALLOWED",
            message: `Event type ${body.event_type} is not permitted for rule with trigger type ${triggerType}`,
          },
        ]
      : []),
    ...(body.actions ?? [])
      .filter(({ type }) => !actions.includes(type))
      .map(({ type }) => ({
        path,
        code: "AUTO_MODERATION_ACTION_TYPE_DISALLOWED",
        message: `Action type ${type} is not permitted`,
      })),
  ]);
};

/** What the test guild answered for a rule it doesn't have, to get, edit and delete it (2026-12-27). */
const unknownRule = () => respond.error(404, 0, "404: Not Found");

export function registerAutoModRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  const base = "/guilds/:guildId/auto-moderation/rules";
  /** The guild, or the refusal: every AutoMod Route needs MANAGE_GUILD. */
  const guarded = (guildId: string) => {
    const guild = state.guilds.get(guildId);
    if (!guild) return { refused: respond.error(404, 10004, "Unknown Guild") };
    if (!botHears(mock, guild))
      return { refused: respond.missingPermissions() };
    return { guild };
  };
  // No documented error code names an unknown rule, so asking for one is a Gap.
  const ruleIn = (guild: GuildRecord, id: string) => {
    const rule = state.autoModRules.get(id);
    return rule?.guild_id === guild.id ? rule : undefined;
  };

  rest.route(
    "GET",
    base,
    authed((req) => {
      const { refused, guild } = guarded(req.params.guildId!);
      return refused ?? respond.json(rulesIn(mock, guild.id));
    }),
  );

  rest.route(
    "GET",
    `${base}/:ruleId`,
    authed((req) => {
      const { refused, guild } = guarded(req.params.guildId!);
      if (refused) return refused;
      const rule = ruleIn(guild, req.params.ruleId!);
      return rule ? respond.json(rule) : unknownRule();
    }),
  );

  rest.route(
    "POST",
    base,
    authed((req) => {
      const { refused, guild } = guarded(req.params.guildId!);
      if (refused) return refused;
      const body = (req.body ?? {}) as Partial<Rule> & Record<string, unknown>;
      if (body.trigger_type == null)
        return formError([
          {
            path: [],
            code: "TAG_FIELD_MISSING",
            message:
              'Field "trigger_type" is required to determine the model type.',
          },
        ]);
      const missing = formError([
        // That a missing event_type is told the same way is inferred.
        ...(["name", "event_type"] as const).flatMap((field) =>
          body[field] == null ? [{ path: [field], ...REQUIRED }] : [],
        ),
        ...(body.actions == null ? badLength(["actions"], [], 1, 5) : []),
      ]);
      if (missing) return missing;
      const problem = invalid(mock, guild, body, body.trigger_type);
      if (problem) return problem;
      const profile =
        body.trigger_type === AutoModerationRuleTriggerType.MemberProfile;
      if (
        (profile ||
          body.trigger_type === AutoModerationRuleTriggerType.KeywordPreset) &&
        !body.trigger_metadata
      )
        return formError([{ path: ["trigger_metadata"], ...REQUIRED }]);
      // Only for a Community server: the test guild answered this once the body was right.
      if (profile && !guild.community) return respond.missingAccess();
      const rules = rulesIn(mock, guild.id);
      const max = MAX_PER_GUILD[body.trigger_type]!;
      if (
        rules.filter((r) => r.trigger_type === body.trigger_type).length >= max
      )
        return formError([
          {
            path: [],
            code: "AUTO_MODERATION_MAX_RULES_OF_TYPE_EXCEEDED",
            message: `Maximum number of rules with trigger type ${body.trigger_type} is ${max}`,
          },
        ]);
      const unfit = disallowed(body.trigger_type, body, rules.length);
      if (unfit) return unfit;
      const rule: Rule = {
        id: snowflake(),
        guild_id: guild.id,
        name: body.name!,
        creator_id: state.bot.id,
        event_type: body.event_type!,
        trigger_type: body.trigger_type,
        trigger_metadata: stored(body.trigger_type, body.trigger_metadata),
        actions: storedActions(body.actions!),
        enabled: body.enabled ?? false,
        exempt_roles: body.exempt_roles ?? [],
        exempt_channels: body.exempt_channels ?? [],
      };
      state.autoModRules.set(rule.id, rule);
      announceRule(
        mock,
        guild,
        GatewayDispatchEvents.AutoModerationRuleCreate,
        asCreated(rule),
      );
      recordAudit(mock, guild, {
        action_type: AuditLogEvent.AutoModerationRuleCreate,
        user_id: state.bot.id,
        target_id: rule.id,
        reason: reasonOf(req),
      });
      return respond.json(asCreated(rule));
    }),
  );

  rest.route(
    "PATCH",
    `${base}/:ruleId`,
    authed((req) => {
      const { refused, guild } = guarded(req.params.guildId!);
      if (refused) return refused;
      const rule = ruleIn(guild, req.params.ruleId!);
      if (!rule) return unknownRule();
      const body = (req.body ?? {}) as Partial<Rule> & Record<string, unknown>;
      const problem =
        (body.trigger_type === undefined ||
        body.trigger_type === rule.trigger_type
          ? undefined
          : formError([
              notOneOf(["trigger_type"], [rule.trigger_type]),
              ...outOfRange(
                ["trigger_type"],
                body.trigger_type,
                rule.trigger_type,
                rule.trigger_type,
                "int32",
              ),
            ])) ??
        invalid(mock, guild, body, rule.trigger_type) ??
        disallowed(
          rule.trigger_type,
          body,
          rulesIn(mock, guild.id).indexOf(rule),
        );
      if (problem) return problem;
      const editable = [
        "name",
        "event_type",
        "actions",
        "enabled",
        "exempt_roles",
        "exempt_channels",
      ] as const;
      for (const key of editable)
        if (body[key] !== undefined) Object.assign(rule, { [key]: body[key] });
      rule.enabled ??= false;
      rule.actions = storedActions(rule.actions);
      if (body.trigger_metadata !== undefined)
        rule.trigger_metadata = stored(
          rule.trigger_type,
          body.trigger_metadata,
        );
      announceRule(
        mock,
        guild,
        GatewayDispatchEvents.AutoModerationRuleUpdate,
        rule,
      );
      recordAudit(mock, guild, {
        action_type: AuditLogEvent.AutoModerationRuleUpdate,
        user_id: state.bot.id,
        target_id: rule.id,
        reason: reasonOf(req),
      });
      return respond.json(rule);
    }),
  );

  rest.route(
    "DELETE",
    `${base}/:ruleId`,
    authed((req) => {
      const { refused, guild } = guarded(req.params.guildId!);
      if (refused) return refused;
      const rule = ruleIn(guild, req.params.ruleId!);
      if (!rule) return unknownRule();
      state.autoModRules.delete(rule.id);
      announceRule(
        mock,
        guild,
        GatewayDispatchEvents.AutoModerationRuleDelete,
        rule,
      );
      recordAudit(mock, guild, {
        action_type: AuditLogEvent.AutoModerationRuleDelete,
        user_id: state.bot.id,
        target_id: rule.id,
        reason: reasonOf(req),
      });
      return respond.noContent();
    }),
  );
}
