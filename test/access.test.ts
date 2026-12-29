import { once } from "node:events";
import {
  AuditLogEvent,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  MessageType,
  PermissionFlagsBits,
  type GuildTextBasedChannel,
  type TextChannel,
  type ThreadAutoArchiveDuration,
  type ThreadChannel,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission, type Discord } from "../src/index.js";

// What a channel's permissions change, for the bot and for members, through a stock client.

async function world(permissions = 0n, setUp?: (discord: Discord) => void) {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const staff = discord.textChannel(server, "staff");
  const alice = discord.member(server, "alice");
  const bob = discord.member(server, "bob");
  setUp?.(discord);
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildMessageTyping,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
  });
  const heard: string[] = [];
  client.on(Events.Raw, ({ t }: { t: string | null }) => t && heard.push(t));
  const start = async () => {
    await discord.start(client, { permissions });
    heard.length = 0;
  };
  const text = (channel: { id: string }) =>
    client.channels.cache.get(channel.id) as TextChannel;
  return {
    discord,
    server,
    general,
    staff,
    alice,
    bob,
    client,
    heard,
    start,
    text,
  };
}

const TWO_FRAMES =
  "R0lGODlhAQABAIAAAAAAAP///yH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAQABAAACAkQBACH5BAAKAAAALAAAAAABAAEAAAICTAEAOw==";

const code = (number: number) => expect.objectContaining({ code: number });

it("stops a member who can't see a channel, or lacks a permission there, from acting in it", async () => {
  const { discord, general, staff, alice, bob, start, text } = await world();
  discord.deny(staff, "everyone", Permission.ViewChannel);
  discord.allow(staff, bob, Permission.ViewChannel);
  discord.deny(
    general,
    alice,
    Permission.SendMessages |
      Permission.AddReactions |
      Permission.CreateInstantInvite,
  );
  await start();
  discord.allow(staff, "bot", Permission.ViewChannel);
  await text(staff).send("for staff");
  await text(general).send("rules");
  const [secret] = discord.messages(staff);
  const [rules] = discord.messages(general);

  expect(() => alice.post(staff, { content: "hi" })).toThrow(
    "alice can't post in #staff: they can't see it without View Channel",
  );
  expect(() => alice.react(secret!, "👍")).toThrow("they can't see it");
  expect(() => alice.startTyping(staff)).toThrow("they can't see it");
  bob.post(staff, { content: "hello" });

  expect(() => alice.post(general, { content: "hi" })).toThrow(
    "alice can't post in #general: it needs SendMessages",
  );
  expect(() => alice.react(rules!, "👍")).toThrow("it needs AddReactions");
  expect(() => alice.createInvite(general)).toThrow(
    "it needs CreateInstantInvite",
  );
  // Adding to a reaction that's there takes no Add Reactions.
  bob.react(rules!, "👍");
  alice.react(rules!, "👍");
  expect(rules!.reactions?.[0]?.count).toBe(2);
});

it("stops a member without Use Application Commands in the channel from running a command", async () => {
  const { discord, server, general, alice, client, start } = await world();
  discord.deny(general, "everyone", Permission.UseApplicationCommands);
  await start();
  await client.guilds.cache
    .get(server.id)!
    .commands.create({ name: "ping", description: "Ping" });
  await expect(alice.runCommand(general, "ping")).rejects.toThrow(
    "alice can't use /ping in #general: it needs UseApplicationCommands",
  );
});

it("holds a timed-out member to viewing and reading, until the timeout ends", async () => {
  const { discord, server, general, alice, client, start } = await world(
    Permission.ModerateMembers,
  );
  await start();
  const guild = client.guilds.cache.get(server.id)!;
  const member = await guild.members.fetch(alice.id);
  await member.timeout(60_000);

  expect(() => alice.post(general, { content: "hi" })).toThrow(
    /alice can't post in #general: they're timed out until/,
  );
  await member.timeout(null);
  alice.post(general, { content: "sorry" });
  expect(discord.messages(general)).toHaveLength(1);

  // The owner and administrators are exempt.
  const admin = discord.member(server, "Admin", {
    permissions: Permission.Administrator,
  });
  await expect(
    (await guild.members.fetch(admin.id)).timeout(60_000),
  ).rejects.toEqual(code(50013));
});

