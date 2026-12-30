import { once } from "node:events";
import {
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
} from "discord.js";
import { createDiscordMock } from "../src/internal/mock.js";

/** What a scenario needs from either side: raw REST, a guild to work in, and the gateway traffic. */
export interface Target {
  name: "discord" | "mock";
  /** The stock Client that holds the gateway connection. */
  client: Client;
  api: string;
  token: string;
  guildId: string;
  botId: string;
  /** What the bot's roles grant in the guild, @everyone left out. */
  botRolePermissions: bigint;
  /** Every gateway dispatch the bot received, in order. */
  dispatches: { t: string; d: unknown }[];
  /** Sends a gateway payload on the guild's shard, as a bot does to join voice or request members. */
  gatewaySend(payload: { op: number; d: unknown }): void;
  close(): Promise<void>;
}

/** The test guild's @everyone permissions (listRoles, run 45112207562). */
const TEST_GUILD_EVERYONE = "2248473465835073";

/** The permissions the test bot was invited with; the mock bot gets the same through a role. */
export const INVITE_PERMISSIONS = 268561488n;

/**
 * What the second contract bot was asked to be invited with: Manage Channels, Kick, Ban, Manage
 * Server, Mute and Move Members, Manage Webhooks, Moderate Members and Pin Messages, never
 * Administrator so refusals of what's left stay real. The run against Discord copies the bot's
 * actual role permissions instead, so a different invite changes the mock with it.
 */
export const ADMIN_INVITE_PERMISSIONS =
  PermissionFlagsBits.ManageChannels |
  PermissionFlagsBits.KickMembers |
  PermissionFlagsBits.BanMembers |
  PermissionFlagsBits.ManageGuild |
  PermissionFlagsBits.MuteMembers |
  PermissionFlagsBits.MoveMembers |
  PermissionFlagsBits.ManageWebhooks |
  PermissionFlagsBits.ModerateMembers |
  PermissionFlagsBits.PinMessages;

// Beyond what a message bot needs, the intent of every event the scenarios cause, so those
// dispatches are compared too.
const INTENTS = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.MessageContent,
  GatewayIntentBits.GuildMessageReactions,
  GatewayIntentBits.GuildInvites,
  GatewayIntentBits.GuildExpressions,
  GatewayIntentBits.GuildScheduledEvents,
  GatewayIntentBits.GuildVoiceStates,
  GatewayIntentBits.GuildMessageTyping,
  GatewayIntentBits.GuildWebhooks,
  GatewayIntentBits.GuildModeration,
  GatewayIntentBits.AutoModerationConfiguration,
];

/**
 * The second contract bot has no privileged intent enabled in the developer portal, and
 * Discord closes the gateway with 4014 when a bot asks for one it lacks.
 */
export const ADMIN_INTENTS = INTENTS.filter(
  (i) => i !== GatewayIntentBits.MessageContent,
);

async function connect(
  token: string,
  api: string | undefined,
  dispatches: Target["dispatches"],
  intents: GatewayIntentBits[],
) {
  const client = new Client({
    intents,
    ...(api ? { rest: { api } } : {}),
  });
  client.on(Events.Raw, (packet: { t?: string; d: unknown }) => {
    // Raw fires before discord.js handles the packet, and some handlers write live objects into
    // it (InviteCreateAction assigns channel and guild), so keep a copy of what was sent.
    if (packet.t)
      dispatches.push({ t: packet.t, d: structuredClone(packet.d) });
  });
  const ready = once(client, Events.ClientReady);
  await client.login(token);
  await ready;
  return client;
}

export async function discordTarget(
  token: string,
  guildId: string,
  intents = INTENTS,
): Promise<Target> {
  const dispatches: Target["dispatches"] = [];
  const client = await connect(token, undefined, dispatches, intents);
  const guild = await client.guilds.fetch(guildId);
  const me = await guild.members.fetchMe();
  let botRolePermissions = 0n;
  for (const role of me.roles.cache.values())
    if (role.id !== guildId) botRolePermissions |= role.permissions.bitfield;
  return {
    name: "discord",
    client,
    api: "https://discord.com/api/v10",
    token,
    guildId,
    botId: client.user!.id,
    botRolePermissions,
    dispatches,
    gatewaySend: (payload) =>
      client.guilds.cache.get(guildId)?.shard.send(payload),
    close: () => client.destroy(),
  };
}

/**
 * The mock's copy of the test guild. The bot's role grants `botRolePermissions`, and it connects
 * with `intents`: the first contract bot's by default.
 */
export async function mockTarget(
  botRolePermissions: bigint = INVITE_PERMISSIONS,
  intents = INTENTS,
): Promise<Target> {
  const mock = await createDiscordMock();
  const guild = mock.createGuild("contract");
  mock.createTextChannel(guild, "general");
  mock.createRole(guild, "contract-bot", botRolePermissions, [mock.state.bot]);
  // The test guild's @everyone, read from run 45112207562's listRoles: much wider than the
  // kit's least-privilege World (Create Events, Create Expressions, Change Nickname, threads,
  // polls, ...), so the contract world copies it exactly.
  guild.roles.get(guild.id)!.permissions = TEST_GUILD_EVERYONE;
  // Invites were paused on the test guild once (2026-12-30), and Discord keeps the record after they
  // open again.
  guild.incidents = {
    invites_disabled_until: null,
    dms_disabled_until: null,
    lockdown_duration_hours: null,
  };
  const dispatches: Target["dispatches"] = [];
  const client = await connect(mock.token, mock.apiUrl, dispatches, intents);
  return {
    name: "mock",
    client,
    api: `${mock.apiUrl}/v10`,
    token: mock.token,
    guildId: guild.id,
    botId: mock.state.bot.id,
    botRolePermissions,
    dispatches,
    gatewaySend: (payload) =>
      client.guilds.cache.get(guild.id)?.shard.send(payload),
    close: async () => {
      await client.destroy();
      await mock.close();
    },
  };
}
