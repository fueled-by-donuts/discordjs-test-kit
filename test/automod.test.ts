import { once } from "node:events";
import {
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleKeywordPresetType,
  AutoModerationRuleTriggerType,
  Client,
  Events,
  GatewayIntentBits,
  type TextChannel,
  MessageType,
  Routes,
  type APIAutoModerationRule,
} from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";
import { Permission } from "../src/internal/payloads.js";

let mock: DiscordMock;
let client: Client;

beforeEach(async () => {
  mock = await createDiscordMock();
});

afterEach(async () => {
  await client?.destroy();
  await mock.close();
});

async function login(intents: GatewayIntentBits[]) {
  client = new Client({ intents, ...mock.clientOptions });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
}

function world() {
  const guild = mock.createGuild("g");
  const general = mock.createTextChannel(guild, "general");
  const modLog = mock.createTextChannel(guild, "mod-log");
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  return { guild, general, modLog, alice };
}

it("opens no thread for a post it blocks", async () => {
  const { guild, general, alice } = world();
  const forum = mock.createForum(guild, "help");
  mock.grantBot(Permission.ManageGuild | Permission.CreatePublicThreads);
  await login([GatewayIntentBits.Guilds]);
  const cached = client.guilds.cache.get(guild.id)!;
  await cached.autoModerationRules.create({
    enabled: true,
    name: "No spam",
    eventType: AutoModerationRuleEventType.MessageSend,
    triggerType: AutoModerationRuleTriggerType.Keyword,
    triggerMetadata: { keywordFilter: ["spam"] },
    actions: [{ type: AutoModerationActionType.BlockMessage }],
  });
  const channel = client.channels.cache.get(general.id) as TextChannel;
  const thread = await channel.threads.create({ name: "old" });
  await thread.setArchived(true);
  const heard: string[] = [];
  client.on(Events.ThreadCreate, ({ name }) => heard.push(name));

  const old = mock.state.requireChannel(thread.id);
  expect(() => mock.as(alice).sendMessage(old, "spam")).toThrow("blocked");
  expect(() =>
    mock.as(alice).forumPost(forum, { title: "Hi", content: "spam" }),
  ).toThrow("blocked");
  mock.as(alice).forumPost(forum, { title: "Help", content: "please" });

  await expect.poll(() => heard).toEqual(["Help"]);
  expect(thread.archived).toBe(true);
  expect((await cached.channels.fetchActiveThreads()).threads.size).toBe(1);
});

it("blocks a member's link with the bot's rule, times them out, alerts the log channel and tells the bot", async () => {
  const { guild, general, modLog, alice } = world();
  mock.grantBot(Permission.ManageGuild | Permission.ModerateMembers);
  await login([
    GatewayIntentBits.Guilds,
    GatewayIntentBits.AutoModerationExecution,
  ]);
  const executed: AutoModerationActionType[] = [];
  client.on(Events.AutoModerationActionExecution, (e) =>
    executed.push(e.action.type),
  );

  // The rule Bastion's /filter links creates.
  const rule = await client.guilds.cache
    .get(guild.id)!
    .autoModerationRules.create({
      enabled: true,
      name: "Block Links",
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: {
        regexPatterns: ["https?://(?:[-;:&=+$,\\w]+@)?[A-Za-z0-9.-]+"],
      },
      actions: [
        {
          type: AutoModerationActionType.BlockMessage,
          metadata: { customMessage: "No links here." },
        },
        {
          type: AutoModerationActionType.Timeout,
          metadata: { durationSeconds: 60 },
        },
        {
          type: AutoModerationActionType.SendAlertMessage,
          metadata: { channel: modLog.id },
        },
      ],
    });
  const heard = new Promise<void>((resolve) =>
    client.on(Events.AutoModerationActionExecution, () => {
      if (executed.length === 3) resolve();
    }),
  );

  expect(() =>
    mock.as(alice).sendMessage(general, "see https://example.com"),
  ).toThrow('AutoMod blocked alice\'s message: "No links here."');
  const bob = mock.createUser("bob");
  mock.addMember(guild, bob);
  mock.as(bob).sendMessage(general, "no link in this one");
  await heard;

  expect(mock.state.messages.get(general.id)!.map((m) => m.content)).toEqual([
    "no link in this one",
  ]);
  const [alert] = mock.state.messages.get(modLog.id)!;
  expect(alert!.type).toBe(MessageType.AutoModerationAction);
  expect(alert!.embeds[0]!.description).toBe("see https://example.com");
  expect(
    guild.members.get(alice.id)!.communication_disabled_until,
  ).toBeTruthy();
  expect(executed).toEqual([
    AutoModerationActionType.BlockMessage,
    AutoModerationActionType.Timeout,
    AutoModerationActionType.SendAlertMessage,
  ]);

  await rule.setEnabled(false);
  expect(() =>
    mock.as(bob).sendMessage(general, "https://example.com"),
  ).not.toThrow();
});