it("keeps what happens in a channel the bot can't view from the bot", async () => {
  const { discord, staff, alice, heard, start } = await world();
  discord.deny(staff, "bot", Permission.ViewChannel);
  await start();

  const post = alice.post(staff, { content: "secret" });
  alice.react(post, "👍");
  alice.startTyping(staff);
  alice.editMessage(post, "secret, edited");
  alice.deleteMessage(post);
  await discord.waitForIdle();

  expect(heard).toEqual([]);
});

it("hides a channel the bot can't view, and shows it with its threads once the bot can", async () => {
  const { discord, server, staff, client, heard, start, text } = await world(
    Permission.ManageRoles | Permission.CreatePublicThreads,
  );
  const crew = discord.role(server, "crew");
  discord.deny(staff, "everyone", Permission.ViewChannel);
  discord.allow(staff, crew, Permission.ViewChannel);
  await start();

  // Discord's change-log, "Channel Obfuscation is Now Live for All Bots" (2026-11-16).
  expect(text(staff)).toMatchObject({ name: "___hidden___", topic: null });
  expect(Number(text(staff).flags.bitfield) & (1 << 17)).toBeTruthy();
  expect(text(staff).permissionOverwrites.cache.map(({ id }) => id)).toEqual([
    server.id,
  ]);
  await expect(text(staff).send("hi")).rejects.toEqual(code(50001));

  const me = client.guilds.cache.get(server.id)!.members.me!;
  await me.roles.add(crew.id);
  await discord.waitForIdle();
  expect(text(staff).name).toBe("staff");
  expect(heard).not.toContain("THREAD_LIST_SYNC");
  const plans = await text(staff).threads.create({ name: "plans" });

  heard.length = 0;
  await me.roles.remove(crew.id);
  await discord.waitForIdle();
  // Discord says nothing about the channel then.
  expect(heard).not.toContain("CHANNEL_UPDATE");
  await expect(text(staff).send("hi")).rejects.toEqual(code(50001));

  const synced = once(client, Events.ThreadListSync);
  await me.roles.add(crew.id);
  const [threads] = await synced;
  expect([...threads.keys()]).toEqual([plans.id]);
});

it("hides from the bot a private channel it creates without letting itself in", async () => {
  const { server, client, start } = await world(Permission.ManageChannels);
  await start();
  const guild = client.guilds.cache.get(server.id)!;
  const announced = new Promise((resolve) =>
    client.on(
      Events.Raw,
      ({ t, d }) => t === "CHANNEL_CREATE" && resolve(d.name),
    ),
  );
  const channel = await guild.channels.create({
    name: "ticket",
    permissionOverwrites: [
      { id: server.id, deny: [PermissionFlagsBits.ViewChannel] },
    ],
  });
  expect(await announced).toBe("___hidden___");
  await expect(channel.send("Hello")).rejects.toEqual(code(50001));
});

it("gives a channel its category's permissions, until it has its own", async () => {
  const { discord, server, client, start } = await world(
    Permission.ManageChannels | Permission.ManageRoles,
  );
  const tickets = discord.category(server, "Tickets");
  discord.deny(tickets, "everyone", Permission.AttachFiles);
  const old = discord.textChannel(server, "old", tickets);
  await start();
  const guild = client.guilds.cache.get(server.id)!;
  const denied = (id: string) =>
    (guild.channels.cache.get(id) as TextChannel).permissionOverwrites.cache
      .get(server.id)
      ?.deny.toArray();
  const made = await guild.channels.create({ name: "new", parent: tickets.id });
  expect(denied(made.id)).toEqual(["AttachFiles"]);
  expect(denied(old.id)).toEqual(["AttachFiles"]);

  await made.permissionOverwrites.edit(client.user!.id, { EmbedLinks: false });
  discord.deny(tickets, "everyone", Permission.SendMessages);
  await discord.waitForIdle();
  expect(denied(old.id)).toEqual(["SendMessages", "AttachFiles"]);
  expect(denied(made.id)).toEqual(["AttachFiles"]);

  await guild.channels.cache.get(tickets.id)!.delete();
  await discord.waitForIdle();
  expect(guild.channels.cache.get(old.id)).toMatchObject({ parentId: null });
});

