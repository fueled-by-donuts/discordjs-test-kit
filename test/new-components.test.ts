/**
 * Overflow menus, collapsibles, color pickers and thumbnail sizes, which Discord added on 2026-12-17
 * (docs.discord.com/developers/components/reference). As plain objects: discord.js 14.26.4, the oldest
 * version the kit supports, has no builders for them, and drops a click on an overflow menu's item.
 */
import {
  Client,
  DiscordAPIError,
  Events,
  GatewayDispatchEvents,
  GatewayIntentBits,
  InteractionType,
  type APIInteraction,
  type InteractionReplyOptions,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../src/index.js";
import answers from "./fixtures/new-component-answers.json" with { type: "json" };

type Fields = Record<string, unknown>;

const V2 = 32768;
const text = (content = "hi") => ({ type: 10, content });
const row = (...components: object[]) => ({ type: 1, components });
const button = (i: number, x: Fields = {}) => ({
  type: 2,
  style: 2,
  label: `b${i}`,
  custom_id: `b${i}`,
  ...x,
});
const item = (i: number, x: Fields = {}) => ({
  type: 26,
  label: `i${i}`,
  custom_id: `i${i}`,
  ...x,
});
const groups = (...list: unknown[]) => row({ type: 25, groups: list });
const menu = (...items: object[]) => ({
  type: 25,
  groups: [{ components: items }],
});
const section = (accessory: object) => ({
  type: 9,
  components: [text()],
  accessory,
});
const collapsible = (...items: unknown[]) => ({ type: 24, items });
const part = (x: Fields = {}) => ({ label: "L", components: [text()], ...x });
const many = <T>(n: number, make: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => make(i));
const long = (n: number) => "x".repeat(n);
const userSelect = { type: 5, custom_id: "u" };
const url = "https://a.com";
const fullMenus = many(4, (r) => row(menu(...many(8, (i) => item(r * 8 + i)))));

const inItem = (cases: Record<string, Fields>) =>
  Object.entries(cases).map(([name, x]) => [
    `item ${name}`,
    [row(menu(item(0, x)))],
  ]);
const inPart = (cases: Record<string, Fields>) =>
  Object.entries(cases).map(([name, x]) => [
    `citem ${name}`,
    [collapsible(part(x))],
  ]);
const thumbnail = (size?: unknown) => [
  section({
    type: 11,
    media: { url: "https://discord.com/assets/x.png" },
    size,
  }),
];

/** What was sent to the test guild on 2026-12-31. Its answers are in fixtures/new-component-answers.json. */
const sent: Record<string, object[]> = {
  "4b+m": [row(...many(4, button), menu(item(1)))],
  "5b+m": [row(...many(5, button), menu(item(1)))],
  "5m": [row(...many(5, (i) => menu(item(i))))],
  "m+select": [row(menu(item(1)), userSelect)],
  "select+m": [row(userSelect, menu(item(1)))],
  "top m": [menu(item(1))],
  "item in row": [row(item(1))],
  "item accessory": [section(item(1))],
  "groups missing": [row({ type: 25 })],
  "groups null": [row({ type: 25, groups: null })],
  "groups []": [groups()],
  "groups str": [row({ type: 25, groups: "x" })],
  "group str": [groups("x")],
  "8 groups": [groups(...many(8, (i) => ({ components: [item(i)] })))],
  "9 groups": [groups(...many(9, (i) => ({ components: [item(i)] })))],
  "9 items 2 groups": [
    groups(
      { components: many(5, item) },
      { components: many(4, (i) => item(i + 5)) },
    ),
  ],
  "group comps missing": [groups({})],
  "group comps []": [groups({ components: [] })],
  "group 9": [row(menu(...many(9, item)))],
  "group label 0": [groups({ label: "", components: [item(1)] })],
  "group label 1": [groups({ label: " ", components: [item(1)] })],
  "group label 80": [groups({ label: long(80), components: [item(1)] })],
  "group label 81": [groups({ label: long(81), components: [item(1)] })],
  "group label null": [groups({ label: null, components: [item(1)] })],
  "group label 5": [groups({ label: 5, components: [item(1)] })],
  "item type missing": [row(menu(item(1, { type: undefined })))],
  "item type button": [row(menu(button(1)))],
  "item label missing": [row(menu(item(1, { label: undefined })))],
  ...Object.fromEntries(
    inItem({
      "label ''": { label: "" },
      "label ' '": { label: " " },
      "label 80": { label: long(80) },
      "label 81": { label: long(81) },
      "label null": { label: null },
      "label null emoji": { label: null, emoji: { name: "👋" } },
      "desc ''": { description: "" },
      "desc ' '": { description: " " },
      "desc 100": { description: long(100) },
      "desc 101": { description: long(101) },
      "desc null": { description: null },
      "cid null": { custom_id: null },
      "cid ''": { custom_id: "" },
      "cid 101": { custom_id: long(101) },
      "cid+url": { url },
      "cid+url style1": { style: 1, url },
      "url no cid": { custom_id: undefined, url },
      "link no url": { style: 3 },
      "link nothing": { style: 3, custom_id: undefined },
      "link both": { style: 3, url },
      "link url ''": { style: 3, custom_id: undefined, url: "" },
      "link bad url": { style: 3, custom_id: undefined, url: "nope" },
      "link discord://": {
        style: 3,
        custom_id: undefined,
        url: "discord://-/x",
      },
      "link ftp": { style: 3, custom_id: undefined, url: "ftp://a.com" },
      "link 513": {
        style: 3,
        custom_id: undefined,
        url: `${url}/${long(500)}`,
      },
      "style 0": { style: 0 },
      "style 4": { style: 4 },
      "style x": { style: "x" },
      "style null": { style: null },
      "emoji bad": { emoji: { name: "nope" } },
      "emoji {}": { emoji: {} },
      "emoji str": { emoji: "👋" },
      "emoji null": { emoji: null },
      "disabled x": { disabled: "x" },
      "id -1": { id: -1 },
      sku: { sku_id: "1" },
    }),
  ),
  "dup cid": [row(button(1), menu(item(1, { custom_id: "b1" })))],
  "dup id": [row(button(1, { id: 5 }), menu(item(1, { id: 5 })))],
  "total 40": fullMenus,
  "total 41": [text(), ...fullMenus],
  "col in col": [collapsible(part({ components: [collapsible(part())] }))],
  "container in col": [
    collapsible(part({ components: [{ type: 17, components: [text()] }] })),
  ],
  "items missing": [{ type: 24 }],
  "items []": [collapsible()],
  "items 10": [collapsible(...many(10, () => part()))],
  "items 11": [collapsible(...many(11, () => part()))],
  "item str": [collapsible("x")],
  ...Object.fromEntries(
    inPart({
      "label missing": { label: undefined },
      "label ''": { label: "" },
      "label ' '": { label: " " },
      "label 100": { label: long(100) },
      "label 101": { label: long(101) },
      "desc ''": { description: "" },
      "desc 101": { description: long(101) },
      "desc null": { description: null },
      "expanded x": { expanded: "x" },
      "expanded null": { expanded: null },
      "comps missing": { components: undefined },
      "comps []": { components: [] },
      "comps 39": { components: many(39, () => text()) },
      "comps 40": { components: many(40, () => text()) },
      "comps 41": { components: many(41, () => text()) },
      "text 4001": { components: [text(long(4000)), text("x")] },
      id: { id: 5 },
    }),
  ),
  "col labels+4000": [
    collapsible(
      part({
        label: long(100),
        description: long(100),
        components: [text(long(4000))],
      }),
    ),
  ],
  "menu labels+4000": [
    text(long(4000)),
    row(menu(item(1, { label: long(80) }))),
  ],
  "th none": thumbnail(),
  "th 4": thumbnail(4),
  "th 5": thumbnail(5),
  "th -1": thumbnail(-1),
  'th "1"': thumbnail("1"),
  'th "x"': thumbnail("x"),
  "th null": thumbnail(null),
  "th 1.5": thumbnail(1.5),
  "color in row": [row({ type: 28, custom_id: "c" })],
};
const sentWithoutFlag: Record<string, object[]> = {
  noflag: [row(button(1), menu(item(1)))],
  "col noflag": [collapsible(part())],
};

/** Every problem in Discord's nested `errors`, as "where CODE: message". */
function linesOf(errors: object, path: string[] = []): string[] {
  return Object.entries(errors).flatMap(([key, value]) =>
    key === "_errors"
      ? (value as { code: string; message: string }[]).map(
          ({ code, message }) => `${path.join(".")} ${code}: ${message}`,
        )
      : linesOf(value as object, [...path, key]),
  );
}

async function startBot() {
  const discord = await createDiscord({ failOnBotErrors: false });
  const server = discord.guild("Den");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  /** What the bot answers /show with, and the form its buttons open, if any. */
  const bot = {
    shows: {} as object,
    opens: undefined as object | undefined,
    submitted: undefined as object[] | undefined,
  };
  const pressed: object[] = [];
  client.on(Events.InteractionCreate, (interaction) => {
    if (interaction.isChatInputCommand())
      return interaction.reply(bot.shows as InteractionReplyOptions);
  });
  // Before discord.js, which knows a menu item's click from 14.29 only.
  client.ws.on(
    GatewayDispatchEvents.InteractionCreate,
    async (interaction: APIInteraction) => {
      const answer = (type: number, data: object) =>
        client.rest.post(
          `/interactions/${interaction.id}/${interaction.token}/callback`,
          { body: { type, data } },
        );
      if (interaction.type === InteractionType.ModalSubmit) {
        bot.submitted = interaction.data.components.map(
          (label) => (label as { component: object }).component,
        );
        await answer(4, { content: "saved" });
      }
      if (interaction.type !== InteractionType.MessageComponent) return;
      const { custom_id, component_type } = interaction.data;
      pressed.push({ custom_id, component_type });
      await (bot.opens
        ? answer(9, bot.opens)
        : answer(4, { content: `pressed ${custom_id}` }));
    },
  );
  await discord.start(client, {
    commands: [{ name: "show", description: "Show it" }],
  });
  return Object.assign(bot, {
    alice,
    discord,
    general,
    pressed,
    show: (...components: object[]) => {
      bot.shows = { components, flags: V2 };
      return alice.runCommand(general, "show");
    },
    async post(components: object[], flags: number) {
      try {
        await client.rest.post(`/channels/${general.id}/messages`, {
          body: { components, flags },
        });
        return [];
      } catch (error) {
        if (!(error instanceof DiscordAPIError)) throw error;
        return linesOf((error.rawError as { errors: object }).errors);
      }
    },
  });
}

it("answers messages with the new components as Discord does", async () => {
  // Arrange
  const known: Record<string, string[]> = answers;
  const bot = await startBot();
  const got: Record<string, string[]> = {};

  // Act
  for (const [name, components] of Object.entries(sent))
    got[name] = await bot.post(components, V2);
  for (const [name, components] of Object.entries(sentWithoutFlag))
    got[name] = await bot.post(components, 0);

  // Assert
  expect(got).toEqual(
    Object.fromEntries(Object.keys(got).map((name) => [name, known[name]])),
  );
});

it("numbers and completes the new components as Discord does", async () => {
  const bot = await startBot();

  const message = await bot.show(
    collapsible(
      part({ description: " d ", expanded: true }),
      part({
        label: " M ",
        components: [row(button(1), menu(item(1))), text("end")],
      }),
    ),
  );

  expect(message.components).toEqual([
    {
      type: 24,
      id: 1,
      items: [
        {
          label: "L",
          description: "d",
          expanded: true,
          components: [{ type: 10, id: 2, content: "hi" }],
        },
        {
          label: "M",
          description: null,
          expanded: false,
          components: [
            {
              type: 1,
              id: 3,
              components: [
                { ...button(1), id: 4 },
                {
                  type: 25,
                  id: 5,
                  groups: [{ components: [{ ...item(1), id: 6, style: 1 }] }],
                },
              ],
            },
            { type: 10, id: 7, content: "end" },
          ],
        },
      ],
    },
  ]);
});

it("clicks an overflow menu's item by its label", async () => {
  // Arrange
  const bot = await startBot();
  const panel = await bot.show(
    row(
      button(1),
      menu(
        item(1, { label: "Kick" }),
        item(2, { label: "Ban", disabled: true }),
        { type: 26, label: "History", style: 3, url },
      ),
    ),
  );

  // Act
  const reply = await bot.alice.click(panel, "Kick");

  // Assert
  expect(reply.content).toBe("pressed i1");
  expect(bot.pressed).toEqual([{ custom_id: "i1", component_type: 26 }]);
  await expect(bot.alice.click(panel, "Ban")).rejects.toThrow("is disabled");
  await expect(bot.alice.click(panel, "History")).rejects.toThrow(
    "opens a URL; the bot gets no interaction",
  );
  await expect(bot.alice.click(panel, "Mute")).rejects.toThrow(
    "has buttons b1, Kick, Ban, History",
  );
});

it("says where a menu is when several offer the same item", async () => {
  // Arrange
  const bot = await startBot();
  const entry = (id: string) =>
    section(menu(item(1, { label: "Delete", custom_id: id })));
  const list = await bot.show(entry("first"), entry("second"), row(button(1)));

  // Act
  const reply = await bot.alice.click(list, {
    row: 2,
    column: 1,
    item: "Delete",
  });

  // Assert
  expect(reply.content).toBe("pressed second");
  await expect(bot.alice.click(list, "Delete")).rejects.toThrow(
    'such as { row: 2, column: 1, item: "Delete" }',
  );
  await expect(bot.alice.click(list, { row: 1, column: 1 })).rejects.toThrow(
    'Say which item to click, such as { row: 1, column: 1, item: "Delete" }',
  );
  await expect(
    bot.alice.click(list, { row: 1, column: 1, item: "Edit" }),
  ).rejects.toThrow(
    "it matches 0 items. The overflow menu there offers Delete",
  );
  await expect(
    bot.alice.click(list, { row: 3, column: 1, item: "Delete" }),
  ).rejects.toThrow("there's no overflow menu there");
});

it("shows a collapsible's labels and texts, and clicks a button inside it", async () => {
  const bot = await startBot();
  const show = () =>
    bot.show(
      collapsible(
        part({ label: "Fixes", description: "Three of them" }),
        part({ label: "Links", components: [row(button(7))] }),
      ),
    );

  for (const shown of ["Fixes", "Three of them", "Links", "hi"]) {
    await show();
    const message = await bot.discord.waitForMessage(bot.general, shown);
    const reply = await bot.alice.click(message, "b7");
    expect(reply.content).toBe("pressed b7");
  }
});

it("submits the color a member picks in a form", async () => {
  // Arrange
  const bot = await startBot();
  const picker = (label: string, x: Fields = {}) => ({
    type: 18,
    label,
    component: { type: 28, custom_id: label.toLowerCase(), ...x },
  });
  bot.opens = {
    custom_id: "team",
    title: "Team",
    components: [
      picker("Accent"),
      picker("Banner", { required: false }),
      picker("Border", { default: 0x57f287 }),
    ],
  };
  const panel = await bot.show(row(button(1)));

  // Act
  await bot.alice.click(panel, "b1", { Accent: "#5865f2" });

  // Assert
  expect(bot.submitted).toEqual([
    { type: 28, id: 2, custom_id: "accent", value: 0x5865f2 },
    { type: 28, id: 4, custom_id: "banner", value: null },
    { type: 28, id: 6, custom_id: "border", value: 0x57f287 },
  ]);
  await expect(bot.alice.click(panel, "b1", {})).rejects.toThrow(
    'field "Accent" of "Team" (fields "Accent", "Banner", "Border") is required',
  );
  await expect(
    bot.alice.click(panel, "b1", { Accent: "blue" }),
  ).rejects.toThrow('takes a color, such as "#5865F2"');
});
