/** Members of a server that makes them accept its rules before they can do anything there. */
import { once } from "node:events";
import {
  Client,
  type DiscordAPIError,
  Events,
  GatewayIntentBits,
  GuildFeature,
  Partials,
  Routes,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function world() {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const general = discord.textChannel(server, "general");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Channel],
    ...discord.clientOptions,
  });
  await discord.start(client, {
    commands: [{ name: "ping", description: "Pings" }],
  });
  const guild = client.guilds.cache.get(server.id)!;
  return { discord, server, general, client, guild };
}

it("announces a member who has yet to accept the rules as pending, then the update once they have", async () => {
  // Arrange
  const { discord, server, client, guild } = await world();
  const joined = once(client, Events.GuildMemberAdd);
  const alice = discord.member(server, "Alice", { acceptedRules: false });
  const [member] = await joined;
  const onJoin = member.pending;
  const updated = once(client, Events.GuildMemberUpdate);

  // Act
  alice.acceptRules();

  // Assert
  const [before, after] = await updated;
  expect([onJoin, before.pending, after.pending]).toEqual([true, true, false]);
  const fetched = await guild.members.fetch({ user: alice.id, force: true });
  expect(fetched.pending).toBe(false);
});

it("lets a member do nothing in the server until they accept its rules", async () => {
  // Arrange
  const { discord, server, general } = await world();
  const lobby = discord.voiceChannel(server, "Lobby");
  const help = discord.forum(server, "help");
  const welcome = discord.owner(server).post(general, { content: "Welcome" });
  const alice = discord.member(server, "Alice", { acceptedRules: false });
  const refusal =
    "Alice can't do anything in g before accepting its rules: call acceptRules() first";

  // Act
  const actions = [
    () => alice.post(general, { content: "hi" }),
    () => alice.react(welcome, "👋"),
    () => alice.startTyping(general),
    () => alice.postInForum(help, { title: "Help", content: "?" }),
    () => alice.joinVoice(lobby),
    () => alice.setNickname("Al"),
    () => alice.createInvite(general),
  ];
  const command = alice.runCommand(general, "ping");

  // Assert
  for (const action of actions) expect(action).toThrow(refusal);
  await expect(command).rejects.toThrow(refusal);
  alice.acceptRules();
  expect(alice.post(general, { content: "hi" }).content).toBe("hi");
});

it("lets a member leave, or message the bot, without accepting the rules", async () => {
  // Arrange
  const { discord, server, client } = await world();
  const alice = discord.member(server, "Alice", { acceptedRules: false });
  const heard = once(client, Events.MessageCreate);
  const left = once(client, Events.GuildMemberRemove);

  // Act
  alice.dm({ content: "What are the rules?" });
  alice.leaveGuild();

  // Assert
  expect((await heard)[0].content).toBe("What are the rules?");
  expect((await left)[0].id).toBe(alice.id);
});

it("has the member who joins through an invite accept the rules too", async () => {
  // Arrange
  const { discord, server, general, client } = await world();
  const invite = discord.owner(server).createInvite(general);
  const joined = once(client, Events.GuildMemberAdd);

  // Act
  discord.member(server, "Alice", { invite, acceptedRules: false });

  // Assert
  expect((await joined)[0].pending).toBe(true);
});

it("has no rules to accept for a member who already did, nor for another bot", async () => {
  // Arrange
  const { discord, server, client } = await world();
  const alice = discord.member(server, "Alice");
  await discord.waitForIdle(); // Alice's own join is heard before.
  const joined = once(client, Events.GuildMemberAdd);
  discord.member(server, "Carl-bot", { bot: true, acceptedRules: false });

  // Act
  const again = () => alice.acceptRules();

  // Assert
  expect(again).toThrow("Alice has no rules to accept in g");
  const [bot] = await joined;
  expect([bot.user.username, bot.pending]).toEqual(["Carl-bot", false]);
});

it("lets a bot see how old a new member's account is", async () => {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    ...discord.clientOptions,
  });
  const ages: number[] = [];
  client.on(Events.GuildMemberAdd, ({ user }) =>
    ages.push(Math.round((Date.now() - user.createdTimestamp) / 86_400_000)),
  );
  await discord.start(client);

  discord.member(server, "Alice");
  discord.member(server, "Bob", { accountAgeDays: 400 });
  await discord.waitForIdle();

  expect(ages).toEqual([0, 400]);
});

