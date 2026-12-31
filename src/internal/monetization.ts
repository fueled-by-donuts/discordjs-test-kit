import {
  ButtonStyle,
  EntitlementType,
  GatewayDispatchEvents,
  SKUFlags,
  SKUType,
  SubscriptionStatus,
  type APIApplicationRoleConnectionMetadata,
  type APIEntitlement,
  type APISubscription,
  type APIUser,
} from "discord-api-types/v10";
import { formError, limitProblems, type Problem } from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { respond, type RestHandler } from "./rest.js";
import { snowflake } from "./snowflake.js";
import type { DiscordState, GuildRecord } from "./state.js";

// SKUs, entitlements, subscriptions and linked-role metadata. Sources: Discord's resources/sku,
// resources/entitlement, resources/subscription, resources/application-role-connection-metadata,
// monetization/implementing-app-subscriptions and monetization/implementing-one-time-purchases.
//
// Contract run 45916336139, on an app without SKUs, got [] for both lists, 404 10029 for an unknown
// entitlement (get, delete and consume), 400 10027 for a test entitlement to an unknown SKU and 404
// 10027 for an unknown SKU's subscriptions. Another app's id answers 404 10002, as for commands (test
// guild, 2026-12-29). The contract app sells nothing, so everything about a purchase comes from those
// pages and is inferred, not checked against Discord.

export type SkuKind =
  | "server subscription"
  | "member subscription"
  | "one-time purchase"
  | "consumable";

export interface SkuRecord {
  id: string;
  name: string;
  kind: SkuKind;
}

/** What the docs' examples hold beyond discord-api-types. */
export interface EntitlementRecord extends APIEntitlement {
  promotion_id: null;
  gift_code_flags: number;
  subscription_id?: string;
}

/** A subscription and whom it's for: a server, or the buyer. */
export interface SubscriptionRecord extends APISubscription {
  guildId: string | undefined;
}

/** The entitlement of a test: made by the bot, valid until deleted. */
const isTest = (entitlement: APIEntitlement) =>
  entitlement.type === EntitlementType.TestModePurchase;

const isOver = ({ ends_at }: APIEntitlement) =>
  !!ends_at && Date.parse(ends_at) <= Date.now();

/** "Durable" and "Consumable" are bought once; the others renew. */
const recurs = ({ kind }: SkuRecord) => kind.endsWith("subscription");

export function createSku(state: DiscordState, name: string, kind: SkuKind) {
  const sku: SkuRecord = { id: snowflake(), name, kind };
  state.skus.set(sku.id, sku);
  return sku;
}

// resources/sku#sku-object: the example's fields. "You will see two SKUs for your subscription
// offering": a type 6 group, first, and the type 5 one a bot uses. The order is the example's.
function skuPayloads(state: DiscordState, sku: SkuRecord) {
  const payload = (id: string, type: SKUType) => ({
    id,
    type,
    dependent_sku_id: null,
    application_id: state.applicationId,
    manifest_labels: null,
    access_type: 1,
    name: sku.name,
    features: [],
    release_date: null,
    premium: false,
    slug: sku.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    flags:
      sku.kind === "server subscription"
        ? SKUFlags.Available | SKUFlags.GuildSubscription
        : sku.kind === "member subscription"
          ? SKUFlags.Available | SKUFlags.UserSubscription
          : SKUFlags.Available,
    show_age_gate: false,
  });
  if (recurs(sku))
    return [
      payload(String(BigInt(sku.id) - 1n), SKUType.SubscriptionGroup),
      payload(sku.id, SKUType.Subscription),
    ];
  return [
    payload(
      sku.id,
      sku.kind === "consumable" ? SKUType.Consumable : SKUType.Durable,
    ),
  ];
}

/**
 * What an interaction carries: "initiated from the entitled user or users in a guild (for guild
 * subscriptions)". That an ended or consumed one is left out is inferred, not checked.
 */
export const entitlementsFor = (
  state: DiscordState,
  userId: string,
  guildId: string | undefined,
) =>
  [...state.entitlements.values()].filter(
    (one) =>
      !isOver(one) &&
      !one.consumed &&
      (one.guild_id ? one.guild_id === guildId : one.user_id === userId),
  );

// Neither kind of event carries a guild_id at the top for sharding: "subscription and entitlement
// events" go to shard 0 (events/gateway#sharding). No intent is listed for them.
const announce = (mock: DiscordMock, event: string, payload: object) =>
  mock.gateway.dispatch(event, { ...payload });