it("leaves a bot's embeds out without Embed Links, and refuses a message that's only embeds", async () => {
  const { discord, general, start, text } = await world();
  discord.deny(general, "bot", Permission.EmbedLinks);
  await start();
  const embeds = [{ title: "Welcome" }];

  const sent = await text(general).send({ content: "Hi", embeds });
  expect(sent.embeds).toEqual([]);
  const edited = await sent.edit({ embeds });
  expect(edited).toMatchObject({ embeds: [], editedTimestamp: null });
  await expect(text(general).send({ embeds })).rejects.toEqual(code(50013));
});

it("goes by Send Messages in Threads in a thread, not Send Messages", async () => {
  const { discord, general, alice, start, text } = await world(
    Permission.CreatePublicThreads,
  );
  await start();
  const thread = await text(general).threads.create({ name: "help" });
  const handle = await discord.waitForThread(general, "help");

  discord.deny(general, "everyone", Permission.SendMessages);
  await thread.send("still open");
  alice.post(handle, { content: "yes" });

  discord.deny(general, "everyone", Permission.SendMessagesInThreads);
  await expect(thread.send("hi")).rejects.toEqual(code(50001));
  await expect(thread.setName("closed")).rejects.toEqual(code(50001));
  expect(() => alice.post(handle, { content: "hi" })).toThrow(
    "it needs SendMessagesInThreads",
  );
});

it("changes nothing in an archived thread, which a member's post opens again", async () => {
  const { discord, server, general, alice, client, start, text } = await world(
    Permission.CreatePublicThreads | Permission.AddReactions,
  );
  await start();
  const thread = await text(general).threads.create({ name: "help" });
  const handle = await discord.waitForThread(general, "help");
  const sent = await thread.send("Hi");
  const mine = alice.post(handle, { content: "hello" });
  await thread.setArchived(true);

  await expect(sent.edit("Bye")).rejects.toEqual(code(50083));
  await expect(sent.react("👍")).rejects.toEqual(code(50083));
  await expect(sent.delete()).rejects.toEqual(code(50083));
  expect(() => alice.react(mine, "👍")).toThrow("the thread is archived");
  const reopened = once(client, Events.ThreadUpdate);
  alice.post(handle, { content: "one more thing" });
  expect((await reopened)[1]).toMatchObject({ archived: false });

  const mod = discord.member(server, "Mod", {
    permissions: Permission.ManageThreads,
  });
  mod.lockThread(handle);
  expect(() => alice.post(handle, { content: "hi" })).toThrow("is locked");
  await expect(thread.send("hi")).rejects.toEqual(code(50001));
  mod.post(handle, { content: "Done here." });
});

it("keeps an archived thread's messages and reactions, Manage Messages or not", async () => {
  const { general, start, text } = await world(
    Permission.CreatePublicThreads |
      Permission.AddReactions |
      Permission.ManageMessages,
  );
  await start();
  const thread = await text(general).threads.create({ name: "help" });
  const [one, two] = [await thread.send("1"), await thread.send("2")];
  const reaction = await one.react("👍");
  await thread.setArchived(true);

  await expect(reaction.remove()).rejects.toEqual(code(50083));
  await expect(one.reactions.removeAll()).rejects.toEqual(code(50083));
  await expect(thread.bulkDelete([one, two])).rejects.toEqual(code(50083));
  expect((await thread.messages.fetch()).size).toBe(2);
});

it("refuses a thread duration Discord doesn't have", async () => {
  const { general, start, text } = await world(Permission.CreatePublicThreads);
  await start();
  const { threads } = text(general);
  const odd = 5 as ThreadAutoArchiveDuration;
  const thread = await threads.create({ name: "help" });

  await expect(thread.setAutoArchiveDuration(odd)).rejects.toEqual(code(50035));
  await expect(
    threads.create({ name: "help", autoArchiveDuration: odd }),
  ).rejects.toEqual(code(50035));
  await thread.setAutoArchiveDuration(60);
  expect(thread.autoArchiveDuration).toBe(60);
});

it("tells the bot once of each channel a category's permissions open", async () => {
  const { discord, server, client, start } = await world();
  const category = discord.category(server, "Staff");
  discord.deny(category, "everyone", Permission.ViewChannel);
  const rooms = ["a", "b"].map((name) =>
    discord.textChannel(server, name, category),
  );
  await start();
  const updated: string[] = [];
  client.on(Events.ChannelUpdate, (_, { id }) => updated.push(id));

  discord.allow(category, "bot", Permission.ViewChannel);
  await discord.waitForIdle();
  expect(updated.toSorted()).toEqual(
    [...rooms, category].map(({ id }) => id).toSorted(),
  );
});

