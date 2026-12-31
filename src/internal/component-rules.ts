import {
  ButtonStyle,
  ComponentType,
  SelectMenuDefaultValueType,
} from "discord-api-types/v10";
import { isUnicodeEmoji } from "./emojis.js";
import {
  badLength,
  booleanProblems,
  idProblems,
  isObject,
  listOf,
  NOT_A_MODEL,
  notInEnum,
  outOfRange,
  REQUIRED,
  tooLong,
  type Fields,
  type Problem,
  lengthOf,
} from "./limits.js";
import { urlProblem, WEB } from "./urls.js";

// What Discord refuses in a message's components: components/reference, answered field by field by
// the test guild on 2026-12-29. Discord checks each field's shape first (`componentShape`), then how the
// components fit together (`meaning`), and names the second kind only when the first finds nothing.

type Path = Problem["path"];

const ROW = [
  ComponentType.Button,
  ComponentType.StringSelect,
  ComponentType.UserSelect,
  ComponentType.RoleSelect,
  ComponentType.MentionableSelect,
  ComponentType.ChannelSelect,
  25,
];
const TOP = [
  ComponentType.ActionRow,
  ComponentType.Section,
  ComponentType.TextDisplay,
  ComponentType.MediaGallery,
  ComponentType.File,
  ComponentType.Separator,
  ComponentType.Container,
  24,
  29,
];
const IN_CONTAINER = TOP.filter((type) => type !== ComponentType.Container);
const ACCESSORY = [ComponentType.Button, ComponentType.Thumbnail, 25];

const customId = (path: Path, value: unknown): Problem[] =>
  // The one text Discord keeps the spaces of, so one of spaces alone is taken.
  value == null
    ? []
    : badLength([...path, "custom_id"], [...String(value)], 1, 100);

/** Whether `child` is one of `types`; when not, the problem naming them is added. */
function allowed(
  path: Path,
  child: Fields,
  types: number[],
  problems: Problem[],
): boolean {
  if (types.includes(child.type as number)) return true;
  if (child.type == null) {
    problems.push({
      path,
      code: "TAG_FIELD_MISSING",
      message: 'Field "type" is required to determine the model type.',
    });
    return false;
  }
  problems.push({
    path,
    code: "UNION_TYPE_CHOICES",
    message: `Value of field "type" must be one of (${types.join(", ")}${types.length === 1 ? "," : ""}).`,
  });
  return false;
}

function buttonShape(path: Path, button: Fields): Problem[] {
  const { style, label, url } = button;
  return [
    ...(style == null
      ? [{ path: [...path, "style"], ...REQUIRED }]
      : /\D/.test(String(style))
        ? [
            {
              path: [...path, "style"],
              code: "NUMBER_TYPE_COERCE",
              message: `Value "${style}" is not int32.`,
            },
          ]
        : ButtonStyle[Number(style)]
          ? []
          : [notInEnum([...path, "style"], style)]),
    ...tooLong([...path, "label"], label, 80),
    ...customId(path, button.custom_id),
    ...(url ? tooLong([...path, "url"], url, 512) : []),
    ...(url ? urlProblem([...path, "url"], url, [...WEB, "discord"]) : []),
    ...(isObject(button.emoji) || button.emoji == null
      ? []
      : [{ path: [...path, "emoji"], ...NOT_A_MODEL }]),
    ...booleanProblems([...path, "disabled"], button.disabled),
  ];
}