const shownSubscription = ({
  guildId: _,
  ...subscription
}: SubscriptionRecord) => subscription;

/**
 * The premium buttons whose SKU isn't the app's (test guild, 2026-12-29). When the test sells nothing,
 * they're let through: a bot may send one in a test that isn't about it.
 */
export function premiumProblems(
  state: DiscordState,
  components: unknown,
): Problem[] {
  if (!state.skus.size) return [];
  const found: Problem[] = [];
  const look = (value: unknown, path: Problem["path"]) => {
    if (Array.isArray(value))
      return value.forEach((one, i) => look(one, [...path, i]));
    if (!value || typeof value !== "object") return;
    const {
      style,
      sku_id,
      accessory,
      components: inside,
    } = value as {
      style?: unknown;
      sku_id?: unknown;
      accessory?: unknown;
      components?: unknown;
    };
    if (
      Number(style) === ButtonStyle.Premium &&
      sku_id != null &&
      !state.skus.has(String(sku_id))
    )
      found.push({
        path: [...path, "sku_id"],
        code: "BUTTON_COMPONENT_INVALID_SKU_UNAVAILABLE",
        message: "The SKU does not exist or is unpublished",
      });
    look(inside, [...path, "components"]);
    look(accessory, [...path, "accessory"]);
  };
  look(components, ["components"]);
  return found;
}

function grant(
  mock: DiscordMock,
  sku: SkuRecord,
  given: Pick<EntitlementRecord, "type" | "starts_at"> &
    Partial<EntitlementRecord>,
) {
  const entitlement: EntitlementRecord = {
    id: snowflake(),
    sku_id: sku.id,
    application_id: mock.state.applicationId,
    promotion_id: null,
    deleted: false,
    gift_code_flags: 0,
    consumed: false,
    ends_at: null,
    ...given,
  };
  mock.state.entitlements.set(entitlement.id, entitlement);
  announce(mock, GatewayDispatchEvents.EntitlementCreate, entitlement);
  return entitlement;
}

/** A month after `from`, as in the docs' subscription example. */
function nextMonth(from: string) {
  const date = new Date(from);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString();
}

const running = (mock: DiscordMock, sku: SkuRecord, for_: Holder) =>
  [...mock.state.subscriptions.values()].find(
    (one) =>
      one.sku_ids.includes(sku.id) &&
      one.status !== SubscriptionStatus.Inactive &&
      (sku.kind === "server subscription"
        ? one.guildId === for_.guild.id
        : one.user_id === for_.user.id),
  );

interface Holder {
  user: APIUser;
  guild: GuildRecord;
}

/**
 * `user` buys `sku` in the Discord app. A subscription: SUBSCRIPTION_CREATE, inactive while "an
 * entitlement has not yet been granted", ENTITLEMENT_CREATE, then SUBSCRIPTION_UPDATE with
 * `entitlement_ids` and `status` active (implementing-app-subscriptions, "Supporting Subscriptions").
 * Its entitlement's `ends_at` is null until it ends. A one-time purchase: ENTITLEMENT_CREATE alone.
 */
export function buy(mock: DiscordMock, sku: SkuRecord, who: Holder) {
  const { user, guild } = who;
  const now = new Date().toISOString();
  if (!recurs(sku)) {
    const owned = [...mock.state.entitlements.values()].some(
      (one) =>
        one.sku_id === sku.id && one.user_id === user.id && !one.consumed,
    );
    if (owned)
      throw new Error(
        sku.kind === "consumable"
          ? `discordjs-test-kit: ${user.username} can't buy "${sku.name}" again until the bot consumes the last one, with entitlement.consume()`
          : `discordjs-test-kit: ${user.username} already owns "${sku.name}"`,
      );
    grant(mock, sku, {
      type: EntitlementType.Purchase,
      user_id: user.id,
      starts_at: now,
    });
    return;
  }
  if (running(mock, sku, who))
    throw new Error(
      `discordjs-test-kit: ${sku.kind === "server subscription" ? guild.name : user.username} already has "${sku.name}"`,
    );
  const guildId = sku.kind === "server subscription" ? guild.id : undefined;
  const subscription: SubscriptionRecord = {
    id: snowflake(),
    user_id: user.id,
    sku_ids: [sku.id],
    entitlement_ids: [],
    renewal_sku_ids: null,
    current_period_start: now,
    current_period_end: nextMonth(now),
    status: SubscriptionStatus.Inactive,
    canceled_at: null,
    guildId,
  };
  mock.state.subscriptions.set(subscription.id, subscription);
  announce(
    mock,
    GatewayDispatchEvents.SubscriptionCreate,
    shownSubscription(subscription),
  );
  const entitlement = grant(mock, sku, {
    type: EntitlementType.ApplicationSubscription,
    user_id: user.id,
    ...(guildId ? { guild_id: guildId } : {}),
    starts_at: now,
    subscription_id: subscription.id,
  });
  subscription.entitlement_ids = [entitlement.id];
  subscription.status = SubscriptionStatus.Active;
  updateSubscription(mock, subscription);
}