it("tells the bot nothing of a forum post its author lacked a permission for", async () => {
  const { discord, server, alice, client, start } = await world();
  const forum = discord.forum(server, "help");
  discord.deny(forum, alice, Permission.AttachFiles);
  await start();
  const heard: string[] = [];
  client.on(Events.ThreadCreate, ({ name }) => heard.push(name));

  expect(() =>
    alice.postInForum(forum, {
      title: "Crash",
      files: [{ name: "log.txt", data: Buffer.from("boom") }],
    }),
  ).toThrow("AttachFiles");
  await discord.waitForIdle();
  expect(heard).toEqual([]);
});

it("lets a bot reopen a member's thread, sending settings back as they were, and change nothing else", async () => {
  const { discord, general, alice, client, start } = await world();
  await start();
  const handle = alice.startThread(general, "help");
  await discord.waitForIdle();
  discord.autoArchive(handle);
  const thread = (await client.channels.fetch(handle.id)) as ThreadChannel;

  await thread.edit({ archived: false, locked: false, flags: 0 });
  expect(thread.archived).toBe(false);
  await expect(thread.setName("mine now")).rejects.toEqual(code(50001));
  await expect(thread.setArchived(true)).rejects.toEqual(code(50001));
});

it("lets a thread's creator lock it, and then nothing but edit what they wrote", async () => {
  const { discord, general, alice, start, text } = await world(
    Permission.CreatePublicThreads,
  );
  await start();
  const thread = await text(general).threads.create({ name: "help" });
  const sent = await thread.send("Hi");
  await thread.setLocked(true);

  await sent.edit("Closed");
  await expect(thread.send("hi")).rejects.toEqual(code(50001));
  await expect(thread.setArchived(true)).rejects.toEqual(code(50001));
  await expect(thread.setLocked(false)).rejects.toEqual(code(50001));

  const closed = await text(general).threads.create({ name: "closed" });
  await closed.edit({ archived: true, locked: true });
  await expect(closed.send("hi")).rejects.toEqual(code(50001));
  await expect(closed.setArchived(false)).rejects.toEqual(code(160005));

  alice.startThread(general, "hers");
  await discord.waitForIdle();
  const hers = text(general).threads.cache.find((t) => t.name === "hers")!;
  await expect(hers.setLocked(true)).rejects.toEqual(code(50001));
});

it("closes a private thread to a bot that left it", async () => {
  const { general, start, text } = await world(Permission.CreatePrivateThreads);
  await start();
  const thread = (await text(general).threads.create({
    name: "ticket",
    type: ChannelType.PrivateThread,
  })) as ThreadChannel;
  await thread.leave();
  await expect(thread.send("hi")).rejects.toEqual(code(50001));
  await expect(thread.join()).rejects.toEqual(code(50001));
});

it("writes what Discord does: a thread started, its first line, a new name, a pin", async () => {
  const { discord, general, start, text } = await world(
    Permission.CreatePublicThreads | Permission.PinMessages,
  );
  await start();
  const types = async (channel: GuildTextBasedChannel) =>
    [...(await channel.messages.fetch()).values()]
      .toReversed()
      .map(({ type }) => type);

  const thread = await text(general).threads.create({ name: "help" });
  await thread.setName("solved");
  expect(await types(thread)).toEqual([4]);
  const notice = await text(general).messages.fetch(thread.id);
  expect(notice).toMatchObject({ type: 18, content: "help", system: true });

  const post = await text(general).send("Rules");
  const started = await post.startThread({ name: "about the rules" });
  expect(await types(started)).toEqual([21]);
  await post.pin();
  expect(await types(text(general))).toEqual([18, 0, 6]);

  // No bot wrote these, so a wait for the bot's message passes them by.
  await expect(discord.waitForMessage(general, "help")).rejects.toThrow(
    "no message in #general",
  );
});