function selectShape(path: Path, select: Fields): Problem[] {
  const problems: Problem[] = [
    ...(select.custom_id == null
      ? [{ path: [...path, "custom_id"], ...REQUIRED }]
      : customId(path, select.custom_id)),
    ...tooLong([...path, "placeholder"], select.placeholder, 150),
    ...outOfRange([...path, "min_values"], select.min_values, 0, 25),
    ...outOfRange([...path, "max_values"], select.max_values, 1, 25),
  ];
  if (select.type === ComponentType.StringSelect) {
    const at = [...path, "options"];
    if (select.options == null) problems.push({ path: at, ...REQUIRED });
    else {
      const options = listOf(at, select.options, problems, {
        min: 1,
        max: 25,
      });
      options.forEach((option, i) => {
        for (const field of ["label", "value"])
          problems.push(
            ...(option[field] == null
              ? [{ path: [...at, i, field], ...REQUIRED }]
              : badLength([...at, i, field], option[field], 1, 100)),
          );
        problems.push(
          ...tooLong([...at, i, "description"], option.description, 100),
        );
      });
    }
    return problems;
  }
  const kinds = {
    [ComponentType.UserSelect]: [SelectMenuDefaultValueType.User],
    [ComponentType.RoleSelect]: [SelectMenuDefaultValueType.Role],
    [ComponentType.ChannelSelect]: [SelectMenuDefaultValueType.Channel],
    [ComponentType.MentionableSelect]: [
      SelectMenuDefaultValueType.User,
      SelectMenuDefaultValueType.Role,
    ],
  }[select.type as number];
  const values = [...path, "default_values"];
  listOf(values, select.default_values, problems).forEach(({ type }, i) => {
    if (!kinds || kinds.includes(type as SelectMenuDefaultValueType)) return;
    problems.push(
      kinds.length === 1
        ? {
            path: [...values, i, "type"],
            code: "BASE_TYPE_CHOICES",
            message: `Value must be one of ('${kinds[0]}',).`,
          }
        : {
            path: [...values, i],
            code: "UNION_TYPE_CHOICES",
            message: `Value of field "type" must be one of ('role', 'user').`,
          },
    );
  });
  // Every channel type Discord has fits under 17 (resources/channel#channel-object-channel-types).
  if (Array.isArray(select.channel_types))
    select.channel_types.forEach((type, i) => {
      if (!(Number(type) >= 0 && Number(type) <= 16))
        problems.push(notInEnum([...path, "channel_types", i], type));
    });
  return problems;
}

const mediaShape = (path: Path, media: unknown): Problem[] => {
  if (!isObject(media)) return [{ path, ...REQUIRED }];
  const { url } = media;
  if (url == null) return [{ path: [...path, "url"], ...REQUIRED }];
  return String(url).startsWith("attachment://")
    ? []
    : urlProblem([...path, "url"], url, []);
};

const described = (path: Path, { description }: Fields): Problem[] =>
  description == null
    ? []
    : badLength([...path, "description"], description, 1, 1024);

function shape(path: Path, component: Fields): Problem[] {
  const problems = outOfRange(
    [...path, "id"],
    component.id,
    0,
    2 ** 31 - 1,
    "int32",
  );
  const at = [...path, "components"];
  const children = (types: number[], max: number) => {
    if (component.components == null) {
      problems.push({ path: at, ...REQUIRED });
      return;
    }
    const list = listOf(at, component.components, problems, { min: 1, max });
    list.forEach((child, i) => {
      if (allowed([...at, i], child, types, problems))
        problems.push(...shape([...at, i], child));
    });
  };
  switch (component.type) {
    case ComponentType.ActionRow:
      children(ROW, 5);
      break;
    case ComponentType.Button:
      return [...problems, ...buttonShape(path, component)];
    case ComponentType.StringSelect:
    case ComponentType.UserSelect:
    case ComponentType.RoleSelect:
    case ComponentType.MentionableSelect:
    case ComponentType.ChannelSelect:
      return [...problems, ...selectShape(path, component)];
    case ComponentType.TextDisplay:
      return [
        ...problems,
        ...(component.content == null
          ? [{ path: [...path, "content"], ...REQUIRED }]
          : badLength([...path, "content"], component.content, 1, 4000)),
      ];
    case ComponentType.Section: {
      children([ComponentType.TextDisplay], 3);
      const accessory = component.accessory;
      if (!isObject(accessory))
        problems.push({ path: [...path, "accessory"], ...REQUIRED });
      else if (allowed([...path, "accessory"], accessory, ACCESSORY, problems))
        problems.push(...shape([...path, "accessory"], accessory));
      break;
    }
    case ComponentType.Thumbnail:
      return [
        ...problems,
        ...mediaShape([...path, "media"], component.media),
        ...described(path, component),
      ];
    case ComponentType.MediaGallery: {
      const itemsAt = [...path, "items"];
      if (component.items == null)
        problems.push({ path: itemsAt, ...REQUIRED });
      const items = listOf(itemsAt, component.items, problems, {
        min: 1,
        max: 10,
      });
      items.forEach((item, i) =>
        problems.push(
          ...mediaShape([...itemsAt, i, "media"], item.media),
          ...described([...itemsAt, i], item),
        ),
      );
      break;
    }
    case ComponentType.Separator:
      if (component.spacing != null && ![1, 2].includes(+component.spacing))
        problems.push(notInEnum([...path, "spacing"], component.spacing));
      break;
    case ComponentType.Container:
      problems.push(
        ...outOfRange(
          [...path, "accent_color"],
          component.accent_color,
          0,
          0xffffff,
        ),
      );
      children(IN_CONTAINER, 40);
      break;
  }
  return problems;
}