const updateSubscription = (
  mock: DiscordMock,
  subscription: SubscriptionRecord,
) =>
  announce(
    mock,
    GatewayDispatchEvents.SubscriptionUpdate,
    shownSubscription(subscription),
  );

function requireRunning(mock: DiscordMock, sku: SkuRecord, who: Holder) {
  const found = running(mock, sku, who);
  if (found) return found;
  throw new Error(
    `discordjs-test-kit: ${who.user.username} has no subscription to "${sku.name}"`,
  );
}

/**
 * The buyer cancels: `status` ending and `canceled_at`. "The user's subscription and entitlement are
 * still valid until the subscription `current_period_end` is reached", and no entitlement event is sent.
 */
export function cancelSubscription(
  mock: DiscordMock,
  sku: SkuRecord,
  who: Holder,
) {
  const subscription = requireRunning(mock, sku, who);
  if (subscription.user_id !== who.user.id)
    throw new Error(
      `discordjs-test-kit: ${who.user.username} can't cancel "${sku.name}": someone else bought it`,
    );
  if (subscription.status === SubscriptionStatus.Ending)
    throw new Error(
      `discordjs-test-kit: ${who.user.username} already canceled "${sku.name}"`,
    );
  subscription.status = SubscriptionStatus.Ending;
  subscription.canceled_at = new Date().toISOString();
  updateSubscription(mock, subscription);
}

/**
 * The subscription ends: ENTITLEMENT_UPDATE "when the current entitlement ends. `ends_at` gets updated
 * with a timestamp", then SUBSCRIPTION_UPDATE inactive, "processed asynchronously".
 */
export const endSubscription = (
  mock: DiscordMock,
  sku: SkuRecord,
  who: Holder,
) => end(mock, requireRunning(mock, sku, who));

function end(mock: DiscordMock, subscription: SubscriptionRecord) {
  const now = new Date().toISOString();
  for (const id of subscription.entitlement_ids) {
    const entitlement = mock.state.entitlements.get(id);
    if (!entitlement) continue;
    entitlement.ends_at = now;
    announce(mock, GatewayDispatchEvents.EntitlementUpdate, entitlement);
  }
  subscription.status = SubscriptionStatus.Inactive;
  updateSubscription(mock, subscription);
}

/** The running subscription whose period ends first, by `until`. */
export const nextPeriodEnd = (state: DiscordState, until: number) =>
  [...state.subscriptions.values()]
    .filter(
      (one) =>
        one.status !== SubscriptionStatus.Inactive &&
        Date.parse(one.current_period_end) <= until,
    )
    .sort((a, b) =>
      a.current_period_end.localeCompare(b.current_period_end),
    )[0];

/** Its period is over: a canceled one ends, and any other renews, with "`current_period_start`, `current_period_end` timestamps updated". */
export function closePeriod(
  mock: DiscordMock,
  subscription: SubscriptionRecord,
) {
  if (subscription.status === SubscriptionStatus.Ending)
    return end(mock, subscription);
  subscription.current_period_start = subscription.current_period_end;
  subscription.current_period_end = nextMonth(
    subscription.current_period_start,
  );
  updateSubscription(mock, subscription);
}

function revoke(mock: DiscordMock, entitlement: EntitlementRecord) {
  entitlement.deleted = true;
  mock.state.entitlements.delete(entitlement.id);
  mock.state.deletedEntitlements.set(entitlement.id, entitlement);
  announce(mock, GatewayDispatchEvents.EntitlementDelete, entitlement);
}

/**
 * Discord refunds the purchase: ENTITLEMENT_DELETE, and "a refund or chargeback during the current
 * period would make the subscription `INACTIVE`".
 */
