import {
  ChannelType,
  GatewayDispatchEvents,
  GatewayIntentBits,
  GuildOnboardingMode,
  type APIGuildOnboardingPrompt,
  type APIGuildWelcomeScreen,
} from "discord-api-types/v10";
import { applicationFlags } from "./gateway.js";
import {
  dateProblems,
  formError,
  type Problem,
  REQUIRED,
  badLength,
  tooLong,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import {
  computePermissions,
  guildUpdatePayload,
  Permission,
} from "./payloads.js";
import { respond, type RestHandler, type RestRequest } from "./rest.js";
import { isoDate } from "./scheduled-events.js";
import { snowflake } from "./snowflake.js";
import type { GuildRecord } from "./state.js";

// Guild settings a bot reads or changes: the welcome screen, onboarding, the vanity invite,
// integrations, member verification, AutoMod incident actions and the widget image. Sources:
// docs.discord.food/resources/guild, /resources/integration and /resources/auto-moderation, and
// Discord's resources/guild. The World has no vanity invites and no integrations but its bots'.
// The test guild isn't a Community server, so what's said of one comes from the docs, not checked.
// Each answer without Manage Server is what contract run 45916336139 got on a guild like that.

/** What a bot sends of a prompt: its options name an emoji by `emoji_id` and `emoji_name`. */
type SentPrompt = Partial<Omit<APIGuildOnboardingPrompt, "options">> & {
  options?: (Partial<APIGuildOnboardingPrompt["options"][number]> & {
    emoji_id?: string | null;
    emoji_name?: string | null;
    emoji_animated?: boolean;
  })[];
};

const DAY = 86_400_000;

/** A pause Discord won't take: over, or more than 24 hours away (test guild, 2026-12-30). */
function pauseProblems(field: string, value: unknown): Problem[] {
  const unread = dateProblems([field], value);
  if (value == null || unread.length) return unread;
  const what = field === "dms_disabled_until" ? "DMS" : "INVITES";
  const name = what === "DMS" ? "DMs" : "Invites";
  const left = Date.parse(String(value)) - Date.now();
  if (left > DAY)
    return [
      {
        path: [field],
        code: `INVALID_${what}_DISABLED_UNTIL_TIME_TOO_FAR`,
        message: `${name} disabled ${what === "DMS" ? "until " : ""}time cannot exceed 24 hours into the future`,
      },
    ];
  return left > 0
    ? []
    : [
        {
          path: [field],
          code: `INVALID_${what}_DISABLED_UNTIL_TIME`,
          message: `${name} disabled until time must be in the future`,
        },
      ];
}

export function registerGuildSettingsRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  const unknownGuild = () => respond.error(404, 10004, "Unknown Guild");
  const guildOf = (req: RestRequest) => state.guilds.get(req.params.guildId!);
  const managesGuild = (req: RestRequest) =>
    (computePermissions(state, guildOf(req)!, state.bot.id) &
      Permission.ManageGuild) !==
    0n;
  /** Refused without Manage Server (50013), a Gap with it. */
  const needsManageGuild = (what: string) =>
    authed((req) => {
      if (!guildOf(req)) return unknownGuild();
      if (!managesGuild(req)) return respond.missingPermissions();
      return rest.gap(`${what} with Manage Server`);
    });

  const announce = (guild: GuildRecord) =>
    mock.gateway.dispatch(
      GatewayDispatchEvents.GuildUpdate,
      guildUpdatePayload(guild),
      GatewayIntentBits.Guilds,
    );
  const inGuild = (guild: GuildRecord, channelIds: string[]) =>
    channelIds.every((id) => guild.channelIds.includes(id));

  // Get Guild Welcome Screen: "Requires the MANAGE_GUILD permission if the welcome screen is not
  // yet enabled". The test guild answered 404 10069 with it as without it (2026-12-29).
  rest.route(
    "GET",
    "/guilds/:guildId/welcome-screen",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (!guild.welcomeScreen)
        return respond.error(404, 10069, "Unknown Guild Welcome Screen");
      const { enabled, ...screen } = guild.welcomeScreen;
      return enabled || managesGuild(req)
        ? respond.json(screen)
        : respond.missingPermissions();
    }),
  );
  // Modify Guild Welcome Screen. On a server that isn't a Community: 403 50001 whatever the body, with
  // Manage Server (test guild, 2026-12-30). "May fire a Guild Update": when it's switched on or off,
  // which is a guild feature (inferred).
  rest.route(
    "PATCH",
    "/guilds/:guildId/welcome-screen",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (!managesGuild(req)) return respond.missingPermissions();
      if (!guild.community) return respond.missingAccess();
      const body = (req.body ?? {}) as Partial<APIGuildWelcomeScreen> & {
        enabled?: boolean | null;
      };
      const channels = body.welcome_channels ?? undefined;
      const invalid = formError([
        ...tooLong(["description"], body.description, 140),
        ...tooLong(["welcome_channels"], channels, 5),
        ...(channels ?? []).flatMap((c, i) =>
          badLength(
            ["welcome_channels", i, "description"],
            c.description,
            1,
            50,
          ),
        ),
      ]);
      if (invalid) return invalid;
      if (
        channels &&
        !inGuild(
          guild,
          channels.map((c) => c.channel_id),
        )
      )
        return rest.gap("a welcome screen channel the server doesn't have");
      const before = guild.welcomeScreen;
      guild.welcomeScreen = {
        enabled: body.enabled ?? before?.enabled ?? false,
        description:
          body.description === undefined
            ? (before?.description ?? null)
            : body.description,
        welcome_channels:
          channels?.map((c) => ({
            channel_id: c.channel_id,
            description: c.description,
            emoji_id: c.emoji_id ?? null,
            emoji_name: c.emoji_name ?? null,
          })) ??
          before?.welcome_channels ??
          [],
      };
      const { enabled, ...screen } = guild.welcomeScreen;
      if (enabled !== (before?.enabled ?? false)) announce(guild);
      return respond.json(screen);
    }),
  );

  // Get Guild Onboarding: docs.discord.food says a disabled onboarding needs MANAGE_GUILD, but the
  // contract run got 200 and this object without it.
  rest.route(
    "GET",
    "/guilds/:guildId/onboarding",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      return respond.json({
        guild_id: guild.id,
        ...guild.onboarding,
        below_requirements: false,
        responses: [],
        onboarding_prompts_seen: {},
        onboarding_responses_seen: {},
      });
    }),
  );
  // Modify Guild Onboarding: when enabled, "there must be at least 7 Default Channels and at least 5
  // of them must allow sending messages to the @everyone role"; the advanced mode counts the channels
  // of the prompts too. The error is Discord's code table's, its 400 inferred.
  const meetsRequirements = (
    guild: GuildRecord,
    { mode, prompts, default_channel_ids }: GuildRecord["onboarding"],
  ) => {
    const channels = new Set([
      ...default_channel_ids,
      ...(mode === GuildOnboardingMode.OnboardingAdvanced
        ? prompts.flatMap((p) => p.options.flatMap((o) => o.channel_ids))
        : []),
    ]);
    const open = [...channels].filter((id) => {
      const channel = state.requireChannel(id);
      const everyone = BigInt(guild.roles.get(guild.id)!.permissions);
      const overwrite =
        "permission_overwrites" in channel
          ? channel.permission_overwrites?.find((o) => o.id === guild.id)
          : undefined;
      const held =
        (everyone & ~BigInt(overwrite?.deny ?? 0)) |
        BigInt(overwrite?.allow ?? 0);
      const needed = Permission.ViewChannel | Permission.SendMessages;
      return (
        channel.type !== ChannelType.GuildCategory && (held & needed) === needed
      );
    });
    return channels.size >= 7 && open.length >= 5;
  };
  rest.route(
    "PUT",
    "/guilds/:guildId/onboarding",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      // "Requires the MANAGE_GUILD and MANAGE_ROLES permissions": 50013 with only the first (test
      // guild, 2026-12-30).
      const held = computePermissions(state, guild, state.bot.id);
      const needed = Permission.ManageGuild | Permission.ManageRoles;
      if ((held & needed) !== needed) return respond.missingPermissions();
      if (!guild.community)
        return rest.gap("onboarding in a server that isn't a Community");
      const body = (req.body ?? {}) as {
        prompts?: SentPrompt[];
        default_channel_ids?: string[];
        enabled?: boolean;
        mode?: GuildOnboardingMode;
      };
      const invalid = formError(
        (body.prompts ?? []).flatMap((prompt, i) => [
          ...(prompt.id ? [] : [{ path: ["prompts", i, "id"], ...REQUIRED }]),
          ...(prompt.title
            ? []
            : [{ path: ["prompts", i, "title"], ...REQUIRED }]),
          ...(prompt.options ?? []).flatMap((option, j) =>
            option.title
              ? []
              : [
                  {
                    path: ["prompts", i, "options", j, "title"],
                    ...REQUIRED,
                  },
                ],
          ),
        ]),
      );
      if (invalid) return invalid;
      const options = (body.prompts ?? []).flatMap((p) => p.options ?? []);
      if (
        !inGuild(guild, [
          ...(body.default_channel_ids ?? []),
          ...options.flatMap((o) => o.channel_ids ?? []),
        ]) ||
        !options.every((o) =>
          (o.role_ids ?? []).every((id) => guild.roles.has(id)),
        )
      )
        return rest.gap(
          "onboarding with a channel or role the server doesn't have",
        );
      const before = guild.onboarding;
      const known = new Map(before.prompts.map((p) => [p.id, p]));
      const next = {
        // discord.js's Guild#editOnboarding: "the prompt ids are required even for new ones (which
        // won't be used)".
        prompts:
          body.prompts?.map((prompt) => ({
            id: known.has(prompt.id!) ? prompt.id! : snowflake(),
            type: prompt.type ?? 0,
            title: prompt.title!,
            single_select: prompt.single_select ?? false,
            required: prompt.required ?? false,
            in_onboarding: prompt.in_onboarding ?? false,
            options: (prompt.options ?? []).map((option) => ({
              id:
                known
                  .get(prompt.id!)
                  ?.options.find((old) => old.id === option.id)?.id ??
                snowflake(),
              title: option.title!,
              description: option.description ?? null,
              channel_ids: option.channel_ids ?? [],
              role_ids: option.role_ids ?? [],
              emoji: {
                id: option.emoji_id ?? null,
                name: option.emoji_name ?? null,
                animated: option.emoji_animated ?? false,
              },
            })),
          })) ?? before.prompts,
        default_channel_ids:
          body.default_channel_ids ?? before.default_channel_ids,
        enabled: body.enabled ?? before.enabled,
        mode: body.mode ?? before.mode,
      };
      if (next.enabled && !meetsRequirements(guild, next))
        return respond.error(
          400,
          350_000,
          "Cannot enable onboarding, requirements are not met",
        );
      guild.onboarding = next;
      return respond.json({
        guild_id: guild.id,
        ...next,
        below_requirements: false,
        responses: [],
        onboarding_prompts_seen: {},
        onboarding_responses_seen: {},
      });
    }),
  );

  rest.route(
    "GET",
    "/guilds/:guildId/vanity-url",
    // No World has the vanity feature: 50001 with Manage Server (test guild, 2026-12-29).
    authed((req) => {
      if (!guildOf(req)) return unknownGuild();
      return managesGuild(req)
        ? respond.missingAccess()
        : respond.missingPermissions();
    }),
  );
  /** The bots in `guild`, oldest first, by the id of the integration each came with. */
  const integrations = (guild: GuildRecord) =>
    new Map(
      [...guild.members.values()].flatMap(({ user }) => {
        if (!user.bot) return [];
        const id = guild.integrationIds.get(user.id) ?? snowflake();
        guild.integrationIds.set(user.id, id);
        return [[id, user]];
      }),
    );
  // Get Guild Integrations: one for each bot, in the test guild's shape (2026-12-30). That the owner
  // added them all is inferred.
  rest.route(
    "GET",
    "/guilds/:guildId/integrations",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (!managesGuild(req)) return respond.missingPermissions();
      return respond.json(
        [...integrations(guild)].map(([id, bot]) => {
          const own = bot.id === state.bot.id;
          const flags = own ? applicationFlags(mock.privilegedIntents) : 0;
          return {
            type: "discord",
            name: bot.username,
            account: { id: bot.id, name: bot.username },
            enabled: true,
            id,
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
            user: state.requireUser(guild.ownerId),
          };
        }),
      );
    }),
  );
  // The contract run got 404 10005 without Manage Server: the integration is looked up first. Removing
  // one kicks its bot, which isn't modelled.
  rest.route(
    "DELETE",
    "/guilds/:guildId/integrations/:integrationId",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      return integrations(guild).has(req.params.integrationId!)
        ? rest.gap("the removal of a bot's integration")
        : respond.error(404, 10005, "Unknown Integration");
    }),
  );

  // Get Guild Member Verification on a guild without one: the contract run got 403 with code
  // 10004 "Unknown Guild", for a guild the bot is in.
  rest.route(
    "GET",
    "/guilds/:guildId/member-verification",
    authed((req) =>
      guildOf(req)
        ? respond.error(403, 10004, "Unknown Guild")
        : unknownGuild(),
    ),
  );
  rest.route(
    "PATCH",
    "/guilds/:guildId/member-verification",
    needsManageGuild("a member verification change"),
  );

  // Modify Guild Incident Actions: a pause left out ends, and each change fires a Guild Update (test
  // guild, 2026-12-30).
  rest.route(
    "PUT",
    "/guilds/:guildId/incident-actions",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild) return unknownGuild();
      if (!managesGuild(req)) return respond.missingPermissions();
      const body = (req.body ?? {}) as Record<string, string | null>;
      const invites = body.invites_disabled_until;
      const dms = body.dms_disabled_until;
      const invalid = formError([
        ...pauseProblems("invites_disabled_until", invites),
        ...pauseProblems("dms_disabled_until", dms),
      ]);
      if (invalid) return invalid;
      guild.incidents = {
        invites_disabled_until: isoDate(invites),
        dms_disabled_until: isoDate(dms),
        lockdown_duration_hours: null,
      };
      announce(guild);
      return respond.json(guild.incidents);
    }),
  );

  // Get Guild Widget Image: "The guild must have the widget enabled". The contract run got 404
  // 10004 with it disabled. The PNG itself isn't modelled.
  rest.route(
    "GET",
    "/guilds/:guildId/widget.png",
    authed((req) => {
      const guild = guildOf(req);
      if (!guild || !guild.widget.enabled) return unknownGuild();
      return rest.gap("a widget image");
    }),
  );
}
