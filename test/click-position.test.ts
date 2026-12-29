import {
  ButtonStyle,
  Client,
  ComponentType,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type APIActionRowComponent,
  type APIComponentInMessageActionRow,
  type APIMessageTopLevelComponent,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../src/index.js";

type Row = APIActionRowComponent<APIComponentInMessageActionRow>;

const BLANK = "\u200b";

/** A row of buttons that say where they are only in their custom_id, which members don't see. */
const tiles = (row: number, labels: string[]): Row => ({
  type: ComponentType.ActionRow,
  components: labels.map((label, i) => ({
    type: ComponentType.Button,
    style: ButtonStyle.Secondary,
    label,
    custom_id: `${row}-${i + 1}`,
    disabled: label === "open",
  })),
});

const menu: Row = {
  type: ComponentType.ActionRow,
  components: [
    {
      type: ComponentType.StringSelect,
      custom_id: "size",
      options: [{ label: "Small", value: "small" }],
    },
  ],
};

/** A bot whose /board shows `components`, and says which custom_id was pressed. */
async function startBoard(
  components: APIMessageTopLevelComponent[],
  v2 = false,
) {
  const discord = await createDiscord();
  const server = discord.guild("Arcade");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand())
      await interaction.reply({
        components,
        flags: v2 ? MessageFlags.IsComponentsV2 : [],
      });
    if (interaction.isButton())
      await interaction.reply(`pressed ${interaction.customId}`);
  });
  await discord.start(client, {
    commands: [{ name: "board", description: "Show the board" }],
  });
  return { alice, board: await alice.runCommand(general, "board") };
}

it("presses the button at a row and column, counted from 1, when they all look the same", async () => {
  // Arrange
  const { alice, board } = await startBoard([
    tiles(1, [BLANK, BLANK, BLANK]),
    tiles(2, [BLANK, BLANK, BLANK]),
  ]);

  // Act
  const middle = await alice.click(board, { row: 2, column: 3 });
  const first = await alice.click(board, { row: 1, column: 1 });

  // Assert
  expect(middle.content).toBe("pressed 2-3");
  expect(first.content).toBe("pressed 1-1");
});

it("counts a select menu as a row", async () => {
  // Arrange
  const { alice, board } = await startBoard([menu, tiles(2, [BLANK, BLANK])]);

  // Act
  const reply = await alice.click(board, { row: 2, column: 2 });

  // Assert
  expect(reply.content).toBe("pressed 2-2");
  await expect(alice.click(board, { row: 1, column: 1 })).rejects.toThrow(
    "row 1: (a select menu)",
  );
});

it("finds rows inside a Components V2 container", async () => {
  // Arrange
  const { alice, board } = await startBoard(
    [
      {
        type: ComponentType.Container,
        components: [
          { type: ComponentType.TextDisplay, content: "Minesweeper" },
          tiles(1, [BLANK, BLANK]),
        ],
      },
      tiles(2, [BLANK, BLANK]),
    ],
    true,
  );

  // Act
  const inside = await alice.click(board, { row: 1, column: 2 });
  const below = await alice.click(board, { row: 2, column: 1 });

  // Assert
  expect(inside.content).toBe("pressed 1-2");
  expect(below.content).toBe("pressed 2-1");
});

/** A line of text with a Buy button beside it. */
const forSale = (item: string): APIMessageTopLevelComponent => ({
  type: ComponentType.Section,
  components: [{ type: ComponentType.TextDisplay, content: item }],
  accessory: {
    type: ComponentType.Button,
    style: ButtonStyle.Secondary,
    label: "Buy",
    custom_id: item,
  },
});

it("counts the button beside a section as a row, in the order the message shows", async () => {
  // Arrange
  const { alice, board } = await startBoard(
    [
      forSale("sword"),
      {
        type: ComponentType.Section,
        components: [{ type: ComponentType.TextDisplay, content: "Sale!" }],
        accessory: {
          type: ComponentType.Thumbnail,
          media: { url: "https://example.com/sale.png" },
        },
      },
      { type: ComponentType.Container, components: [forSale("shield")] },
      tiles(3, ["Next page"]),
    ] as APIMessageTopLevelComponent[],
    true,
  );

  // Act
  const shield = await alice.click(board, { row: 2, column: 1 });
  const next = await alice.click(board, { row: 3, column: 1 });

  // Assert
  expect(shield.content).toBe("pressed shield");
  expect(next.content).toBe("pressed 3-1");
  await expect(alice.click(board, "Buy")).rejects.toThrow(
    'matches 2 buttons on "sword": Buy, Buy. To press one of them, say where it is, such as { row: 2, column: 1 }',
  );
});

it.each([
  { row: 3, column: 1 },
  { row: 2, column: 3 },
  { row: 0, column: 1 },
  { row: 1, column: 0 },
])("lists the rows when there's no button at %o", async (position) => {
  // Arrange
  const { alice, board } = await startBoard([
    tiles(1, [BLANK, "💎", BLANK]),
    tiles(2, ["Cash out", BLANK]),
  ]);

  // Act
  const press = alice.click(board, position);

  // Assert
  await expect(press).rejects.toThrow(
    `alice can't click row ${position.row}, column ${position.column}: a message with no text has no button there. Counted from 1, it has:
  row 1: (blank), 💎, (blank)
  row 2: Cash out, (blank)`,
  );
});

it("says so when the message has no rows", async () => {
  // Arrange
  const { alice, board } = await startBoard(
    [{ type: ComponentType.TextDisplay, content: "Game over" }],
    true,
  );

  // Act
  const press = alice.click(board, { row: 1, column: 1 });

  // Assert
  await expect(press).rejects.toThrow("It has no rows of buttons");
});

it("refuses a disabled button at that position", async () => {
  // Arrange
  const { alice, board } = await startBoard([tiles(1, [BLANK, "open"])]);

  // Act
  const press = alice.click(board, { row: 1, column: 2 });

  // Assert
  await expect(press).rejects.toThrow("button open on");
});

it("says how to press one of several buttons that share a label", async () => {
  // Arrange
  const { alice, board } = await startBoard([tiles(1, [BLANK, BLANK])]);

  // Act
  const press = alice.click(board, BLANK);

  // Assert
  await expect(press).rejects.toThrow(
    /matches 2 buttons .*: \(blank\), \(blank\)\. .*\{ row: 1, column: 2 \}/,
  );
});