export function refund(mock: DiscordMock, sku: SkuRecord, who: Holder) {
  const entitlement = [...mock.state.entitlements.values()].findLast(
    (one) =>
      one.sku_id === sku.id &&
      !isTest(one) &&
      (one.guild_id
        ? one.guild_id === who.guild.id
        : one.user_id === who.user.id),
  );
  if (!entitlement)
    throw new Error(
      `discordjs-test-kit: ${who.user.username} hasn't bought "${sku.name}"`,
    );
  revoke(mock, entitlement);
  const subscription = [...mock.state.subscriptions.values()].find((one) =>
    one.entitlement_ids.includes(entitlement.id),
  );
  if (!subscription || subscription.status === SubscriptionStatus.Inactive)
    return;
  subscription.status = SubscriptionStatus.Inactive;
  updateSubscription(mock, subscription);
}

const MAX_RECORDS = 5;
const KEY = /^[a-z0-9_]{1,50}$/;

export function registerMonetizationRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  const unknownEntitlement = () =>
    respond.error(404, 10029, "Unknown Entitlement");
  const unknownSku = (status: number) =>
    respond.error(status, 10027, "Unknown SKU");

  rest.route(
    "GET",
    "/applications/:appId/skus",
    authed(() =>
      respond.json(
        [...state.skus.values()].flatMap((sku) => skuPayloads(state, sku)),
      ),
    ),
  );

  /**
   * The page of `all` a list asks for, by `before`, `after` and `limit`. Discord's docs give no order:
   * oldest first, as `after` reads, and the newest before `before`, are inferred.
   */
  const page = <T extends { id: string }>(
    all: T[],
    query: URLSearchParams,
    fallback: number,
  ) => {
    const limit = Number(query.get("limit") ?? fallback);
    const before = query.get("before");
    const after = query.get("after");
    const kept = all.filter(
      ({ id }) =>
        (!before || BigInt(id) < BigInt(before)) &&
        (!after || BigInt(id) > BigInt(after)),
    );
    return before && !after ? kept.slice(-limit) : kept.slice(0, limit);
  };
  const badLimit = (query: URLSearchParams) =>
    formError(limitProblems(query, 100));

  // List Entitlements: "active and expired". `exclude_deleted` defaults to true, `exclude_ended` to false.
  rest.route(
    "GET",
    "/applications/:appId/entitlements",
    authed(({ query }) => {
      const bad = badLimit(query);
      if (bad) return bad;
      const skus = query.get("sku_ids")?.split(",");
      const deleted =
        query.get("exclude_deleted") === "false"
          ? state.deletedEntitlements.values()
          : [];
      const listed = [...state.entitlements.values(), ...deleted]
        .filter(
          (one) =>
            (!skus || skus.includes(one.sku_id)) &&
            (!query.has("user_id") || one.user_id === query.get("user_id")) &&
            (!query.has("guild_id") ||
              one.guild_id === query.get("guild_id")) &&
            !(query.get("exclude_ended") === "true" && isOver(one)),
        )
        .sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)));
      return respond.json(page(listed, query, 100));
    }),
  );

  // Create Test Entitlement: `owner_type` 1 is a guild, 2 a user. "It will not contain
  // `subscription_id`, `starts_at`, or `ends_at`". Discord "will act as though that user or guild has
  // entitlement", so the event goes out as for a purchase; inferred, not checked.
  rest.route(
    "POST",
    "/applications/:appId/entitlements",
    authed((req) => {
      const body = (req.body ?? {}) as {
        sku_id?: string;
        owner_id?: string;
        owner_type?: number;
      };
      const sku = state.skus.get(body.sku_id ?? "");
      if (!sku) return unknownSku(400);
      if (!recurs(sku))
        return rest.gap("a test entitlement to a one-time purchase");
      const forGuild = body.owner_type === 1;
      if (forGuild !== (sku.kind === "server subscription"))
        return rest.gap(
          `a test entitlement to a ${sku.kind} for a ${forGuild ? "server" : "member"}`,
        );
      const owner = body.owner_id ?? "";
      if (!(forGuild ? state.guilds : state.users).has(owner))
        return rest.gap("a test entitlement for an unknown owner");
      const {
        starts_at: _s,
        ends_at: _e,
        ...partial
      } = grant(mock, sku, {
        type: EntitlementType.TestModePurchase,
        ...(forGuild ? { guild_id: owner } : { user_id: owner }),
        starts_at: null,
      });
      return respond.json(partial);
    }),
  );

  rest.route(
    "GET",
    "/applications/:appId/entitlements/:entitlementId",
    authed((req) => {
      const found = state.entitlements.get(req.params.entitlementId!);
      return found ? respond.json(found) : unknownEntitlement();
    }),
  );

  // "You can only delete entitlements created using the create entitlement endpoint". What Discord
  // answers for a purchase is unchecked.
  rest.route(
    "DELETE",
    "/applications/:appId/entitlements/:entitlementId",
    authed((req) => {
      const found = state.entitlements.get(req.params.entitlementId!);
      if (!found) return unknownEntitlement();
      if (!isTest(found))
        return rest.gap("deleting an entitlement somebody paid for");
      revoke(mock, found);
      return respond.noContent();
    }),
  );

  // Consume an Entitlement: "For One-Time Purchase consumable SKUs". No event is documented for it,
  // so none is sent.
  rest.route(
    "POST",
    "/applications/:appId/entitlements/:entitlementId/consume",
    authed((req) => {
      const found = state.entitlements.get(req.params.entitlementId!);
      if (!found) return unknownEntitlement();
      if (state.skus.get(found.sku_id)?.kind !== "consumable")
        return rest.gap("consuming an entitlement that isn't a consumable");
      if (found.consumed)
        return rest.gap("consuming an entitlement a second time");
      found.consumed = true;
      return respond.noContent();
    }),
  );

  // List SKU Subscriptions: "Returns all subscriptions containing the SKU, filtered by user".
  // `user_id` is "Required except for OAuth queries".
  const subscriptionsTo = (skuId: string) =>
    [...state.subscriptions.values()].filter((one) =>
      one.sku_ids.includes(skuId),
    );
  rest.route(
    "GET",
    "/skus/:skuId/subscriptions",
    authed(({ params, query }) => {
      if (!state.skus.has(params.skuId!)) return unknownSku(404);
      if (!query.has("user_id"))
        return rest.gap("listing subscriptions without a user_id");
      const bad = badLimit(query);
      if (bad) return bad;
      return respond.json(
        page(
          subscriptionsTo(params.skuId!).filter(
            (one) => one.user_id === query.get("user_id"),
          ),
          query,
          50,
        ).map(shownSubscription),
      );
    }),
  );
  rest.route(
    "GET",
    "/skus/:skuId/subscriptions/:subscriptionId",
    authed(({ params }) => {
      if (!state.skus.has(params.skuId!)) return unknownSku(404);
      const found = subscriptionsTo(params.skuId!).find(
        (one) => one.id === params.subscriptionId,
      );
      return found
        ? respond.json(shownSubscription(found))
        : rest.gap("an unknown subscription");
    }),
  );

  // "An application can have a maximum of 5 metadata records"; key "a-z, 0-9, or _ characters;
  // 1-50 characters", name 1-100, description 1-200, type 1 to 8. The update "updates and returns"
  // the list. The test guild answered 50035 for a key outside that (2026-12-29); for the rest it's inferred.
  rest.route(
    "GET",
    "/applications/:appId/role-connections/metadata",
    authed(() => respond.json(state.applicationRoleConnectionMetadata)),
  );
  rest.route(
    "PUT",
    "/applications/:appId/role-connections/metadata",
    authed((req) => {
      const records = req.body as APIApplicationRoleConnectionMetadata[];
      const length = (value: unknown, max: number) =>
        typeof value === "string" && value.length >= 1 && value.length <= max;
      if (
        !Array.isArray(records) ||
        records.length > MAX_RECORDS ||
        records.some(
          (r) =>
            typeof r.key !== "string" ||
            !length(r.name, 100) ||
            !length(r.description, 200) ||
            !Number.isInteger(r.type) ||
            r.type < 1 ||
            r.type > 8,
        )
      )
        return respond.invalidFormBody();
      const badKeys = formError(
        records.flatMap(({ key }, i) =>
          KEY.test(key)
            ? []
            : [
                {
                  path: [i, "key"],
                  code: "STRING_TYPE_REGEX",
                  message: "String value did not match validation regex.",
                },
              ],
        ),
      );
      if (badKeys) return badKeys;
      state.applicationRoleConnectionMetadata = [...records];
      return respond.json(state.applicationRoleConnectionMetadata);
    }),
  );
}