const TERMS = {
  field_type: "TERMS",
  label: "Read and agree",
  values: ["Be nice. Really."],
  required: true,
};

/** A bot with Manage Server, which sets the server's rules through its REST client. */
async function rulesBot(permissions = Permission.ManageGuild) {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const general = discord.textChannel(server, "general");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    ...discord.clientOptions,
  });
  await discord.start(client, { permissions });
  const guild = client.guilds.cache.get(server.id)!;
  const route = Routes.guildMemberVerification(server.id);
  type Rules = {
    version: string;
    description: string | null;
    form_fields: { required: boolean }[];
  };
  const set = (body: object) =>
    client.rest.patch(route, { body }) as Promise<Rules>;
  const get = () => client.rest.get(route) as Promise<Rules>;
  return { discord, server, general, client, guild, set, get };
}

// Every answer below is the test guild's of 2027-01-01 (workflow run 53099014038).
it("lets the bot make new members accept rules first, until it turns that off", async () => {
  // Arrange
  const { discord, server, general, client, guild, set, get } =
    await rulesBot();
  const gate = GuildFeature.MemberVerificationGateEnabled;

  // Act
  const answer = await set({
    enabled: true,
    description: "Read it.",
    form_fields: [TERMS],
  });
  await discord.waitForIdle();
  const on = guild.features.includes(gate);
  const joined = once(client, Events.GuildMemberAdd);
  const alice = discord.member(server, "Alice");
  const [member] = await joined;

  // Assert
  expect(answer).toEqual({
    version: expect.stringMatching(/\+00:00$/),
    description: "Read it.",
    form_fields: [{ ...TERMS, description: null, automations: null }],
  });
  expect(await get()).toEqual(answer);
  expect([on, member.pending]).toEqual([true, true]);
  expect(() => alice.post(general, { content: "hi" })).toThrow(
    "before accepting its rules",
  );
  await set({ enabled: false });
  await discord.waitForIdle();
  expect(guild.features.includes(gate)).toBe(false);
  alice.post(general, { content: "hi" });
});

it("changes a rules version with the rules, and not with the description", async () => {
  // Arrange
  const { set } = await rulesBot();
  const first = await set({ form_fields: [TERMS] });
  await new Promise((resolve) => setTimeout(resolve, 5));

  // Act
  const same = await set({ form_fields: [TERMS], description: "Read it." });
  const other = await set({ form_fields: [{ ...TERMS, required: undefined }] });

  // Assert
  expect([same.version, same.description]).toEqual([first.version, "Read it."]);
  expect(other.version).not.toBe(first.version);
  expect(other.form_fields[0]?.required).toBe(false);
});

it("refuses rules Discord won't take, and a bot without Manage Server", async () => {
  // Arrange
  const { set } = await rulesBot();
  const lone = await rulesBot(Permission.ViewChannel);
  const errorsOf = (fields: object) =>
    set({ form_fields: [{ ...TERMS, ...fields }] }).then(
      () => "taken",
      (error: DiscordAPIError) =>
        (error.rawError as { errors?: unknown }).errors,
    );
  const nested = (code: string, message: string) => ({
    _errors: [{ _errors: [{ code, message }] }],
  });

  // Act
  const answers = [
    await errorsOf({ label: undefined }),
    await errorsOf({ values: [] }),
    await errorsOf({ values: ["a".repeat(301)] }),
    await errorsOf({ field_type: "NOPE" }),
  ];

  // Assert
  expect(answers).toEqual([
    {
      form_fields: {
        label: nested("BASE_TYPE_REQUIRED", "This field is required"),
      },
    },
    {
      form_fields: {
        values: nested(
          "BASE_TYPE_BAD_LENGTH",
          "Must be between 1 and 16 in length.",
        ),
      },
    },
    {
      form_fields: {
        values: {
          _errors: [
            {
              0: {
                _errors: [
                  {
                    code: "BASE_TYPE_MAX_LENGTH",
                    message: "Must be 300 or fewer in length.",
                  },
                ],
              },
            },
          ],
        },
      },
    },
    {
      form_fields: {
        _errors: [
          {
            code: "MEMBER_VERIFICATION_INVALID_FIELD_TYPE",
            message: "Invalid form field type NOPE.",
          },
        ],
      },
    },
  ]);
  await expect(lone.set({ enabled: true })).rejects.toMatchObject({
    code: 50013,
  });
});