it("matches keywords by Discord's strategies, honours the allow list and exempt roles", async () => {
  const { guild, general, alice } = world();
  const bob = mock.createUser("bob");
  mock.addMember(guild, bob);
  const trusted = mock.createRole(guild, "trusted", 0n, [bob]);
  mock.grantBot(Permission.ManageGuild);
  await login([GatewayIntentBits.Guilds]);
  await client.guilds.cache.get(guild.id)!.autoModerationRules.create({
    enabled: true,
    name: "words",
    eventType: AutoModerationRuleEventType.MessageSend,
    triggerType: AutoModerationRuleTriggerType.Keyword,
    triggerMetadata: {
      keywordFilter: ["cat*", "*dog", "rat"],
      allowList: ["category"],
    },
    actions: [{ type: AutoModerationActionType.BlockMessage }],
    exemptRoles: [trusted.id],
  });
  const blocked = (content: string) => {
    try {
      mock.as(alice).sendMessage(general, content);
      return false;
    } catch {
      return true;
    }
  };

  expect(
    [
      "Catapult",
      "a hotdog",
      "rat",
      "pirate",
      "rations",
      "category",
      "dogma",
    ].map(blocked),
  ).toEqual([true, true, true, false, false, false, false]);
  expect(() => mock.as(bob).sendMessage(general, "rat")).not.toThrow();
});

it("refuses the bot AutoMod without Manage Server, and a timeout action without Moderate Members", async () => {
  const { guild } = world();
  await login([GatewayIntentBits.Guilds]);
  const rules = client.guilds.cache.get(guild.id)!.autoModerationRules;
  const create = () =>
    rules.create({
      name: "x",
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: { keywordFilter: ["x"] },
      actions: [
        {
          type: AutoModerationActionType.Timeout,
          metadata: { durationSeconds: 60 },
        },
      ],
    });

  await expect(rules.fetch()).rejects.toMatchObject({ code: 50013 });
  mock.grantBot(Permission.ManageGuild);
  await expect(create()).rejects.toMatchObject({ code: 50013 });
  mock.grantBot(Permission.ModerateMembers);
  await expect(create()).resolves.toMatchObject({ enabled: false });
  expect((await rules.fetch()).size).toBe(1);
  mock.assertNoUnhandledRequests();
});

const keywordRule = {
  name: "No rats",
  eventType: AutoModerationRuleEventType.MessageSend,
  triggerType: AutoModerationRuleTriggerType.Keyword,
  triggerMetadata: { keywordFilter: ["rat"] },
  actions: [{ type: AutoModerationActionType.BlockMessage }],
  enabled: true,
};

async function loginForRules() {
  const { guild } = world();
  mock.grantBot(Permission.ManageGuild);
  await login([
    GatewayIntentBits.Guilds,
    GatewayIntentBits.AutoModerationConfiguration,
  ]);
  return client.guilds.cache.get(guild.id)!.autoModerationRules;
}

it("tells the bot when it creates a rule", async () => {
  // Arrange
  const rules = await loginForRules();
  const created = once(client, Events.AutoModerationRuleCreate);

  // Act
  const rule = await rules.create(keywordRule);

  // Assert
  expect((await created)[0].id).toBe(rule.id);
});

it("tells the bot when it edits a rule", async () => {
  // Arrange
  const rules = await loginForRules();
  const rule = await rules.create(keywordRule);
  const updated = once(client, Events.AutoModerationRuleUpdate);

  // Act
  await rule.setName("No rodents");

  // Assert
  expect((await updated)[1].name).toBe("No rodents");
});

it("fetches one rule by id", async () => {
  // Arrange
  const rules = await loginForRules();
  const { id } = await rules.create(keywordRule);

  // Act
  const rule = await rules.fetch({ autoModerationRule: id, force: true });

  // Assert
  expect(rule.name).toBe("No rats");
});

it("deletes a rule and tells the bot", async () => {
  // Arrange
  const rules = await loginForRules();
  const rule = await rules.create(keywordRule);
  const deleted = once(client, Events.AutoModerationRuleDelete);

  // Act
  await rule.delete();

  // Assert
  expect((await deleted)[0].id).toBe(rule.id);
});

