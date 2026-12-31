import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EntitlementType,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
  SubscriptionStatus,
} from "discord.js";
import { expect, it } from "vitest";
import { createDiscord } from "../src/index.js";

const DAY = 86_400_000;
const EVENTS = [
  Events.EntitlementCreate,
  Events.EntitlementUpdate,
  Events.EntitlementDelete,
  Events.SubscriptionCreate,
  Events.SubscriptionUpdate,
] as const;

/** A bot whose /plan says which SKUs the interaction carries, and which hears every purchase event. */
async function world() {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "alice");
  const bob = discord.member(server, "bob");
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  const heard: string[] = [];
  for (const event of EVENTS) client.on(event, () => void heard.push(event));
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const skus = interaction.entitlements.map((one) => one.skuId);
    await interaction.reply(skus.join(" ") || "free");
  });
  const start = () =>
    discord.start(client, {
      commands: [
        new SlashCommandBuilder().setName("plan").setDescription("Your plan"),
      ],
    });
  const plan = async (member: typeof alice) =>
    (await member.runCommand(general, "plan")).content;
  return { discord, server, general, alice, bob, client, heard, start, plan };
}

it("gives everyone in the server a subscription one member bought for it", async () => {
  // Arrange
  const { discord, server, alice, bob, client, heard, start, plan } =
    await world();
  const premium = discord.sku("Premium", "server subscription");
  await start();

  // Act
  const before = await plan(bob);
  alice.buy(premium);
  const after = await plan(bob);

  // Assert
  expect([before, after]).toEqual(["free", premium.id]);
  expect(heard).toEqual([
    Events.SubscriptionCreate,
    Events.EntitlementCreate,
    Events.SubscriptionUpdate,
  ]);
  const [entitlement] = (
    await client.application!.entitlements.fetch({ guild: server.id })
  ).values();
  expect(entitlement).toMatchObject({
    userId: alice.id,
    guildId: server.id,
    type: EntitlementType.ApplicationSubscription,
    endsAt: null,
  });
  expect(entitlement!.isActive()).toBe(true);
});

it("keeps a member's own subscription to that member", async () => {
  // Arrange
  const { discord, server, alice, bob, client, start, plan } = await world();
  const plus = discord.sku("Plus", "member subscription");
  await start();

  // Act
  alice.buy(plus);

  // Assert
  expect([await plan(alice), await plan(bob)]).toEqual([plus.id, "free"]);
  expect(
    (await client.application!.entitlements.fetch({ guild: server.id })).size,
  ).toBe(0);
});

it("lets a canceled subscription run to the end of its month", async () => {
  // Arrange
  const { discord, alice, client, heard, start, plan } = await world();
  const plus = discord.sku("Plus", "member subscription");
  await start();
  alice.buy(plus);
  const subscriptions = async () =>
    (
      await client.application!.subscriptions.fetch({
        sku: plus.id,
        user: alice.id,
      })
    ).map((one) => one.status);
  await discord.waitForIdle();
  heard.length = 0;

  // Act
  alice.cancelSubscription(plus);
  const canceled = await plan(alice);
  const ending = await subscriptions();
  await discord.skipTime(31 * DAY);

  // Assert
  expect([canceled, await plan(alice)]).toEqual([plus.id, "free"]);
  expect([ending, await subscriptions()]).toEqual([
    [SubscriptionStatus.Ending],
    [SubscriptionStatus.Inactive],
  ]);
  expect(heard).toEqual([
    Events.SubscriptionUpdate,
    Events.EntitlementUpdate,
    Events.SubscriptionUpdate,
  ]);
  const fetch = (excludeEnded: boolean) =>
    client.application!.entitlements.fetch({ user: alice.id, excludeEnded });
  expect([(await fetch(false)).size, (await fetch(true)).size]).toEqual([1, 0]);
});

it("renews a subscription nobody canceled", async () => {
  // Arrange
  const { discord, alice, client, heard, start, plan } = await world();
  const plus = discord.sku("Plus", "member subscription");
  await start();
  alice.buy(plus);
  await discord.waitForIdle();
  heard.length = 0;

  // Act
  await discord.skipTime(31 * DAY);

  // Assert
  expect(heard).toEqual([Events.SubscriptionUpdate]);
  expect(await plan(alice)).toBe(plus.id);
  const [subscription] = (
    await client.application!.subscriptions.fetch({
      sku: plus.id,
      user: alice.id,
    })
  ).values();
  expect(+subscription!.currentPeriodEndAt!).toBeGreaterThan(Date.now());
});

