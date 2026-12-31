import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  Locale,
} from "discord-api-types/v10";
import {
  badLength,
  idProblems,
  listOf,
  notInEnum,
  outOfRange,
  REQUIRED,
  tooLong,
  type Fields,
  type Problem,
  lengthOf,
} from "./limits.js";
import { respond, type RestResponse } from "./rest.js";

// What Discord refuses in a command a bot registers: interactions/application-commands, answered
// field by field by the test guild on 2026-12-29. As in a message, it names a field's own problems
// first (`shape`), and only then how the options fit together (`meaning`).

type Path = Problem["path"];

// interactions/application-commands#application-command-object-application-command-naming.
const NAME = /^[-_'\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]+$/u;
/** resources/channel#channel-object-channel-types. */
const CHANNEL_TYPES = new Set([0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15, 16]);
const OPTION_TYPES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
export const isNesting = (type: unknown) =>
  type === ApplicationCommandOptionType.Subcommand ||
  type === ApplicationCommandOptionType.SubcommandGroup;

const NOT_A_NAME = {
  code: "STRING_TYPE_REGEX",
  message: "String value did not match validation regex.",
};
const UPPERCASE = {
  code: "APPLICATION_COMMAND_INVALID_NAME",
  message: "Command name is invalid",
};
const isUppercase = (name: unknown) =>
  typeof name === "string" && name !== name.toLowerCase();

function nameShape(path: Path, name: unknown): Problem[] {
  if (name == null) return [{ path: [...path, "name"], ...REQUIRED }];
  const length = badLength([...path, "name"], name, 1, 32);
  return length.length || isName(name)
    ? length
    : [{ path: [...path, "name"], ...NOT_A_NAME }];
}

const locales = new Set<string>(Object.values(Locale));
const localeProblems = (
  path: Path,
  body: Fields,
  longestName = 32,
): Problem[] =>
  ["name_localizations", "description_localizations"].flatMap((field) =>
    Object.entries(body[field] ?? {}).flatMap(([locale, text]) => {
      const at = [...path, field, locale];
      if (!locales.has(locale)) return [notInEnum(at, locale)];
      const max = field === "name_localizations" ? longestName : 100;
      return text == null
        ? [{ path: at, ...REQUIRED }]
        : badLength(at, text, 1, max);
    }),
  );
const isName = (name: unknown) => NAME.test(String(name).trim());
const optionLocales = (path: Path, { name_localizations: names }: Fields) =>
  Object.entries(names ?? {})
    .filter(([, name]) => String(name ?? "").trim() && !isName(name))
    .map(([locale]) => ({
      path: [...path, "name_localizations", locale],
      ...NOT_A_NAME,
    }));

function choiceShape(path: Path, choice: Fields, type: unknown): Problem[] {
  const { name, value } = choice;
  const isText = type === ApplicationCommandOptionType.String;
  const at = [...path, "value"];
  return [
    ...(name == null
      ? [{ path: [...path, "name"], ...REQUIRED }]
      : badLength([...path, "name"], name, 1, 100)),
    ...localeProblems(path, choice, 100),
    ...(value == null
      ? [{ path: at, ...REQUIRED }]
      : isText && typeof value !== "string"
        ? [
            {
              path: at,
              code: "STRING_TYPE_CONVERT",
              // Discord words it as Python does.
              message: `Could not interpret "${value === true ? "True" : value === false ? "False" : value}" as string.`,
            },
          ]
        : isText
          ? lengthOf(value) > 100
            ? [
                {
                  path: at,
                  code: "APPLICATION_COMMAND_OPTIONS_VALUE_TOO_LARGE",
                  message: "Option value exceeds maximum size (100)",
                },
              ]
            : []
          : String(value).trim() && Number.isFinite(Number(value))
            ? []
            : [
                {
                  path: at,
                  code: "NUMBER_TYPE_COERCE",
                  message: `Value "${value}" is not ${type === ApplicationCommandOptionType.Integer ? "int53" : "float"}.`,
                },
              ]),
  ];
}

/** A channel option's `channel_types` (test guild, 2026-12-31). */
function channelTypes(path: Path, value: unknown): Problem[] {
  const at = [...path, "channel_types"];
  if (value == null) return [];
  if (typeof value === "number" || typeof value === "boolean")
    return [
      {
        path: at,
        code: "SET_TYPE_CONVERT",
        message: "Only iterables may be used in a SetType",
      },
    ];
  return (Array.isArray(value) ? value : []).flatMap((type, i) =>
    CHANNEL_TYPES.has(Number(type)) ? [] : [notInEnum([...at, i], type)],
  );
}

function optionsShape(path: Path, value: unknown, types: number[]): Problem[] {
  const problems: Problem[] = [];
  const at = [...path, "options"];
  const options = listOf(at, value, problems, { max: 25 });
  options.forEach((option, i) => {
    const here = [...at, i];
    const { type, description, choices } = option;
    if (!types.includes(type as number)) {
      problems.push({
        path: here,
        code: "UNION_TYPE_CHOICES",
        message: `Value of field "type" must be one of (${types.join(", ")}${types.length === 1 ? "," : ""}).`,
      });
      return;
    }
    problems.push(
      ...nameShape(here, option.name),
      ...(description == null
        ? [{ path: [...here, "description"], ...REQUIRED }]
        : badLength([...here, "description"], description, 1, 100)),
      ...localeProblems(here, option),
      ...optionLocales(here, option),
    );
    if (isNesting(type))
      problems.push(
        ...optionsShape(
          here,
          option.options,
          type === ApplicationCommandOptionType.SubcommandGroup
            ? [ApplicationCommandOptionType.Subcommand]
            : OPTION_TYPES.filter((inner) => !isNesting(inner)),
        ),
      );
    // Discord takes and drops what a type doesn't use: choices on a user, a length on a number.
    if (
      type === ApplicationCommandOptionType.String ||
      type === ApplicationCommandOptionType.Integer ||
      type === ApplicationCommandOptionType.Number
    ) {
      const list = listOf([...here, "choices"], choices, problems, {
        max: 25,
      });
      list.forEach((choice, j) =>
        problems.push(...choiceShape([...here, "choices", j], choice, type)),
      );
    }
    if (type === ApplicationCommandOptionType.Channel)
      problems.push(...channelTypes(here, option.channel_types));
    if (type === ApplicationCommandOptionType.String)
      problems.push(
        ...outOfRange([...here, "min_length"], option.min_length, 0, 6000),
        ...outOfRange([...here, "max_length"], option.max_length, 1, 6000),
      );
  });
  return problems;
}

function optionsMeaning(path: Path, options: Fields[]): Problem[] {
  const names = options.map(({ name }) => name);
  return options.flatMap((option, i) => {
    const at = [...path, "options", i];
    const problems = optionsMeaning(at, (option.options ?? []) as Fields[]);
    if (isUppercase(option.name))
      problems.push({ path: [...at, "name"], ...UPPERCASE });
    for (const [locale, text] of Object.entries(
      option.name_localizations ?? {},
    ))
      if (isUppercase(text))
        problems.push({
          path: [...at, "name_localizations", locale],
          ...UPPERCASE,
        });
    if (names.indexOf(option.name) < i)
      problems.push({
        path: at,
        code: "APPLICATION_COMMAND_OPTIONS_NAME_INVALID",
        message: `Option name ${option.name} is already used in these options`,
      });
    if (isNesting(option.type) !== isNesting(options[0]!.type))
      problems.push({
        path: at,
        code: "APPLICATION_COMMAND_OPTIONS_TYPE_INVALID",
        message:
          "Sub-command and sub-command group option types are mutually exclusive to all other types",
      });
    else if (
      option.required &&
      options.slice(0, i).some(({ required }) => !required)
    )
      problems.push({
        path: at,
        code: "APPLICATION_COMMAND_OPTIONS_REQUIRED_INVALID",
        message: "Required options must be placed before non-required options",
      });
    const { min_length: min, max_length: max } = option;
    if (min != null && max != null && Number(max) < Number(min))
      problems.push({
        path: [...at, "max_length"],
        code: "NUMBER_TYPE_MIN",
        message: `Int value should be greater than or equal to ${min}.`,
      });
    return problems;
  });
}

/** "The combined name, description, and value properties", each at its longest translation. */
function sizeOf(item: Fields): number {
  const longest = (field: string) =>
    Math.max(
      ...[
        item[field],
        ...Object.values(item[`${field}_localizations`] ?? {}),
      ].map(lengthOf),
    );
  const nested = [item.options, item.choices].flatMap(
    (list) => (list ?? []) as Fields[],
  );
  return (
    longest("name") +
    longest("description") +
    (typeof item.value === "string" ? lengthOf(item.value) : 0) +
    nested.reduce((n, inner) => n + sizeOf(inner), 0)
  );
}

/** What Discord refuses in `command`, at `path` in the request. */
export function commandProblems(command: Fields, path: Path = []): Problem[] {
  const { name, description, contexts, integration_types: installs } = command;
  const { ChatInput, PrimaryEntryPoint } = ApplicationCommandType;
  const type = command.type ?? ChatInput;
  const isChat = type === ChatInput;
  // "Description for CHAT_INPUT and PRIMARY_ENTRY_POINT commands, 1-100 characters."
  const isDescribed = isChat || type === PrimaryEntryPoint;
  const permissions = command.default_member_permissions;
  // interactions/application-commands#application-command-object-application-command-types.
  if (command.type != null && ![1, 2, 3, 4].includes(Number(command.type)))
    return [notInEnum([...path, "type"], command.type)];
  const problems: Problem[] = [
    ...(isChat
      ? nameShape(path, name)
      : name == null
        ? [{ path: [...path, "name"], ...REQUIRED }]
        : badLength([...path, "name"], name, 1, 32)),
    ...localeProblems(path, command),
    ...(!isDescribed
      ? []
      : description
        ? tooLong([...path, "description"], description, 100)
        : // Without a name either, the test guild named only that (2026-12-29).
          name == null
          ? []
          : [{ path: [...path, "description"], ...REQUIRED }]),
    ...(isChat ? optionsShape(path, command.options, OPTION_TYPES) : []),
    ...(permissions == null || /^\d+$/.test(String(permissions))
      ? []
      : [
          {
            path: [...path, "default_member_permissions"],
            code: "NUMBER_TYPE_COERCE",
            message: `Value "${permissions}" is not int.`,
          },
        ]),
    // interactions/application-commands#interaction-context-types and #application-integration-types.
    ...(
      [
        ["contexts", contexts, 2],
        ["integration_types", installs, 1],
      ] as const
    ).flatMap(([field, values, last]) =>
      (Array.isArray(values) ? values : []).flatMap((value, i) =>
        Number(value) >= 0 && Number(value) <= last
          ? []
          : [notInEnum([...path, field, i], value)],
      ),
    ),
  ];
  if (problems.length) return problems;
  if (!isChat)
    return [
      ...(description && !isDescribed
        ? [
            {
              path: [...path, "description"],
              code: "APPLICATION_COMMAND_CONTEXT_MENU_DESCRIPTION_INVALID",
              message: "Context menu commands cannot have description",
            },
          ]
        : []),
      ...((command.options as unknown[] | null | undefined)?.length
        ? [
            {
              path: [...path, "options"],
              code: "APPLICATION_COMMAND_CONTEXT_MENU_OPTIONS_INVALID",
              message: "Context menu commands cannot have options",
            },
          ]
        : []),
    ];
  if (isUppercase(name))
    problems.push({ path: [...path, "name"], ...UPPERCASE });
  // Unlike an option's, a command's bad translation is named without its language, the first one only.
  const badName = Object.values(command.name_localizations ?? {}).find(
    (text) => !isName(text) || isUppercase(text),
  );
  if (badName !== undefined)
    problems.push({
      path: [...path, "name_localizations"],
      ...(isName(badName) ? UPPERCASE : NOT_A_NAME),
    });
  problems.push(...optionsMeaning(path, (command.options ?? []) as Fields[]));
  if (sizeOf(command) > 8000)
    problems.push({
      path,
      code: "APPLICATION_COMMAND_TOO_LARGE",
      message: "Command exceeds maximum size (8000)",
    });
  return problems;
}

/** What Discord refuses in a whole list of commands: each one's problems, then the names used twice. */
export function commandListProblems(
  commands: Fields[],
  registered: ReadonlySet<string>,
): Problem[] {
  const problems = commands.flatMap((command, i) => [
    ...(command.id == null ? [] : idProblems([i, "id"], command.id)),
    ...commandProblems(command, [i]),
  ]);
  if (problems.length) return problems;
  // Only a list takes ids, each of a command already registered there: a new command's `id` is ignored
  // (test guild, 2026-12-31).
  const ids = commands.map(({ id }) => id);
  const badIds = ids.flatMap((id, i) => {
    if (id == null) return [];
    if (!registered.has(String(id)))
      return [
        {
          path: [i],
          code: "APPLICATION_COMMANDS_INVALID_ID",
          message: "Invalid application command id provided",
        },
      ];
    return ids.indexOf(id) < i
      ? [
          {
            path: [i],
            code: "APPLICATION_COMMANDS_DUPLICATE_ID",
            message: "Application command ids must be unique",
          },
        ]
      : [];
  });
  if (badIds.length) return badIds;
  const keys = commands.map(({ type, name }) => `${type ?? 1}:${name}`);
  return keys.flatMap((key, i) =>
    keys.indexOf(key) < i
      ? [
          {
            path: [i],
            code: "APPLICATION_COMMANDS_DUPLICATE_NAME",
            message: "Application command names must be unique",
          },
        ]
      : [],
  );
}

/**
 * The most commands of each type a scope takes. The docs say 100, 5 and 5; the test guild took 15 user
 * commands and refused 16, and refused 16 message commands (2026-12-29).
 */
const MOST = { 1: 100, 2: 15, 3: 15 } as Record<number, number>;

/** The test guild's answer to an Entry Point command of its own (2026-12-29). */
export const guildEntryPoint = (
  commands: { type?: number | undefined }[],
  guildId: string | undefined,
): RestResponse | undefined =>
  guildId &&
  commands.some((c) => c.type === ApplicationCommandType.PrimaryEntryPoint)
    ? respond.error(
        400,
        50222,
        "PRIMARY_ENTRY_POINT app commands must be registered as global commands",
      )
    : undefined;

/** opcodes-and-status-codes#json: 30032 "Maximum number of application commands reached". */
export function tooManyCommands(
  commands: { type?: number | undefined }[],
): RestResponse | undefined {
  for (const [type, most] of Object.entries(MOST))
    if (commands.filter((c) => (c.type ?? 1) === Number(type)).length > most)
      return respond.error(
        400,
        30032,
        `Maximum number of application commands reached (${most}).`,
      );
  return undefined;
}
