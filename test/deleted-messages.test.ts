/** What a member's click or command ends with when the bot deletes the message, or the channel. */
import {
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type DiscordAPIError,
  type Interaction,
  type TextChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function world(
  handle: (
    interaction: ButtonInteraction | ChatInputCommandInteraction,
  ) => Promise<unknown>,
) {
  const discord = await createDiscord();
  const server = discord.guild("g");
  const ticket = discord.textChannel(server, "ticket");
  const alice = discord.member(server, "Alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  /** The code of each request the bot made that was refused. */
  const refused: unknown[] = [];
  client.on(Events.InteractionCreate, (interaction: Interaction) => {
    if (interaction.isButton() || interaction.isChatInputCommand())
      handle(interaction).catch((error: DiscordAPIError) =>
        refused.push(error.code),
      );
  });
  await discord.start(client, {
    commands: [{ name: "close", description: "Closes the ticket" }],
    permissions: Permission.ManageChannels,
  });
  const channel = client.channels.cache.get(ticket.id) as TextChannel;
  await channel.send({
    content: "Menu",
    components: [
      {
        type: 1,
        components: [
          new ButtonBuilder()
            .setCustomId("close")
            .setLabel("Close")
            .setStyle(ButtonStyle.Danger),
        ],
      },
    ],
  });
  const menu = await discord.waitForMessage(ticket, "Menu");
  return { discord, ticket, alice, menu, refused };
}

it.for<[string, (interaction: ButtonInteraction) => Promise<unknown>]>([
  ["message.delete()", (i) => i.message.delete()],
  ["deleteReply()", (i) => i.deleteReply()],
  ["channel.delete()", (i) => i.channel!.delete()],
])(
  "ends a click with the message as it last was when the bot answers with %s",
  async ([, close]) => {
    // Arrange
    const { alice, menu, refused } = await world(async (interaction) => {
      const click = interaction as ButtonInteraction;
      await click.deferUpdate();
      await close(click);
    });

    // Act
    const closed = await alice.click(menu, "Close");

    // Assert
    expect(closed.content).toBe("Menu");
    expect(refused).toEqual([]);
  },
);

it("ends a click with the message as it last was when the bot deletes it without answering", async () => {
  // Arrange
  const { alice, menu } = await world((interaction) =>
    (interaction as ButtonInteraction).message.delete(),
  );

  // Act
  const closed = await alice.click(menu, "Close");

  // Assert
  expect(closed.content).toBe("Menu");
});

it("ends a click with the message as it now is when the bot thinks in private, edits it and takes its reply back", async () => {
  // Arrange
  const { alice, menu, refused } = await world(async (interaction) => {
    const click = interaction as ButtonInteraction;
    await click.deferReply({ flags: MessageFlags.Ephemeral });
    await click.message.edit("Paused");
    await click.deleteReply();
  });

  // Act
  const pressed = await alice.click(menu, "Close");

  // Assert
  expect(pressed.content).toBe("Paused");
  expect(refused).toEqual([]);
});

it("ends a command that defers, then deletes its channel", async () => {
  // Arrange
  const { alice, ticket, refused } = await world(async (interaction) => {
    await interaction.deferReply();
    await interaction.channel!.delete();
  });

  // Act
  const command = alice.runCommand(ticket, "close");

  // Assert
  await expect(command).resolves.toMatchObject({ content: "" });
  expect(refused).toEqual([]);
});

it("ends a command with the private follow-up a bot sends after deleting its public reply", async () => {
  // Arrange
  const { alice, ticket, refused } = await world(async (interaction) => {
    await interaction.deferReply();
    await interaction.deleteReply();
    await interaction.followUp({
      content: "That failed.",
      flags: MessageFlags.Ephemeral,
    });
  });

  // Act
  const answer = alice.runCommand(ticket, "close");

  // Assert
  await expect(answer).resolves.toMatchObject({ content: "That failed." });
  expect(refused).toEqual([]);
});

it("fails a command whose deferred reply the bot deletes as a message", async () => {
  // Arrange
  const { alice, ticket } = await world(async (interaction) => {
    await interaction.deferReply();
    await (await interaction.fetchReply()).delete();
  });

  // Act
  const command = alice.runCommand(ticket, "close");

  // Assert
  await expect(command).rejects.toThrow("the bot deleted its reply");
});

it.for<[string, number, (interaction: ButtonInteraction) => Promise<unknown>]>([
  [
    "update() after message.delete()",
    10008,
    async (i) => {
      await i.message.delete();
      await i.update("Closed").catch(async (error: unknown) => {
        await i.deferUpdate();
        throw error;
      });
    },
  ],
  [
    "editing a follow-up it deleted",
    10008,
    async (i) => {
      await i.deferUpdate();
      const note = await i.followUp("Closing");
      await note.delete();
      await i.webhook.editMessage(note, "Closed");
    },
  ],
  [
    "followUp() after channel.delete()",
    10003,
    async (i) => {
      await i.deferUpdate();
      await i.channel!.delete();
      await i.followUp("Closed");
    },
  ],
])("refuses %s with %i", async ([, code, handle]) => {
  // Arrange
  const { discord, alice, menu, refused } = await world((interaction) =>
    handle(interaction as ButtonInteraction),
  );

  // Act
  await alice.click(menu, "Close");
  await discord.waitForIdle();

  // Assert
  expect(refused).toEqual([code]);
});

it("won't let a member click a message the bot deleted", async () => {
  // Arrange
  const { alice, menu, ticket, discord } = await world(async (interaction) => {
    if (interaction.isButton()) {
      await interaction.deferUpdate();
      await interaction.deleteReply();
    }
  });
  await alice.click(menu, "Close");
  const onNothing = discord.messages(ticket).at(-1);

  // Act
  const again = alice.click(menu, "Close");
  const nothing = alice.click(onNothing!, "Close");

  // Assert
  await expect(again).rejects.toThrow(`Alice can't see "Menu": it was deleted`);
  await expect(nothing).rejects.toThrow(
    "Alice was given no message to act on: it's undefined. Wait for it with discord.waitForMessage",
  );
});

it("says which message to use when a test clicks the bot's own discord.js one", async () => {
  // Arrange
  const { alice, menu } = await world(async () => {});
  const theBots = { id: menu.id, channelId: menu.channel_id } as never;

  // Act
  const clicked = alice.click(theBots, "Close");

  // Assert
  await expect(clicked).rejects.toThrow(
    "Alice was given the bot's own discord.js Message. Give them the one from discord.waitForMessage",
  );
});
