/** What a test says Discord answers, with `answerWith`: which answer counts, and until when. */
import {
  Client,
  Events,
  GatewayIntentBits,
  Routes,
  type DiscordAPIError,
  type RateLimitError,
} from "discord.js";
import { expect, it } from "vitest";
import {
  createDiscord,
  Permission,
  respond,
  type RestResponse,
} from "../src/index.js";

/** `!post` sends "posted" to the channel. `outcomes` is what became of each. */
async function start() {
  const discord = await createDiscord();
  const server = discord.guild("SIN");
  const general = discord.textChannel(server, "general");
  const alice = discord.member(server, "Alice");
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    ...discord.clientOptions,
    rest: {
      ...discord.clientOptions.rest,
      retries: 0,
      rejectOnRateLimit: () => true,
    },
  });
  const outcomes: unknown[] = [];
  client.on(Events.MessageCreate, async (message) => {
    if (message.content !== "!post" || !message.channel.isSendable()) return;
    await message.channel.send("posted").then(
      () => outcomes.push("posted"),
      (error: DiscordAPIError) => outcomes.push(error),
    );
  });
  await discord.start(client, { permissions: Permission.SendMessages });
  const post = async () => {
    alice.post(general, { content: "!post" });
    await discord.waitForIdle();
    return outcomes.at(-1);
  };
  const answer = (response: RestResponse) =>
    discord.answerWith("POST", "/channels/:id/messages", response);
  const history = (channelId: string) =>
    client.rest.get(Routes.channelMessages(channelId));
  return { discord, general, post, answer, history };
}

it("goes by the latest answer, and by the one before once that is undone", async () => {
  const { post, answer } = await start();
  const recover = answer(respond.serverError(503));
  const allow = answer(respond.error(403, 50013, "Missing Permissions"));

  expect(await post()).toMatchObject({ status: 403 });
  allow();
  expect(await post()).toMatchObject({ status: 503 });
  recover();
  expect(await post()).toBe("posted");
});

it("undoes the answer it was asked to, not the latest", async () => {
  const { post, answer } = await start();
  const recover = answer(respond.serverError(503));
  answer(respond.error(403, 50013, "Missing Permissions"));

  recover();

  expect(await post()).toMatchObject({ status: 403 });
});

it("drops a one-time answer once given, and keeps a later one", async () => {
  const { discord, general, post, history } = await start();
  discord["mock"].use(
    "POST",
    "/channels/:id/messages",
    () => respond.serverError(503),
    { once: true },
  );
  discord.answerWith(
    "GET",
    "/channels/:id/messages",
    respond.error(403, 50001, "Missing Access"),
  );

  expect(await post()).toMatchObject({ status: 503 });
  expect(await post()).toBe("posted");
  await expect(history(general.id)).rejects.toMatchObject({ status: 403 });
});

it("tells the bot which kind of rate limit it hit", async () => {
  const { post, answer } = await start();

  // The global one last: discord.js sends nothing until it is over.
  answer(respond.rateLimited({ retryAfter: 0.1, scope: "shared" }));
  const shared = (await post()) as RateLimitError;
  answer(respond.rateLimited({ retryAfter: 0.1, global: true }));
  const everything = (await post()) as RateLimitError;

  expect(everything).toMatchObject({ global: true, scope: "global" });
  expect(shared).toMatchObject({ global: false, scope: "shared" });
});

it("logs a dropped connection as one, not as a request still waiting", async () => {
  const { discord, post, answer } = await start();
  answer(respond.connectionClosed());

  await post();

  expect(discord["mock"].journal.print()).toContain(
    '"posted" → connection dropped',
  );
});
