/** The ids of commands a bot registers from a saved list (test guild, 2026-12-31). */
import { once } from "node:events";
import {
  ApplicationCommandOptionType,
  Client,
  Events,
  GatewayIntentBits,
  Routes,
  type APIApplicationCommand,
} from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";

let mock: DiscordMock;
let client: Client;

beforeEach(async () => {
  mock = await createDiscordMock();
  mock.createGuild("g");
  client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
});

afterEach(async () => {
  await client.destroy();
  await mock.close();
});

const saved = (name: string, id?: string) => ({
  ...(id === undefined ? {} : { id }),
  name,
  description: "x",
});
const route = () => Routes.applicationCommands(client.application!.id);
const put = (body: unknown[]) =>
  client.rest.put(route(), { body }) as Promise<APIApplicationCommand[]>;

it("gives each new command its own id, whatever id its saved file has", async () => {
  for (const name of ["one", "two"])
    await client.rest.post(route(), {
      body: { ...saved(name, ""), application_id: "", version: "" },
    });

  const commands = await client.application!.commands.fetch();

  expect(commands.map((c) => c.name)).toEqual(["one", "two"]);
  expect(commands.every((c) => c.applicationId === client.user!.id)).toBe(true);
});

it("keeps a command's id when an edit's body names another", async () => {
  const [one] = await put([saved("one")]);

  const edited = await client.rest.patch(
    Routes.applicationCommand(client.application!.id, one!.id),
    { body: { ...saved("one", "123456789012345678"), application_id: "5" } },
  );

  expect(edited).toMatchObject({
    id: one!.id,
    application_id: client.application!.id,
  });
});

it("renames the command whose id a list gives", async () => {
  const [one, two] = await put([saved("one"), saved("two")]);

  const swapped = await put([saved("one", two!.id), saved("two")]);

  expect(swapped[0]!.id).toBe(two!.id);
  expect([one!.id, two!.id]).not.toContain(swapped[1]!.id);
});

it.each([
  ["", '0.id[NUMBER_TYPE_COERCE]: Value "" is not snowflake.'],
  ["123456789012345678", "0[APPLICATION_COMMANDS_INVALID_ID]"],
])("refuses a list with the id %j", async (id, problem) => {
  await expect(put([saved("one", id)])).rejects.toThrow(problem);
});

it("refuses a list that gives an id twice", async () => {
  const [one] = await put([saved("one")]);

  await expect(
    put([saved("one", one!.id), saved("two", one!.id)]),
  ).rejects.toThrow("1[APPLICATION_COMMANDS_DUPLICATE_ID]");
});

it("leaves autocomplete out of an option that can't suggest", async () => {
  const { User, String: Text } = ApplicationCommandOptionType;
  const option = (type: number, name: string) => ({
    type,
    name,
    description: "x",
    autocomplete: true,
  });

  const [command] = await put([
    { ...saved("one"), options: [option(User, "who"), option(Text, "what")] },
  ]);

  expect(command!.options).toEqual([
    { type: User, name: "who", description: "x" },
    option(Text, "what"),
  ]);
});
