import {
  GatewayDispatchEvents,
  GatewayIntentBits,
  type APIUser,
} from "discord-api-types/v10";
import { applicationFlags } from "./gateway.js";
import type { DiscordMock } from "./mock.js";
import { snowflake } from "./snowflake.js";
import type { GuildRecord } from "./state.js";

// Guild integrations. The World has none but its bots', each with the integration it came with. Sources:
// docs.discord.food/resources/integration, Discord's events/gateway-events (Integration Create and Delete,
// Guild Integrations Update) and events/gateway (GUILD_INTEGRATIONS).

export function integrationIdOf(guild: GuildRecord, botId: string) {
  const id = guild.integrationIds.get(botId) ?? snowflake();
  guild.integrationIds.set(botId, id);
  return id;
}

/** `bot`'s integration, in the test guild's shape (2026-12-30), without the `user` who added it. */
export function integrationPayload(
  mock: DiscordMock,
  guild: GuildRecord,
  bot: APIUser,
) {
  const { state } = mock;
  const own = bot.id === state.bot.id;
  const flags = own ? applicationFlags(mock.privilegedIntents) : 0;
  return {
    type: "discord",
    name: bot.username,
    account: { id: bot.id, name: bot.username },
    enabled: true,
    id: integrationIdOf(guild, bot.id),
    application: {
      id: bot.id,
      name: bot.username,
      icon: own ? state.applicationIcon : null,
      description: own ? state.applicationDescription : "",
      type: null,
      summary: "",
      is_monetized: false,
      is_verified: false,
      is_discoverable: false,
      flags,
      flags_new: String(flags),
      bot,
    },
    scopes: ["bot", "applications.commands"],
  };
}

const announce = (
  mock: DiscordMock,
  guild: GuildRecord,
  t: string,
  d: object,
) => {
  mock.gateway.dispatch(
    t,
    { ...d, guild_id: guild.id },
    GatewayIntentBits.GuildIntegrations,
  );
  // "Sent when a guild integration is updated", and discord.js's only event for them. That it follows
  // the other one is inferred.
  mock.gateway.dispatch(
    GatewayDispatchEvents.GuildIntegrationsUpdate,
    { guild_id: guild.id },
    GatewayIntentBits.GuildIntegrations,
  );
};

/**
 * Another bot is added: INTEGRATION_CREATE, "with `user` omitted and an additional `guild_id` key". When
 * it goes out relative to GUILD_MEMBER_ADD is inferred, not checked.
 */
export const announceIntegration = (
  mock: DiscordMock,
  guild: GuildRecord,
  bot: APIUser,
) =>
  announce(
    mock,
    guild,
    GatewayDispatchEvents.IntegrationCreate,
    integrationPayload(mock, guild, bot),
  );

/** Another bot leaves, or is kicked or banned: INTEGRATION_DELETE. That it goes with its bot is inferred. */
export function removeIntegration(
  mock: DiscordMock,
  guild: GuildRecord,
  bot: APIUser,
) {
  const id = integrationIdOf(guild, bot.id);
  guild.integrationIds.delete(bot.id);
  announce(mock, guild, GatewayDispatchEvents.IntegrationDelete, {
    id,
    application_id: bot.id,
  });
}
