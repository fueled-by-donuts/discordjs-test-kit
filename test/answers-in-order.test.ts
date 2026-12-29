/**
 * An interaction is answered once, then edited or followed up (interactions/receiving-and-responding).
 * discord.js stops some mistakes itself; these reach Discord: through `interaction.webhook`, or from a
 * second process that got the same interaction.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  InteractionResponseType,
  Routes,
  type ButtonInteraction,
  type DiscordAPIError,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../src/index.js";

/** Presses the button of a panel the bot posted. `onPress` is what the bot does then. */
async function press(onPress: (button: ButtonInteraction) => Promise<unknown>) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand())
      await interaction.reply({
        content: "panel",
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId("go")
              .setLabel("Go")
              .setStyle(ButtonStyle.Primary),
          ),
        ],
      });
    if (interaction.isButton()) await onPress(interaction);
  });
  await discord.start(client, {
    commands: [{ name: "panel", description: "Shows the panel" }],
  });
  const panel = await alice.runCommand(general, "panel");
  await alice.click(panel, "Go");
  await discord.waitForIdle();
  const contents = () => discord.messages(general).map((m) => m.content);
  return { discord, general, contents };
}

const code = (request: Promise<unknown>) =>
  request.then(
    () => "accepted",
    (error: DiscordAPIError) => error.code,
  );

it("keeps the pressed message when a bot follows up after deferring the update", async () => {
  const { contents } = await press(async (button) => {
    await button.deferUpdate();
    await button.followUp("Sold");
  });

  expect(contents()).toEqual(["panel", "Sold"]);
});

it("refuses an edit or a follow-up before the first answer", async () => {
  const refused: unknown[] = [];

  const { contents } = await press(async (button) => {
    const { webhook } = button;
    refused.push(await code(webhook.editMessage("@original", "hacked")));
    refused.push(await code(webhook.send("too early")));
    await button.reply("Done");
  });

  expect(refused).toEqual([10015, 10015]);
  expect(contents()).toEqual(["panel", "Done"]);
});

it("refuses a second answer to an interaction that was deferred", async () => {
  let second: unknown;

  const { contents } = await press(async (button) => {
    await button.deferReply();
    second = await code(
      button.client.rest.post(
        Routes.interactionCallback(button.id, button.token),
        {
          body: {
            type: InteractionResponseType.ChannelMessageWithSource,
            data: { content: "Again" },
          },
          auth: false,
        },
      ),
    );
    await button.editReply("Done");
  });

  expect(second).toBe(40060);
  expect(contents()).toEqual(["panel", "Done"]);
});

it("finds the newest of several messages the bot wrote", async () => {
  const { discord, general } = await press(async (button) => {
    await button.reply("Step 1");
    await button.followUp("Step 2");
  });

  const found = await discord.waitForMessage(general, "Step");

  expect(found.content).toBe("Step 2");
});