it("keeps a server emoji's id in a reaction, and refuses what isn't an emoji", async () => {
  const { discord, server, general, alice, client, start, text } = await world(
    Permission.AddReactions,
  );
  await start();
  const pog = discord.owner(server).addEmoji("pog");
  const message = await text(general).send("Pick a role");
  const [shown] = discord.messages(general);

  await message.react(`<:pog:${pog.id}>`);
  const added = once(client, Events.MessageReactionAdd);
  alice.react(shown!, pog);
  const [reaction] = await added;
  expect(reaction.emoji).toMatchObject({ id: pog.id, name: "pog" });
  const fetched = await message.fetch(true);
  expect(fetched.reactions.cache.get(pog.id)?.count).toBe(2);
  expect([...(await reaction.users.fetch()).keys()]).toEqual([
    client.user!.id,
    alice.id,
  ]);

  const removed = once(client, Events.MessageReactionRemove);
  alice.unreact(shown!, ":pog:");
  expect((await removed)[0].emoji.id).toBe(pog.id);

  await expect(message.react(":thumbsup:")).rejects.toEqual(code(10014));
  expect(() => alice.react(shown!, "pog")).toThrow("it isn't an emoji");
});

it("reacts with an animated server emoji, and refuses more than one emoji", async () => {
  const { general, client, start, text } = await world(
    Permission.AddReactions | Permission.CreateGuildExpressions,
  );
  await start();
  const emoji = await text(general).guild.emojis.create({
    attachment: `data:image/gif;base64,${TWO_FRAMES}`,
    name: "party",
  });
  const message = await text(general).send("Party");

  const reaction = await message.react(emoji);
  expect(reaction.emoji).toMatchObject({ id: emoji.id, animated: true });
  await reaction.users.remove(client.user!.id);
  await expect(message.react("👍👍")).rejects.toEqual(code(10014));
  await expect(message.react("👍 junk")).rejects.toEqual(code(10014));
  await message.react("👩🏽‍💻");
  await message.react("🇨🇦");
});

// Each was sent to the test guild as a reaction (2026-12-29).
it("takes an emoji written as Discord writes it, and refuses the other ways", async () => {
  const { discord, alice, general, start, text } = await world(
    Permission.AddReactions,
  );
  await start();
  const message = await text(general).send("Vote");

  const letters = ["🇦", "🇾", "🇳"];
  const plain = ["❤", "❤\uFE0F", "☑", "©", "1\u20E3", "1\uFE0F\u20E3", "🫩"];
  const joined = ["👁\u200D🗨", "❤\uFE0F\u200D🔥"];
  for (const emoji of [...letters, ...plain, ...joined])
    await message.react(emoji);
  const shown = (await message.fetch(true)).reactions.cache;
  expect([...shown.keys()]).toEqual([...letters, ...plain, ...joined]);

  // Alice presses the first one, as the message shows it.
  const vote = discord.messages(general).at(-1)!;
  alice.react(vote, vote.reactions![0]!.emoji);
  await discord.waitForIdle();
  expect(shown.get("🇦")!.count).toBe(2);

  for (const emoji of [
    "👍\uFE0F",
    "👍\uFE0E",
    "©\uFE0F",
    "❤\u200D🔥",
    "🧑\u200D⚕",
    "👁\uFE0F\u200D🗨\uFE0F",
    "👩\u200D🍕",
    "🎉🏽",
    "🏽",
    "🇾🇳",
    "★",
    "1",
  ])
    await expect(message.react(emoji), emoji).rejects.toEqual(code(10014));
});

it("lets a moderator delete a member's message, and says so in the audit log", async () => {
  const { discord, server, general, alice, client, start } = await world(
    Permission.ViewAuditLog,
  );
  const mod = discord.member(server, "Mod", {
    permissions: Permission.ManageMessages,
  });
  await start();
  const logged = once(client, Events.GuildAuditLogEntryCreate);
  mod.deleteMessage(alice.post(general, { content: "spam" }));

  expect((await logged)[0]).toMatchObject({
    action: AuditLogEvent.MessageDelete,
    executorId: mod.id,
    targetId: alice.id,
  });
  expect(discord.messages(general)).toEqual([]);
});

it("denies in a voice channel too", async () => {
  const { discord, server, alice, start } = await world();
  const lobby = discord.voiceChannel(server, "Lobby");
  await start();
  discord.deny(lobby, "everyone", Permission.Connect);
  expect(() => alice.joinVoice(lobby)).toThrow("can't join Lobby");
});