it("fills a keyword rule's metadata lists, and echoes a null custom message only on create", async () => {
  // Arrange
  const rules = await loginForRules();
  const guildId = rules.guild.id;

  // Act
  const created = (await client.rest.post(
    Routes.guildAutoModerationRules(guildId),
    {
      body: {
        name: "No rats",
        event_type: AutoModerationRuleEventType.MessageSend,
        trigger_type: AutoModerationRuleTriggerType.Keyword,
        trigger_metadata: { keyword_filter: ["rat"] },
        actions: [
          { type: AutoModerationActionType.BlockMessage, metadata: {} },
        ],
      },
    },
  )) as APIAutoModerationRule;

  // Assert
  const fetched = (await client.rest.get(
    Routes.guildAutoModerationRule(guildId, created.id),
  )) as APIAutoModerationRule;
  expect({
    metadata: fetched.trigger_metadata,
    createdAction: created.actions[0]!.metadata,
    fetchedAction: fetched.actions[0]!.metadata,
  }).toEqual({
    metadata: { keyword_filter: ["rat"], regex_patterns: [], allow_list: [] },
    createdAction: { custom_message: null },
    fetchedAction: {},
  });
});

it("keeps a preset rule and a spam rule, one of each", async () => {
  // Arrange
  const rules = await loginForRules();
  const preset = {
    name: "Words",
    eventType: AutoModerationRuleEventType.MessageSend,
    triggerType: AutoModerationRuleTriggerType.KeywordPreset,
    triggerMetadata: { presets: [AutoModerationRuleKeywordPresetType.Slurs] },
    actions: [{ type: AutoModerationActionType.BlockMessage }],
  };
  const spam = {
    ...preset,
    triggerType: AutoModerationRuleTriggerType.Spam,
    triggerMetadata: {},
  };

  // Act
  const words = await rules.create(preset);
  await rules.create(spam);

  // Assert
  expect(words.triggerMetadata).toMatchObject({
    presets: [AutoModerationRuleKeywordPresetType.Slurs],
    allowList: [],
  });
  await expect(rules.create(preset)).rejects.toMatchObject({
    rawError: {
      errors: {
        _errors: [
          {
            code: "AUTO_MODERATION_MAX_RULES_OF_TYPE_EXCEEDED",
            message: "Maximum number of rules with trigger type 4 is 1",
          },
        ],
      },
    },
  });
  expect((await rules.fetch()).size).toBe(2);
});

it("refuses what Discord does in a rule", async () => {
  const rules = await loginForRules();
  const rule = (x: object) => rules.create({ ...keywordRule, ...x });

  await expect(rule({ actions: [] })).rejects.toThrow(
    "actions[BASE_TYPE_BAD_LENGTH]",
  );
  await expect(
    rule({ triggerMetadata: { regexPatterns: ["(?=a)b"] } }),
  ).rejects.toThrow("AUTO_MODERATION_REGEX_SYNTAX");
  await expect(
    rule({
      triggerType: AutoModerationRuleTriggerType.MentionSpam,
      triggerMetadata: { mentionTotalLimit: 60 },
    }),
  ).rejects.toThrow("trigger_metadata.mention_total_limit[NUMBER_TYPE_MAX]");
  await expect(
    rule({
      triggerType: AutoModerationRuleTriggerType.Spam,
      actions: [
        {
          type: AutoModerationActionType.Timeout,
          metadata: { durationSeconds: 60 },
        },
      ],
    }),
  ).rejects.toThrow(/AUTO_MODERATION_ACTION_TYPE_DISALLOWED|Permissions/);
});

// Each answer is the test guild's (2026-12-30).
it("takes the regexes Discord takes, and refuses the ones it refuses", async () => {
  // Arrange
  const rules = await loginForRules();
  const answer = async (pattern: string) => {
    try {
      const rule = await rules.create({
        ...keywordRule,
        triggerMetadata: { regexPatterns: [pattern] },
      });
      await rule.delete();
      return "taken";
    } catch (error) {
      return (error as Error).message.includes("AUTO_MODERATION_REGEX_SYNTAX")
        ? "refused"
        : String(error);
    }
  };
  const taken = [
    ...["(?s)a.b", "(?m)^x$", "(?-i)a", "(?is)a", "(?i)", "(?u)a", "a|"],
    ...["\\p{M}{3,}", "\\pL", "\\p{Greek}", "\\p{Script=Greek}", "\\p{Emoji}"],
    ...["(?P<n>a)", "(?<n>a)", "[[:alpha:]]", "[]a]", "\\Aa\\z", "\\b"],
    ...[
      "\\x{1F600}",
      "\\u{1F600}",
      "\\u1F60",
      "\\_",
      "\\-",
      "\\@",
      "\\/",
      "}",
      "]",
    ],
  ];
  const refused = [
    ...["\\Z", "\\h", "\\e", "\\Q", "\\cA", "[\\w-_]", "a{,3}", "{", "a{x"],
    ...["(?#c)a", "[^]"],
  ];

  // Act
  const answers: Record<string, string> = {};
  for (const pattern of [...taken, ...refused])
    answers[pattern] = await answer(pattern);

  // Assert
  expect(answers).toEqual(
    Object.fromEntries([
      ...taken.map((p) => [p, "taken"]),
      ...refused.map((p) => [p, "refused"]),
    ]),
  );
});

