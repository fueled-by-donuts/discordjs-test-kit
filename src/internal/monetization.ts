import type { APIApplicationRoleConnectionMetadata } from "discord-api-types/v10";
import { formError } from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { respond, type RestHandler } from "./rest.js";

// SKUs, entitlements, subscriptions and linked-role metadata. Sources: Discord's resources/sku,
// resources/entitlement, resources/subscription and
// resources/application-role-connection-metadata. The World has no SKUs, so it has no
// entitlements or subscriptions either: the lists are empty and every id is unknown. Contract run
// 45916336139 got [] for both lists, 404 10029 for an unknown entitlement (get, delete and
// consume), 400 10027 for a test entitlement to an unknown SKU and 404 10027 for an unknown SKU's
// subscriptions. Another app's id answers 404 10002, as for commands (test guild, 2026-12-29).

const MAX_RECORDS = 5;
const KEY = /^[a-z0-9_]{1,50}$/;

export function registerMonetizationRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;
  const unknownEntitlement = () =>
    respond.error(404, 10029, "Unknown Entitlement");

  rest.route(
    "GET",
    "/applications/:appId/skus",
    authed(() => respond.json([])),
  );
  rest.route(
    "GET",
    "/applications/:appId/entitlements",
    authed(() => respond.json([])),
  );
  rest.route(
    "POST",
    "/applications/:appId/entitlements",
    authed(() => respond.error(400, 10027, "Unknown SKU")),
  );
  for (const [method, path] of [
    ["GET", "/applications/:appId/entitlements/:entitlementId"],
    ["DELETE", "/applications/:appId/entitlements/:entitlementId"],
    ["POST", "/applications/:appId/entitlements/:entitlementId/consume"],
  ] as const)
    rest.route(method, path, authed(unknownEntitlement));
  for (const path of [
    "/skus/:skuId/subscriptions",
    "/skus/:skuId/subscriptions/:subscriptionId",
  ])
    rest.route(
      "GET",
      path,
      authed(() => respond.error(404, 10027, "Unknown SKU")),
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
