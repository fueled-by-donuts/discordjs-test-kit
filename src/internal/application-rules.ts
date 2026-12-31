import { OAuth2Scopes } from "discord-api-types/v10";
import {
  ALREADY_THERE,
  isObject,
  NOT_A_MODEL,
  notInEnum,
  tooLong,
  type Fields,
  type Problem,
} from "./limits.js";
import { urlProblem, WEB } from "./urls.js";

// docs.discord.food/resources/application, Modify Current Application: "Up to 5 tags (max 20 characters)",
// and what the app asks for when it's added to a server. Codes and messages are the test guild's
// (2026-12-31).

const SCOPES = new Set<unknown>(Object.values(OAuth2Scopes));

/** The fields Discord can't read. */
export function installProblems({
  tags,
  install_params: params,
  custom_install_url: url,
}: Fields): Problem[] {
  const scopes = isObject(params) ? params.scopes : undefined;
  return [
    ...tooLong(["tags"], tags ?? [], 5),
    ...(Array.isArray(tags) && tags.length <= 5 ? tags : []).flatMap(
      (tag, i) => [
        ...tooLong(["tags", i], tag, 20),
        ...((tags as unknown[]).indexOf(tag) < i
          ? [{ path: ["tags", i], ...ALREADY_THERE }]
          : []),
      ],
    ),
    ...(params == null || isObject(params)
      ? []
      : [{ path: ["install_params"], ...NOT_A_MODEL }]),
    ...(Array.isArray(scopes) && scopes.length === 0
      ? [
          {
            path: ["install_params", "scopes"],
            code: "BASE_TYPE_MIN_LENGTH",
            message: "Must be 1 or more in length.",
          },
        ]
      : []),
    ...(Array.isArray(scopes) ? scopes : []).flatMap((scope, i) =>
      SCOPES.has(scope)
        ? []
        : [notInEnum(["install_params", "scopes", i], scope)],
    ),
    ...(url == null ? [] : urlProblem(["custom_install_url"], url, WEB)),
  ];
}

const conflict = (code: string, message: string): Problem[] => [
  { path: [], code: `APPLICATION_INSTALL_${code}`, message },
];

/** What Discord refuses in how the app is added, once an edit is applied. */
export function installConflicts({
  install_params,
  custom_install_url,
}: Fields): Problem[] {
  if (install_params && custom_install_url)
    return conflict(
      "MUTUALLY_EXCLUSIVE_FIELDS",
      "Application install_params and custom_install_url are mutually exclusive",
    );
  const { scopes, permissions } = (install_params ?? {}) as Fields;
  return Array.isArray(scopes) &&
    !scopes.includes(OAuth2Scopes.Bot) &&
    Number(permissions ?? 0) !== 0
    ? conflict(
        "PERMISSIONS_REQUIRE_BOT_SCOPE",
        "Install permissions require the bot scope",
      )
    : [];
}