it.for([
  ["\\p{M}{3,}", "Z\u0351\u036b\u0343algo", "p{M}{3,}"],
  ["(?s)buy.now", "buy\nnow", "buy  now"],
  ["(?i)\\bпривет\\b", "ну Привет!", "приветствие"],
  ["^\\w+$", "élan", "é lan"],
])("blocks what %s matches in any alphabet", async ([pattern, hit, miss]) => {
  // Arrange
  const { guild, general, alice } = world();
  mock.grantBot(Permission.ManageGuild);
  await login([GatewayIntentBits.Guilds]);
  await client.guilds.cache.get(guild.id)!.autoModerationRules.create({
    ...keywordRule,
    enabled: true,
    triggerMetadata: { regexPatterns: [pattern!] },
  });

  // Act
  const blocked = () => mock.as(alice).sendMessage(general, hit!);

  // Assert
  expect(blocked).toThrow("AutoMod blocked");
  expect(mock.as(alice).sendMessage(general, miss!).content).toBe(miss);
});

it("takes a regex with an escaped backslash before a digit, and none with a backreference", async () => {
  const rules = await loginForRules();
  const rule = (pattern: string) =>
    rules.create({
      ...keywordRule,
      triggerMetadata: { regexPatterns: [pattern] },
    });

  const path = await rule(String.raw`C:\\1`);

  expect(path.triggerMetadata.regexPatterns).toEqual([String.raw`C:\\1`]);
  await expect(rule(String.raw`(a)\1`)).rejects.toThrow(
    "AUTO_MODERATION_REGEX_SYNTAX",
  );
});

/** A rule on members' names, the kind with Discord's "quarantine" action. */
const nameRule = {
  enabled: true,
  name: "No rude names",
  eventType: AutoModerationRuleEventType.MemberUpdate,
  triggerType: AutoModerationRuleTriggerType.MemberProfile,
  triggerMetadata: { keywordFilter: ["*rude*"] },
  actions: [{ type: AutoModerationActionType.BlockMemberInteraction }],
};

it("keeps a rule on members' names in a Community server, one at a time", async () => {
  const guild = mock.createGuild("g", { community: true });
  mock.grantBot(Permission.ManageGuild | Permission.ModerateMembers);
  await login([GatewayIntentBits.Guilds]);
  const rules = client.guilds.cache.get(guild.id)!.autoModerationRules;

  const rule = await rules.create(nameRule);

  expect(rule.triggerMetadata.keywordFilter).toEqual(["*rude*"]);
  expect((await rules.fetch()).map((r) => r.name)).toEqual(["No rude names"]);
  await expect(rules.create(nameRule)).rejects.toThrow(
    "Maximum number of rules with trigger type 6 is 1",
  );
  await expect(
    rule.edit({ eventType: AutoModerationRuleEventType.MessageSend }),
  ).rejects.toThrow("Event type 1 is not permitted");
});

// The test guild's answers of 2027-01-01 (workflow run 53099014038): it isn't a Community server.
it("refuses a rule on members' names where there's no Community", async () => {
  const { guild } = world();
  mock.grantBot(Permission.ManageGuild | Permission.ModerateMembers);
  await login([GatewayIntentBits.Guilds]);
  const rules = client.guilds.cache.get(guild.id)!.autoModerationRules;

  await expect(rules.create(nameRule)).rejects.toMatchObject({ code: 50001 });
  const { triggerMetadata: _, ...bare } = nameRule;
  await expect(rules.create(bare)).rejects.toMatchObject({ code: 50035 });
});

it("says what it can't do when a member takes a name the bot's rule matches", async () => {
  const guild = mock.createGuild("g", { community: true });
  mock.grantBot(Permission.ManageGuild | Permission.ModerateMembers);
  await login([GatewayIntentBits.Guilds]);
  const rules = client.guilds.cache.get(guild.id)!.autoModerationRules;
  await rules.create(nameRule);
  const alice = mock.createUser("alice");
  mock.addMember(guild, alice);
  mock.setNickname(guild, alice, "Ally");
  mock.assertNoUnhandledRequests();

  mock.setNickname(guild, alice, "RudeAlly");

  expect(() => mock.assertNoUnhandledRequests()).toThrow(
    'what AutoMod does to alice, whose name the rule "No rude names" matches',
  );
});