const isBlank = (text: unknown) => !String(text ?? "").trim();

/**
 * A custom emoji's id is taken as it comes: Discord refuses one from a server the bot isn't in, and
 * the World can't tell that from an emoji the test left out.
 */
const emojiProblems = (path: Path, emoji: unknown): Problem[] =>
  // An empty id is a bad id, not no id (test guild, 2026-12-31).
  isObject(emoji) && emoji.id != null
    ? idProblems([...path, "emoji", "id"], emoji.id)
    : isObject(emoji) && !isUnicodeEmoji(String(emoji.name ?? ""))
      ? [
          {
            path: [...path, "emoji", "name"],
            code: "COMPONENT_INVALID_EMOJI",
            message: "Invalid emoji",
          },
        ]
      : [];

function buttonMeaning(path: Path, button: Fields): Problem[] {
  const { label, emoji, url, custom_id: id } = button;
  // Discord reads the text "5" as 5 (test guild, 2026-12-30).
  const style = Number(button.style);
  const problems = emojiProblems(path, emoji);
  // Whether its SKU exists is premiumProblems' to say, in monetization.ts.
  if (style === ButtonStyle.Premium) {
    if (button.sku_id == null)
      return [
        { path: [...path, "label"], ...REQUIRED },
        {
          path: [...path, "sku_id"],
          code: "BUTTON_COMPONENT_SKU_ID_REQUIRED",
          message: "A sku_id is required",
        },
      ];
    return label == null
      ? []
      : [
          {
            path: [...path, "label"],
            code: "BUTTON_COMPONENT_SKU_ID_LABEL_MUTUALLY_EXCLUSIVE",
            message: "A sku_id and label cannot both be specified",
          },
        ];
  }
  if (url && id != null)
    for (const field of ["custom_id", "url"])
      problems.push({
        path: [...path, field],
        code: "COMPONENT_CUSTOM_ID_URL_MUTUALLY_EXCLUSIVE",
        message: "A custom id and url cannot both be specified",
      });
  else if (style === ButtonStyle.Link) {
    if (!url)
      problems.push({
        path: [...path, "url"],
        code: "COMPONENT_URL_REQUIRED",
        message: "A url is required",
      });
  } else if (id == null)
    problems.push({
      path: [...path, "custom_id"],
      code: "COMPONENT_CUSTOM_ID_REQUIRED",
      message: "A custom id is required",
    });
  if (isBlank(label) && !emoji)
    problems.push({ path: [...path, "label"], ...REQUIRED });
  return problems;
}

function selectMeaning(path: Path, select: Fields): Problem[] {
  const min = Number(select.min_values ?? 1);
  const max = Number(select.max_values ?? 1);
  if (min > max)
    return [
      {
        path: [...path, "min_values"],
        code: "NUMBER_TYPE_MAX",
        message: `Int value should be less than or equal to ${max}.`,
      },
    ];
  const TOO_MANY = {
    code: "COMPONENT_TOO_MANY_DEFAULT_VALUES",
    message:
      "The specified number of default values exceeds the specified maximum values",
  };
  if (select.type !== ComponentType.StringSelect)
    return ((select.default_values ?? []) as unknown[]).length > max
      ? [{ path: [...path, "default_values"], ...TOO_MANY }]
      : [];
  const options = select.options as Fields[];
  const at = [...path, "options"];
  const values = options.map(({ value }) => String(value));
  const problems = options.flatMap((option, i) => [
    ...emojiProblems([...at, i], option.emoji),
    ...(values.indexOf(values[i]!) < i
      ? [
          {
            path: [...at, i],
            code: "COMPONENT_OPTION_VALUE_DUPLICATED",
            message: "The specified option value is already used",
          },
        ]
      : []),
  ]);
  if (Math.max(min, max) > options.length)
    problems.push({
      path: at,
      code: "BASE_TYPE_MIN_LENGTH",
      message: `Must be ${Math.max(min, max)} or more in length.`,
    });
  if (options.filter((option) => option.default).length > max)
    problems.push({ path: at, ...TOO_MANY });
  return problems;
}

