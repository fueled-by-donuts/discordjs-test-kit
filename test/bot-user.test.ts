import { once } from "node:events";
import {
  ApplicationFlags,
  Client,
  Events,
  GatewayIntentBits,
  OAuth2Scopes,
  PermissionsBitField,
  Routes,
} from "discord.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDiscordMock, type DiscordMock } from "../src/internal/mock.js";

let mock: DiscordMock;
let client: Client;

beforeEach(async () => {
  mock = await createDiscordMock();
});

afterEach(async () => {
  await client?.destroy();
  await mock.close();
});

async function login() {
  mock.createGuild("g");
  client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...mock.clientOptions,
  });
  const ready = once(client, Events.ClientReady);
  await client.login(mock.token);
  await ready;
}

// A 1x1 PNG, as discord.js sends an image: a data URI.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

it("renames the bot and hears its own user update", async () => {
  // Arrange
  await login();
  const updated = once(client, Events.UserUpdate);

  // Act
  await client.user!.setUsername("Ladder Bot");

  // Assert
  const [, after] = await updated;
  expect(after.username).toBe("Ladder Bot");
});

it("sets the bot's avatar from image data", async () => {
  // Arrange
  await login();

  // Act
  const user = await client.user!.setAvatar(PNG);

  // Assert
  expect(user.avatar).toMatch(/^[0-9a-f]{32}$/);
});

it("sets the bot's avatar from a file, which discord.js sends as image/jpg", async () => {
  // Arrange
  await login();

  // Act
  const user = await client.user!.setAvatar(
    Buffer.from(PNG.split(",")[1]!, "base64"),
  );

  // Assert
  expect(user.avatar).toMatch(/^[0-9a-f]{32}$/);
});

/** What Discord sends the bot from now on, in order. */
function heard() {
  const events: string[] = [];
  client.on(Events.Raw, (packet: { t: string | null }) => {
    if (packet.t) events.push(packet.t);
  });
  return events;
}

it("sets the app's icon, which becomes the bot's avatar too", async () => {
  // Arrange
  await login();
  const events = heard();

  // Act
  const app = await client.application!.edit({
    icon: Buffer.from(PNG.split(",")[1]!, "base64"),
  });
  await mock.waitForIdle();

  // Assert
  expect(app.icon).toMatch(/^[0-9a-f]{32}$/);
  expect(client.user!.avatar).toBe(app.icon);
  expect(events).toEqual(["USER_UPDATE", "GUILD_MEMBER_UPDATE"]);
});

it("takes the app's icon away, and the bot's avatar with it", async () => {
  // Arrange
  await login();
  await client.application!.edit({ icon: PNG });

  // Act
  const app = await client.application!.edit({ icon: null });
  await mock.waitForIdle();

  // Assert
  expect([app.icon, client.user!.avatar]).toEqual([null, null]);
});

it("leaves the app's icon alone when the bot changes its avatar", async () => {
  // Arrange
  await login();
  const events = heard();

  // Act
  await client.user!.setAvatar(PNG);
  await mock.waitForIdle();
  const app = await client.application!.fetch();

  // Assert
  expect(app.icon).toBeNull();
  expect(events).toEqual(["USER_UPDATE", "GUILD_MEMBER_UPDATE"]);
});

// Neither holds a picture: text claiming to be a PNG, and a PNG cut after its first 8 bytes.
const BROKEN = [
  "data:image/png;base64,AAAA",
  "data:image/png;base64,iVBORw0KGgo=",
];

it.each(BROKEN)(
  "refuses a broken picture as the app's icon: %s",
  async (icon) => {
    // Arrange
    await login();

    // Act
    const edited = client.application!.edit({ icon });

    // Assert
    await expect(edited).rejects.toMatchObject({
      code: 50035,
      rawError: {
        errors: {
          icon: {
            _errors: [{ code: "IMAGE_INVALID", message: "Invalid image data" }],
          },
        },
      },
    });
  },
);

