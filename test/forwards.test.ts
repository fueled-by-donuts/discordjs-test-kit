import { once } from "node:events";
import {
  ActionRowBuilder,
  AttachmentFlags,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  MessageReferenceType,
  MessageType,
  PollLayoutType,
  Routes,
  type DiscordAPIError,
  type Message,
  type TextChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

async function world(permissions = Permission.ManageChannels) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const news = discord.textChannel(server, "news");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  await discord.start(client, {
    permissions: permissions | Permission.AttachFiles | Permission.SendPolls,
  });
  const text = (id: string) => client.channels.cache.get(id) as TextChannel;
  return {
    discord,
    news,
    general,
    alice,
    client,
    source: text(news.id),
    target: text(general.id),
  };
}

const PIZZA = {
  question: { text: "Pizza?" },
  answers: [{ text: "Yes" }],
  duration: 1,
  allowMultiselect: false,
  layoutType: PollLayoutType.Default,
};

/** The code `request` was refused with. */
const refusal = (request: Promise<unknown>) =>
  request.then(
    () => "accepted",
    (error: DiscordAPIError) => error.code,
  );

it("forwards a message with a copy of what it shows", async () => {
  // Arrange
  const { discord, general, source, target } = await world();
  const button = new ButtonBuilder()
    .setCustomId("join")
    .setLabel("Join")
    .setStyle(ButtonStyle.Primary);
  const original = await source.send({
    content: "Raid at eight",
    embeds: [{ title: "Raid" }],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(button).toJSON(),
    ],
    files: [{ attachment: Buffer.from("map"), name: "map.txt" }],
  });
  // discord.js writes a forward's copy over the original it has cached (Message#_patch).
  const fileId = original.attachments.first()!.id;

  // Act
  const forwarded = await original.forward(target);

  // Assert
  expect(forwarded.content).toBe("");
  expect(forwarded.flags.has(MessageFlags.HasSnapshot)).toBe(true);
  expect(forwarded.reference).toMatchObject({
    type: MessageReferenceType.Forward,
    channelId: source.id,
    messageId: original.id,
  });
  const copy = forwarded.messageSnapshots.first()!;
  expect(copy.content).toBe("Raid at eight");
  expect(copy.embeds[0]!.title).toBe("Raid");
  const file = copy.attachments.first()!;
  expect(file.id).not.toBe(fileId);
  expect(await (await fetch(file.url)).text()).toBe("map");
  const [stored] = discord.messages(general);
  expect(stored!.message_snapshots![0]!.message.components).toMatchObject([
    { components: [{ label: "Join", disabled: true }] },
  ]);
  await expect(discord.waitForMessage(general, "Raid at eight")).resolves.toBe(
    stored,
  );
});

it("forwards a forward as the first one's copy, and never edits it", async () => {
  // Arrange
  const { source, target } = await world();
  const original = await source.send("Raid at eight");
  const forwarded = await original.forward(source);

  // Act
  const again = await forwarded.forward(target);
  const edited = await refusal(again.edit("Raid at nine"));

  // Assert
  expect(again.reference!.messageId).toBe(forwarded.id);
  expect(again.messageSnapshots.first()!.content).toBe("Raid at eight");
  expect(edited).toBe(160013);
});

it("refuses a forward with something to say, of a poll, or of a message it can't read", async () => {
  // Arrange
  const { discord, news, source, target } = await world();
  const original = await source.send("Raid at eight");
  const poll = await source.send({ poll: PIZZA });

  // Act
  const withText = await refusal(
    target.send({ content: "Look", forward: { message: original } }),
  );
  const ofPoll = await refusal(poll.forward(target));
  const gone = await refusal(
    target.send({
      forward: { message: "123456789012345678", channel: source },
    }),
  );
  discord.deny(news, "bot", Permission.ReadMessageHistory);
  const unreadable = await refusal(original.forward(target));

  // Assert
  expect(withText).toBe(160011);
  expect(ofPoll).toBe(50035);
  expect(gone).toBe(50035);
  expect(unreadable).toBe(160009);
});

it("refuses to forward out of an age-restricted channel, except into another", async () => {
  // Arrange
  const { source, target } = await world();
  await source.setNSFW(true);
  const original = await source.send("Raid at eight");

  // Act
  const refused = await refusal(original.forward(target));
  await target.setNSFW(true);
  const accepted = await refusal(original.forward(target));

  // Assert
  expect(refused).toBe(160010);
  expect(accepted).toBe("accepted");
});

it("refuses to forward a message whose content the bot can't read", async () => {
  // Arrange
  const discord = await createDiscord({ privilegedIntents: [] });
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
    ...discord.clientOptions,
  });
  await discord.start(client);
  const heard = once(client, Events.MessageCreate) as Promise<[Message]>;
  alice.post(general, { content: "secret plans" });
  const [theirs] = await heard;

  // Act
  const forwarded = await refusal(
    theirs.forward(client.channels.cache.get(general.id) as TextChannel),
  );

  // Assert
  expect(forwarded).toBe(160014);
});

it("sends a reply to a deleted message only when told it may be gone", async () => {
  // Arrange
  const { target } = await world();
  const original = await target.send("Raid at eight");
  await original.delete();
  const reply = (failIfNotExists: boolean) =>
    target.send({
      content: "Count me in",
      reply: { messageReference: original.id, failIfNotExists },
    });

  // Act
  const sent = await reply(false);
  const refused = await refusal(reply(true));

  // Assert
  expect(sent.type).toBe(MessageType.Reply);
  expect(sent.reference).toBeNull();
  expect(refused).toBe(50035);
});

it("refuses a reply to another channel's message", async () => {
  // Arrange
  const { client, source, target } = await world();
  const elsewhere = await source.send("Raid at eight");

  // Act
  const reply = client.rest.post(Routes.channelMessages(target.id), {
    body: {
      content: "Count me in",
      message_reference: { message_id: elsewhere.id, channel_id: source.id },
    },
  });

  // Assert
  await expect(reply).rejects.toMatchObject({
    code: 50035,
    rawError: {
      errors: {
        message_reference: {
          _errors: [{ code: "REPLIES_CANNOT_REFERENCE_OTHER_CHANNEL" }],
        },
      },
    },
  });
});

it("lets the bot answer a poll's result, and refuses to forward it", async () => {
  // Arrange
  const { client, source, target } = await world();
  const poll = await source.send({ poll: PIZZA });
  const announced = once(client, Events.MessageCreate) as Promise<[Message]>;
  await poll.poll!.end();
  const [result] = await announced;

  // Act
  const reply = await refusal(result.reply("Pizza it is"));
  const forward = await refusal(result.forward(target));

  // Assert
  expect(result.type).toBe(MessageType.PollResult);
  expect(reply).toBe("accepted");
  expect(forward).toBe(50035);
});

it("forwards a file with the description and spoiler an edit gave it", async () => {
  // Arrange
  const { client, source, target } = await world();
  const sent = await source.send({
    files: [
      { attachment: Buffer.from("x"), name: "map.txt", description: "First" },
    ],
  });
  const [map] = [...sent.attachments.values()];
  await client.rest.patch(Routes.channelMessage(source.id, sent.id), {
    body: {
      attachments: [{ id: map!.id, description: "Second", is_spoiler: true }],
    },
  });

  // Act
  const forward = await sent.forward(target);

  // Assert
  const [copy] = [...forward.messageSnapshots.first()!.attachments!.values()];
  expect(copy!.description).toBe("Second");
  expect(copy!.flags.has(AttachmentFlags.IsSpoiler)).toBe(true);
});