/** How the components fit together, over the whole message: ids used twice, rows too wide. */
function fit(components: Fields[]): Problem[] {
  const problems: Problem[] = [];
  const customIds = new Set<string>();
  const ids = new Set<number>();
  let text = 0;
  const visit = (component: Fields, path: Path) => {
    // Without one, or with 0, Discord numbers it (components/reference#anatomy-of-a-component).
    if (component.id) {
      if (ids.has(Number(component.id)))
        problems.push({
          path: [...path, "id"],
          code: "COMPONENT_ID_DUPLICATED",
          message: "Component id cannot be duplicated",
        });
      ids.add(Number(component.id));
    }
    if (component.type === ComponentType.Button)
      problems.push(...buttonMeaning(path, component));
    else if (
      ROW.includes(component.type as number) &&
      component.type !== 25 // Not one the kit knows.
    )
      problems.push(...selectMeaning(path, component));
    if (component.custom_id != null) {
      const id = String(component.custom_id);
      if (customIds.has(id))
        problems.push({
          path: [...path, "custom_id"],
          code: "COMPONENT_CUSTOM_ID_DUPLICATED",
          message: "Component custom id cannot be duplicated",
        });
      customIds.add(id);
    }
    if (component.type === ComponentType.TextDisplay)
      text += lengthOf(component.content);
    const children = (component.components ?? []) as Fields[];
    if (component.type === ComponentType.ActionRow) {
      // A button takes a fifth of the row, a select all of it.
      let width = 0;
      children.forEach(({ type }, i) => {
        width += type === ComponentType.Button ? 1 : 5;
        if (width > 5)
          problems.push({
            path: [...path, "components", i],
            code: "COMPONENT_LAYOUT_WIDTH_EXCEEDED",
            message: "The specified component exceeds the maximum width",
          });
      });
    }
    children.forEach((child, i) => visit(child, [...path, "components", i]));
    if (isObject(component.accessory))
      visit(component.accessory, [...path, "accessory"]);
  };
  components.forEach((component, i) => visit(component, ["components", i]));
  if (text > 4000)
    problems.push({
      path: ["components"],
      code: "COMPONENT_DISPLAYABLE_TEXT_SIZE_EXCEEDED",
      message: "Components displayable text size exceeds maximum size of 4000",
    });
  return problems;
}

/** What's wrong with `components`' own fields; `v2` when the message has, or gets, IS_COMPONENTS_V2. */
export function componentShape(components: unknown, v2: boolean): Problem[] {
  const problems: Problem[] = [];
  const list = listOf(["components"], components, problems, {
    max: v2 ? 40 : 5,
  });
  list.forEach((component, i) => {
    if (allowed(["components", i], component, TOP, problems))
      problems.push(...shape(["components", i], component));
  });
  return problems;
}

/** What's wrong with how `components` fit together, once `componentShape` finds nothing. */
export function componentMeaning(components: unknown, v2: boolean): Problem[] {
  const list = (components ?? []) as Fields[];
  // "Messages allow up to 40 total components", nested ones and accessories counted.
  if (v2 && sizeOf(list) > 40)
    return [
      {
        path: ["components"],
        code: "COMPONENT_MAX_TOTAL_COMPONENTS_EXCEEDED",
        message: "Total number of components cannot exceed 40",
      },
    ];
  // A Text Display, a Container or any other Components V2 one takes the flag (test guild, 2026-12-27).
  const problems: Problem[] = [];
  if (!v2)
    list.forEach((component, i) => {
      allowed(
        ["components", i],
        component,
        [ComponentType.ActionRow],
        problems,
      );
    });
  return problems.length ? problems : fit(list);
}

/**
 * `components` as Discord keeps them: a number as its text, no spaces around one but a custom id, and
 * a button's style as a number.
 */
export function componentTexts<T>(components: T): T {
  if (Array.isArray(components)) return components.map(componentTexts) as T;
  if (!isObject(components)) return components;
  const isText = (value: unknown) =>
    typeof value === "string" || typeof value === "number";
  return Object.fromEntries(
    Object.entries(components).map(([field, value]) => {
      if (field === "custom_id" && isText(value)) return [field, String(value)];
      if (TEXTS.includes(field) && isText(value))
        return [field, String(value).trim()];
      if (field === "style" && /^\d+$/.test(String(value)))
        return [field, Number(value)];
      return [field, NESTING.includes(field) ? componentTexts(value) : value];
    }),
  ) as T;
}
const TEXTS = ["label", "value", "placeholder", "description", "content"];
const NESTING = ["components", "accessory", "options", "items"];

const sizeOf = (components: Fields[]): number =>
  components.reduce(
    (n, { components: children, accessory }) =>
      n +
      1 +
      sizeOf((children ?? []) as Fields[]) +
      (isObject(accessory) ? sizeOf([accessory]) : 0),
    0,
  );