it("lands two clicks made together, together", async () => {
  const { discord, general, alice, bob, client, start, text } = await world();
  const order: string[] = [];
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton()) return;
    order.push(`${interaction.user.username} in`);
    await new Promise((r) => setTimeout(r, 50));
    order.push(`${interaction.user.username} out`);
    await interaction.reply("ok");
  });
  await start();
  await text(general).send({
    content: "Claim",
    components: [
      {
        type: 1,
        components: [{ type: 2, style: 1, label: "Claim", customId: "claim" }],
      },
    ],
  });
  const [panel] = discord.messages(general);
  await Promise.all([alice.click(panel!, "Claim"), bob.click(panel!, "Claim")]);
  expect(order).toEqual(["alice in", "bob in", "alice out", "bob out"]);
});

it("lets the bot change only the permissions it holds in a channel's category", async () => {
  const { discord, server, client, start } = await world(
    Permission.ManageChannels |
      Permission.ManageRoles |
      Permission.AddReactions,
  );
  const tickets = discord.category(server, "Tickets");
  discord.deny(tickets, "everyone", Permission.AddReactions);
  const ticket = discord.textChannel(server, "ticket", tickets);
  await start();
  const { permissionOverwrites: overwrites } = client.channels.cache.get(
    ticket.id,
  ) as TextChannel;
  const everyone = server.id;

  // Add Reactions stays denied, so only Embed Links changes.
  await overwrites.edit(everyone, { EmbedLinks: false });
  await expect(
    overwrites.edit(everyone, { AddReactions: null }),
  ).rejects.toEqual(code(50013));
  await expect(overwrites.delete(everyone)).rejects.toEqual(code(50013));
  // Editing the channel itself counts what the bot holds in the server too.
  await overwrites.set([]);
  expect(overwrites.cache.size).toBe(0);
});

it("writes a message when the bot adds a member to a thread, or takes them out", async () => {
  const { discord, general, alice, client, start, text } = await world(
    Permission.CreatePublicThreads | Permission.ManageThreads,
  );
  await start();
  const thread = await text(general).threads.create({ name: "plans" });
  await thread.members.add(alice.id);
  await thread.members.remove(alice.id);
  await discord.waitForIdle();
  const written = await thread.messages.fetch();
  expect(
    written.map(({ type, author, mentions }) => [
      type,
      author.id,
      ...mentions.users.keys(),
    ]),
  ).toEqual([
    [MessageType.RecipientRemove, client.user!.id, alice.id],
    [MessageType.RecipientAdd, client.user!.id, alice.id],
  ]);
});

it("lets members start threads, on a message, in a channel or in private", async () => {
  const { discord, general, staff, alice, bob, client, heard, start } =
    await world();
  discord.deny(staff, "everyone", Permission.CreatePublicThreads);
  await start();
  const started: string[] = [];
  client.on(Events.ThreadCreate, (thread, isNew) => {
    started.push(`${thread.name} by ${thread.ownerId} ${isNew}`);
  });

  const question = alice.post(general, { content: "It crashes" });
  expect(() =>
    alice.startThread(question, "Secret", {
      private: true,
    }),
  ).toThrow("always public");
  const onMessage = bob.startThread(question, "Crash");
  const own = alice.startThread(general, "Plans");
  // The bot isn't in a member's private thread, so it hears nothing of it.
  const secret = alice.startThread(general, "Secret", { private: true });
  alice.post(own, { content: "Friday?" });
  alice.post(secret, { content: "a surprise" });
  await discord.waitForIdle();

  expect(onMessage.id).toBe(question.id);
  expect(started).toEqual([
    `Crash by ${bob.id} true`,
    `Plans by ${alice.id} true`,
  ]);
  expect(heard).not.toContain("THREAD_MEMBER_UPDATE");
  expect(client.channels.cache.has(secret.id)).toBe(false);
  const channel = client.channels.cache.get(general.id) as TextChannel;
  const said = (await channel.messages.fetch({ limit: 1 })).first()!;
  expect([said.type, said.content, said.author.id, said.hasThread]).toEqual([
    MessageType.ThreadCreated,
    "Plans",
    alice.id,
    true,
  ]);
  expect(() => bob.post(secret, { content: "?" })).toThrow(/isn't in the/);
  expect(() => bob.startThread(question, "Again")).toThrow(/already has a/);
  expect(() => bob.startThread(staff, "Plans")).toThrow(/CreatePublicThreads/);
});
