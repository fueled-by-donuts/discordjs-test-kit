/**
 * What discord.js hands back for `withResponse: true`: the message behind each kind of answer, as
 * recorded on Discord by github.com/meocord/meocord (pull 977).
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  GatewayIntentBits,
  InteractionResponseType,
  MessageFlags,
  type InteractionCallbackResponse,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../src/index.js";

async function start() {
  const discord = await createDiscord();
  const server = discord.guild("Hangout");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const got: Record<string, InteractionCallbackResponse> = {};
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  client.on("interactionCreate", async (i) => {
    if (i.isChatInputCommand()) {
      const response = await i.deferReply({
        withResponse: true,
        ...(i.commandName === "secret" && { flags: MessageFlags.Ephemeral }),
      });
      got[i.commandName] = response;
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        ["update", "wait"].map((id) =>
          new ButtonBuilder()
            .setCustomId(id)
            .setLabel(id)
            .setStyle(ButtonStyle.Primary),
        ),
      );
      const took =
        response.resource!.message!.createdTimestamp - i.createdTimestamp;
      await i.editReply({ content: `Took ${took >= 0}`, components: [row] });
    } else if (i.isButton() && i.customId === "update") {
      got.update = await i.update({ content: "Updated", withResponse: true });
    } else if (i.isButton()) {
      got.wait = await i.deferUpdate({ withResponse: true });
      await i.editReply("Waited");
    }
  });
  await discord.start(client, {
    commands: ["ping", "secret"].map((name) => ({ name, description: name })),
  });
  return { alice, general, got };
}

it("gives a deferred reply the message that is still loading", async () => {
  const { alice, general, got } = await start();

  const reply = await alice.runCommand(general, "ping");

  expect(reply.content).toBe("Took true");
  const { resource, interaction } = got.ping!;
  expect(resource!.type).toBe(InteractionResponseType.ChannelMessageWithSource);
  expect(resource!.message!.inGuild()).toBe(true);
  expect(interaction).toMatchObject({
    responseMessageId: resource!.message!.id,
    responseMessageLoading: true,
    responseMessageEphemeral: false,
  });
});

it("says a private deferred reply is private", async () => {
  const { alice, general, got } = await start();

  await alice.runCommand(general, "secret");

  expect(got.secret!.interaction).toMatchObject({
    responseMessageLoading: true,
    responseMessageEphemeral: true,
  });
});

it("gives an update its message, and a deferred update none", async () => {
  const { alice, general, got } = await start();
  const reply = await alice.runCommand(general, "ping");

  await alice.click(reply, "update");
  await alice.click(reply, "wait");

  const id = got.ping!.resource!.message!.id;
  expect(got.update!.resource).toMatchObject({
    type: InteractionResponseType.UpdateMessage,
    message: { id, content: "Updated" },
  });
  expect(got.wait!.resource).toBeNull();
  expect(got.wait!.interaction).toMatchObject({
    responseMessageId: id,
    responseMessageLoading: false,
  });
});
