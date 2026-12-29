import {
  ChannelType,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  GuildScheduledEventStatus,
  Routes,
} from "discord.js";
import { afterAll, expect, it } from "vitest";
import {
  runAdminEdgeScenarios,
  runEdgeScenarios,
} from "../contract/edge-scenarios.js";
import edges from "../contract/edges.json" with { type: "json" };
import {
  ADMIN_INTENTS,
  ADMIN_INVITE_PERMISSIONS,
  mockTarget,
  type Target,
} from "../contract/targets.js";
import { Permission } from "../src/internal/payloads.js";

// contract/edges.json holds what Discord answered to these requests on the test guild; the Contract run
// checks it still does. Here the same stock Client sends them to the kit.

const targets: Target[] = [];
afterAll(() => Promise.all(targets.map((target) => target.close())));

it.concurrent("answers a bot's bad requests and refusals as Discord does", async () => {
  const target = await mockTarget();
  targets.push(target);
  expect(await runEdgeScenarios(target)).toEqual(edges.bot);
}, 30_000);

it.concurrent("answers a moderation bot's bad requests and refusals as Discord does", async () => {
  const target = await mockTarget(ADMIN_INVITE_PERMISSIONS, ADMIN_INTENTS);
  targets.push(target);
  expect(await runAdminEdgeScenarios(target)).toEqual(edges.admin);
}, 30_000);

it("refuses what's next to the recorded requests without changing anything", async () => {
  const target = await mockTarget(
    ADMIN_INVITE_PERMISSIONS | Permission.ManageEvents,
  );
  targets.push(target);
  const { client } = target;
  const guild = client.guilds.cache.get(target.guildId)!;
  const refused = (request: Promise<unknown>, why: RegExp) =>
    expect(request).rejects.toThrow(why);
  const route = Routes.guildScheduledEvents(guild.id);
  const voice = await guild.channels.create({
    name: "Voice",
    type: ChannelType.GuildVoice,
  });
  const event = await guild.scheduledEvents.create({
    name: "Raid",
    channel: voice,
    entityType: GuildScheduledEventEntityType.Voice,
    privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
    scheduledStartTime: Date.now() + 3_600_000,
  });
  const edit = (body: object) =>
    client.rest.patch(`${route}/${event.id}`, { body });

  // A status sent as text, and a place without saying where.
  await refused(edit({ status: "3" }), /INVALID_COMPLETE/);
  await refused(
    edit({
      entity_type: 3,
      channel_id: null,
      scheduled_end_time: new Date(Date.now() + 7_200_000).toISOString(),
    }),
    /entity_metadata\[BASE_TYPE_REQUIRED\]/,
  );
  await refused(edit({ scheduled_start_time: "x 5" }), /DATE_TIME_TYPE_PARSE/);
  expect((await event.fetch()).status).toBe(
    GuildScheduledEventStatus.Scheduled,
  );

  await refused(
    client.rest.post(Routes.guildChannels(guild.id), {
      body: { name: "x", parent_id: 123 },
    }),
    /CHANNEL_PARENT_INVALID/,
  );
  await refused(
    client.rest.patch(Routes.guildMember(guild.id, client.user!.id), {
      body: { mute: null },
    }),
    /not connected to voice/,
  );
  await refused(
    client.rest.post(Routes.guildAutoModerationRules(guild.id), {
      body: {
        name: "x",
        event_type: "MessageSend",
        trigger_type: 1,
        trigger_metadata: { keyword_filter: ["x"] },
        actions: [{ type: "BlockMessage" }],
      },
    }),
    /ENUM_TYPE_COERCE/,
  );
});

it("checks Manage Channels before looking for the channels to move", async () => {
  const target = await mockTarget(0n);
  targets.push(target);
  const { client } = target;
  const guild = client.guilds.cache.get(target.guildId)!;
  await expect(
    client.rest.patch(Routes.guildChannels(guild.id), {
      body: [{ id: "1234567890123456789", position: 1 }],
    }),
  ).rejects.toThrow(/Missing Permissions/);
});