it.each(BROKEN)(
  "takes the bot's avatar away for a broken one: %s",
  async (avatar) => {
    // Arrange
    await login();
    await client.user!.setAvatar(PNG);

    // Act
    const user = await client.user!.setAvatar(avatar);

    // Assert
    expect(user.avatar).toBeNull();
  },
);

it("ignores a picture that isn't image data, as Discord does", async () => {
  // Arrange
  await login();
  const { icon } = await client.application!.edit({ icon: PNG });

  // Act
  const body = { icon: "https://example.com/icon.png" };
  await client.rest.patch(Routes.currentApplication(), { body });

  // Assert
  expect((await client.application!.fetch()).icon).toBe(icon);
});

it("refuses a one-letter username", async () => {
  // Arrange
  await login();

  // Act
  const renamed = client.user!.setUsername("x");

  // Assert
  await expect(renamed).rejects.toMatchObject({ code: 50035 });
});

it("answers the gateway url without authentication", async () => {
  // Arrange
  await login();

  // Act
  const gateway = (await client.rest.get(Routes.gateway(), {
    auth: false,
  })) as { url: string };

  // Assert
  expect(gateway.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+/);
});

it("answers the bot's application on the OAuth2 route too", async () => {
  // Arrange
  await login();

  // Act
  const app = (await client.rest.get(Routes.oauth2CurrentApplication())) as {
    id: string;
  };

  // Assert
  expect(app.id).toBe(client.user!.id);
});

it("describes the bot's application: its servers, and the intents turned on for it", async () => {
  await login();

  const application = await client.application!.fetch();

  expect(application).toMatchObject({
    approximateGuildCount: 1,
    approximateUserInstallCount: 0,
    botPublic: true,
  });
  // By bits: with discord-api-types 0.38.65, discord.js 14.26.4's toArray() adds "None".
  expect(application.flags.bitfield).toBe(
    ApplicationFlags.GatewayPresenceLimited |
      ApplicationFlags.GatewayGuildMembersLimited |
      ApplicationFlags.GatewayMessageContentLimited,
  );
});

it("sets the bot's banner, keeps it when the next one isn't a picture, and takes it away", async () => {
  // Arrange
  await login();

  // Act
  const { banner } = await client.user!.setBanner(PNG);
  await client.rest.patch(Routes.user(), { body: { banner: "nope" } });
  const fetched = (await client.user!.fetch()).banner;
  const none = (await client.user!.setBanner(null)).banner;

  // Assert
  expect(banner).toMatch(/^[0-9a-f]{32}$/);
  expect([fetched, none]).toEqual([banner, null]);
});

it("edits the app's tags and how it's added to a server", async () => {
  // Arrange
  await login();

  // Act
  const app = await client.application!.edit({
    tags: ["games", "ladder"],
    installParams: {
      scopes: [OAuth2Scopes.Bot],
      permissions: new PermissionsBitField("SendMessages"),
    },
  });

  // Assert
  expect(app.tags).toEqual(["games", "ladder"]);
  expect(app.installParams!.permissions.toArray()).toEqual(["SendMessages"]);
});

// As the test guild answered, 2026-12-31.
it.each([
  ["Must be 5 or fewer in length", { tags: ["1", "2", "3", "4", "5", "6"] }],
  ["Must be 20 or fewer in length", { tags: ["x".repeat(21)] }],
  ["The set already contains this value", { tags: ["a", "a"] }],
  [
    'Value "nope" is not a valid enum value',
    { install_params: { scopes: ["nope"], permissions: "0" } },
  ],
  [
    "Must be 1 or more in length",
    { install_params: { scopes: [], permissions: "0" } },
  ],
  [
    "Install permissions require the bot scope",
    { install_params: { scopes: ["applications.commands"], permissions: "8" } },
  ],
  ["Not a well formed URL", { custom_install_url: "nope" }],
  [
    "mutually exclusive",
    {
      custom_install_url: "https://example.com",
      install_params: { scopes: ["bot"], permissions: "8" },
    },
  ],
])("refuses an app edit with %s", async (why, body) => {
  // Arrange
  await login();

  // Act
  const edited = client.rest.patch(Routes.currentApplication(), { body });

  // Assert
  await expect(edited).rejects.toThrow(why);
});