it("ends a subscription at once, and refunds one", async () => {
  // Arrange
  const { discord, alice, bob, client, heard, start, plan } = await world();
  const plus = discord.sku("Plus", "member subscription");
  await start();
  alice.buy(plus);
  bob.buy(plus);
  await discord.waitForIdle();
  heard.length = 0;

  // Act
  discord.endSubscription(alice, plus);
  discord.refund(bob, plus);

  // Assert
  expect([await plan(alice), await plan(bob)]).toEqual(["free", "free"]);
  expect(heard).toEqual([
    Events.EntitlementUpdate,
    Events.SubscriptionUpdate,
    Events.EntitlementDelete,
    Events.SubscriptionUpdate,
  ]);
  const kept = await client.application!.entitlements.fetch();
  const all = await client.application!.entitlements.fetch({
    excludeDeleted: false,
    cache: false,
  });
  expect([kept.size, all.size]).toEqual([1, 2]);
});

it("sells a consumable again once the bot consumed it", async () => {
  // Arrange
  const { discord, alice, client, start, plan } = await world();
  const votes = discord.sku("10 votes", "consumable");
  await start();
  alice.buy(votes);
  const owned = await plan(alice);
  const again = () => alice.buy(votes);

  // Act and assert
  expect(owned).toBe(votes.id);
  expect(again).toThrow("until the bot consumes the last one");
  const [bought] = (await client.application!.entitlements.fetch()).values();
  await bought!.consume();
  expect(await plan(alice)).toBe("free");
  again();
  expect(await plan(alice)).toBe(votes.id);
});

it("lets the bot make and delete a test entitlement", async () => {
  // Arrange
  const { discord, server, alice, client, heard, start, plan } = await world();
  const premium = discord.sku("Premium", "server subscription");
  await start();
  const { entitlements } = client.application!;

  // Act
  const made = await entitlements.createTest({
    sku: premium.id,
    guild: server.id,
  });
  const during = await plan(alice);
  await entitlements.deleteTest(made);

  // Assert
  expect(made.isTest()).toBe(true);
  expect([during, await plan(alice)]).toEqual([premium.id, "free"]);
  expect(heard).toEqual([Events.EntitlementCreate, Events.EntitlementDelete]);
});

it("lists what the app sells, and refuses a premium button for anything else", async () => {
  // Arrange
  const { discord, general, client, start } = await world();
  const premium = discord.sku("Premium", "server subscription");
  const votes = discord.sku("10 votes", "consumable");
  await start();
  const channel = client.channels.cache.get(general.id)!;
  if (!channel.isSendable()) throw new Error("no channel");
  const offer = (sku: string) =>
    channel.send({
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setStyle(ButtonStyle.Premium).setSKUId(sku),
        ),
      ],
    });

  // Act
  const skus = await client.application!.fetchSKUs();
  await offer(premium.id);

  // Assert
  expect(
    [...skus.values()].map((sku) => [sku.name, sku.type, sku.flags.bitfield]),
  ).toEqual([
    ["Premium", 6, 132],
    ["Premium", 5, 132],
    ["10 votes", 3, 4],
  ]);
  expect(skus.has(votes.id)).toBe(true);
  await expect(offer("1572343051337342976")).rejects.toMatchObject({
    code: 50035,
  });
});

it("says what's wrong when a member can't buy or cancel", async () => {
  // Arrange
  const { discord, alice, bob } = await world();
  const premium = discord.sku("Premium", "server subscription");
  const forever = discord.sku("Lifetime", "one-time purchase");
  alice.buy(premium);
  alice.buy(forever);

  // Act and assert
  expect(() => bob.buy(premium)).toThrow('SIN already has "Premium"');
  expect(() => bob.cancelSubscription(premium)).toThrow("someone else bought");
  expect(() => alice.buy(forever)).toThrow('alice already owns "Lifetime"');
  expect(() => discord.refund(bob, forever)).toThrow("hasn't bought");
  alice.cancelSubscription(premium);
  expect(() => alice.cancelSubscription(premium)).toThrow("already canceled");
});
