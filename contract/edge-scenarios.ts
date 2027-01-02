import {
  ADMIN_NAME,
  EMOJI_NAME,
  NAME,
  NOBODY,
  edgeKit,
  hoursFromNow as at,
  idOf,
  long,
  type Answer,
  type Answers,
} from "./edge-kit.js";
import { PNG } from "./scenarios.js";
import type { Target } from "./targets.js";

const VIEW_CHANNEL = 1n << 10n;
const MANAGE_CHANNELS = 1n << 4n;
const SEND_MESSAGES = 1n << 11n;
const MANAGE_MESSAGES = 1n << 13n;
const CREATE_PUBLIC_THREADS = 1n << 35n;
const CREATE_PRIVATE_THREADS = 1n << 36n;
const SEND_POLLS = 1n << 49n;
const V2 = 1 << 15;
/** IS_SPOILER_CHANNEL: resources/channel#channel-object-channel-flags. */
const SPOILER = 1 << 21;
const LIKE = encodeURIComponent("👍");
const PAST = "2020-01-01T00:00:00.000Z";
const NO_SOUND = "data:audio/ogg;base64,AAAA";
const STILL_GIF =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const TWO_FRAME_GIF =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAQABAAACAkQBACH5BAAKAAAALAAAAAABAAEAAAICTAEAOw==";

const text = (id?: number) => ({ type: 10, content: "x", id });
const button = (more: object = {}) => ({
  type: 2,
  style: 1,
  label: "b",
  custom_id: "a",
  ...more,
});
const row = (...components: object[]) => ({ type: 1, components });
const poll = (more: object = {}) => ({
  question: { text: "q" },
  answers: [{ poll_media: { text: "a" } }, { poll_media: { text: "b" } }],
  ...more,
});
const ids = (from: string, count: number) =>
  Array.from({ length: count }, (_, i) => String(BigInt(from) + BigInt(i)));

/** A scheduled event at a place, tomorrow. */
const event = (name: string, more: object = {}) => ({
  name,
  privacy_level: 2,
  entity_type: 3,
  scheduled_start_time: at(24),
  scheduled_end_time: at(25),
  entity_metadata: { location: "x" },
  ...more,
});
/** What puts it in a channel instead. */
const inChannel = (channel_id?: string, entity_type = 2) => ({
  entity_type,
  channel_id,
  entity_metadata: undefined,
  scheduled_end_time: undefined,
});

interface Sent {
  id: string;
  type: number;
}

/**
 * Limits, refusals and which of two problems Discord reports first, for a bot with few permissions.
 * The answers are in edges.json: Discord's, which the kit's have to equal.
 */
export async function runEdgeScenarios(target: Target): Promise<Answers> {
  const kit = edgeKit(target, NAME);
  const { app, ask, call, channel, deny, guild, note, run, settle } = kit;
  const me = `${guild}/members/${target.botId}`;
  const messages = (id: string) => `/channels/${id}/messages`;
  /** A channel the bot sees through a role only: without the role, it's hidden. */
  const hideable = async (type: number) => {
    const role = idOf(await call("POST", `${guild}/roles`, { name: NAME }));
    await call("PUT", `${me}/roles/${role}`);
    const view = String(VIEW_CHANNEL);
    const id = await channel(type, {
      permission_overwrites: [
        { id: target.guildId, type: 0, allow: "0", deny: view },
        { id: role, type: 0, allow: view, deny: "0" },
      ],
    });
    return { id, hide: () => call("DELETE", `${me}/roles/${role}`) };
  };

  const lists = [
    `${guild}/channels`,
    `${guild}/roles`,
    `${guild}/scheduled-events`,
    `${guild}/emojis`,
    `${app}/emojis`,
    `${guild}/stickers`,
    `${guild}/soundboard-sounds`,
    `${app}${guild}/commands`,
  ];
  return run(lists, {
    async components() {
      const path = messages(await channel());
      const send = (name: string, ...components: object[]) =>
        ask(`components ${name}`, "POST", path, { flags: V2, components });
      const idsOf = ({ body }: Answer) => {
        const found: number[] = [];
        const walk = (node: unknown): void => {
          if (!node || typeof node !== "object") return;
          const { type, id } = node as { type?: number; id?: number };
          if (type && id) found.push(id);
          Object.values(node).forEach(walk);
        };
        walk((body as { components: unknown }).components);
        return found.sort((a, b) => a - b);
      };
      const nested = await send(
        "nested",
        {
          type: 17,
          components: [
            text(),
            {
              type: 9,
              components: [text(), text()],
              accessory: button(),
            },
            row(button({ custom_id: "b" }), button({ custom_id: "c" })),
          ],
        },
        text(),
      );
      const container = (
        nested.body as { components: { id: number; components: object[] }[] }
      ).components;
      note("components ids", idsOf(nested));
      note(
        "components ids, top level first",
        container.map((c) => c.id),
      );
      note(
        "components ids beside given ones",
        (
          (await send("some ids", text(2), text(), text(1), text())).body as {
            components: { id: number }[];
          }
        ).components.map((c) => c.id),
      );
      await send("same id twice", text(5), text(5));
      await send("forty", ...Array.from({ length: 40 }, () => text()));
      await send("forty-one", ...Array.from({ length: 41 }, () => text()));
      await send("forty-one, nested", {
        type: 17,
        components: Array.from({ length: 40 }, () => text()),
      });
      const message = `${path}/${idOf(nested)}`;
      await ask("components flag taken off", "PATCH", message, {
        flags: 0,
        components: [text()],
      });
      await ask("components all removed", "PATCH", message, { components: [] });
      await ask("button disabled by text", "POST", path, {
        content: "x",
        components: [row(button({ disabled: "yes" }))],
      });
    },

    async messages() {
      const id = await channel();
      const path = messages(id);
      const send = (name: string, body: object) =>
        ask(`message ${name}`, "POST", path, body);
      await send("embed over every limit", {
        embeds: [
          {
            title: long(257),
            description: long(4097),
            footer: { text: long(2049) },
          },
        ],
      });
      await send("four stickers", {
        sticker_ids: [NOBODY, NOBODY, NOBODY, NOBODY],
      });
      await send("same mention twice", {
        content: "x",
        allowed_mentions: { users: [NOBODY, NOBODY] },
      });
      await send("mention of text", {
        content: "x",
        allowed_mentions: { users: ["x"] },
      });
      await send("unknown reference type", {
        content: "x",
        message_reference: { message_id: NOBODY, type: 2 },
      });
      for (const limit of ["0", "101", "x"])
        await ask(`messages limit ${limit}`, "GET", `${path}?limit=${limit}`);
      const sent = idOf(await call("POST", path, { content: "one" }));
      const message = `${path}/${sent}`;
      await ask("publish elsewhere", "POST", `${message}/crosspost`);
      await ask("follow elsewhere", "POST", `/channels/${id}/followers`, {
        webhook_channel_id: id,
      });

      const reactions = `${message}/reactions`;
      const none = `${reactions}/${LIKE}`;
      await ask("reaction not there, own", "DELETE", `${none}/@me`);
      await ask("reaction not there, user's", "DELETE", `${none}/${NOBODY}`);
      await ask("reaction not there, emoji", "DELETE", none);
      await ask("reaction not there, all", "DELETE", reactions);
      await ask("reaction not there, list", "GET", none);
      await ask("reactions limit 0", "GET", `${none}?limit=0`);
      await ask("reactions limit 101", "GET", `${none}?limit=101`);
      await ask("reactions type 2", "GET", `${none}?type=2`);

      const bulk = (name: string, list?: string[]) =>
        ask(`bulk delete ${name}`, "POST", `${path}/bulk-delete`, {
          messages: list,
        });
      await bulk("old", ["1", "2"]);
      await bulk("text", ["x", "y"]);
      await bulk("101", ids(sent, 101));
      await bulk("nothing");
      await bulk("same twice", [sent, sent]);

      const thread = messages(
        idOf(await call("POST", `${message}/threads`, { name: NAME })),
      );
      await call("PATCH", thread.replace("/messages", ""), { name: "renamed" });
      const notices = (await call("GET", thread)).body as Sent[];
      for (const [name, type] of [
        ["thread starter", 21],
        ["thread rename", 4],
      ] as const) {
        const notice = `${thread}/${notices.find((m) => m.type === type)?.id}`;
        await ask(`${name} edited`, "PATCH", notice, { content: "x" });
        await ask(`${name} deleted`, "DELETE", notice);
      }
    },

    async polls() {
      const id = await channel();
      const path = messages(id);
      const made = idOf(await call("POST", path, { poll: poll() }));
      const polls = `/channels/${id}/polls`;
      const voters = `${polls}/${made}/answers`;
      await ask("poll layout 2", "POST", path, {
        poll: poll({ layout_type: 2 }),
      });
      await ask("poll voters of answer 99", "GET", `${voters}/99`);
      await ask("poll voters of answer 0", "GET", `${voters}/0`);
      await ask("poll voters limit 0", "GET", `${voters}/1?limit=0`);
      await ask("poll voters limit 101", "GET", `${voters}/1?limit=101`);
      await ask(
        "poll voters, no message",
        "GET",
        `${polls}/${NOBODY}/answers/1`,
      );
      const plain = idOf(await call("POST", path, { content: "x" }));
      await ask("poll voters, no poll", "GET", `${polls}/${plain}/answers/1`);
      await ask("poll changed", "PATCH", `${path}/${made}`, { poll: poll() });
      await ask("poll added", "PATCH", `${path}/${plain}`, { poll: poll() });
      await ask("poll ended", "POST", `${polls}/${made}/expire`);
      await ask("poll ended again", "POST", `${polls}/${made}/expire`);
      // Discord posts the result some seconds after the end.
      let result: Sent | undefined;
      for (let tries = 0; tries < 30 && !result; tries++) {
        await settle(1_000);
        const list = (await call("GET", `${path}?limit=5`)).body as Sent[];
        result = list.find((m) => m.type === 46);
      }
      await ask("poll result, reply", "POST", path, {
        content: "x",
        message_reference: { message_id: result?.id },
      });
      await ask("poll result, edited", "PATCH", `${path}/${result?.id}`, {
        content: "x",
      });
    },

    /** A bad request and a missing permission at once. */
    async bothWrong() {
      const id = await channel();
      const path = messages(id);
      const both = (name: string, method: string, to: string, body?: object) =>
        ask(`both: ${name}`, method, to, body);
      await deny(id, SEND_MESSAGES);
      await both("long message", "POST", path, { content: long(2001) });
      await both("long button", "POST", path, {
        content: "x",
        components: [row(button({ label: long(81) }))],
      });
      await both("webhook name", "POST", `/channels/${id}/webhooks`, {
        name: "",
      });
      await deny(id, MANAGE_MESSAGES);
      await both("bulk delete of one", "POST", `${path}/bulk-delete`, {
        messages: ["1"],
      });
      await deny(id, SEND_POLLS);
      await both("poll duration", "POST", path, {
        poll: poll({ duration: 0 }),
      });
      await deny(id, MANAGE_CHANNELS);
      await both("channel name", "PATCH", `/channels/${id}`, {
        name: long(101),
      });
      await deny(id, 0n);
      await both(
        "overwrite",
        "PUT",
        `/channels/${id}/permissions/${target.botId}`,
        {
          type: 5,
          allow: "8",
        },
      );
      await both("role", "POST", `${guild}/roles`, {
        name: long(101),
        permissions: "8",
      });
      await both("template", "POST", `${guild}/templates`, {});
      await both("widget", "PATCH", `${guild}/widget`, { enabled: "x" });
      await both("prune", "GET", `${guild}/prune?days=0`);
      await both("bans", "GET", `${guild}/bans?limit=0`);
      await both("ban", "PUT", `${guild}/bans/${NOBODY}`, {
        delete_message_seconds: 604_801,
      });
      await both("ban of nobody", "POST", `${guild}/bulk-ban`, {
        user_ids: [],
      });
      await both("timeout that's over", "PATCH", me, {
        communication_disabled_until: PAST,
      });
      await both("move, not in voice", "PATCH", me, { channel_id: id });
      await both("mute, not in voice", "PATCH", me, { mute: true });

      const hidden = await hideable(0);
      await hidden.hide();
      await ask(
        "hidden channel, invite",
        "POST",
        `/channels/${hidden.id}/invites`,
        {},
      );
      await ask(
        "hidden channel, webhooks",
        "GET",
        `/channels/${hidden.id}/webhooks`,
      );
    },

    async rolesAndMembers() {
      const roles = `${guild}/roles`;
      const members = `${guild}/members`;
      const nobody = `${members}/${NOBODY}`;
      const create = (name: string, body: object) =>
        ask(`role ${name}`, "POST", roles, { name: NAME, ...body });
      const role = idOf(await call("POST", roles, { name: NAME }));
      await create("permissions as text", { permissions: "x" });
      await create("icon", { icon: PNG });
      await create("emoji", { unicode_emoji: "👍" });
      await create("gradient", {
        colors: { primary_color: 1, secondary_color: 2 },
      });
      await ask("role name emptied", "PATCH", `${roles}/${role}`, { name: "" });
      await ask("role everyone given", "PUT", `${me}/roles/${target.guildId}`);
      await ask("role moved, unknown", "PATCH", roles, [
        { id: NOBODY, position: 1 },
      ]);
      await ask("nobody read", "GET", nobody);
      await ask("nobody renamed", "PATCH", nobody, { nick: "x" });
      await ask("nobody's roles", "PATCH", nobody, { roles: [] });
      await ask("nobody given a role", "PUT", `${nobody}/roles/${role}`);
      await ask("nobody's role taken", "DELETE", `${nobody}/roles/${role}`);
      await ask("nobody given nothing", "PUT", `${nobody}/roles/${NOBODY}`);
      await ask("nobody kicked", "DELETE", nobody);
      await ask("nobody timed out", "PATCH", nobody, {
        communication_disabled_until: "x",
      });
      await ask("nobody's voice", "GET", `${guild}/voice-states/${NOBODY}`);
      await ask(
        "own voice, not in",
        "GET",
        `${guild}/voice-states/${target.botId}`,
      );

      await ask("members limit 0", "GET", `${members}?limit=0`);
      await ask("members limit 1001", "GET", `${members}?limit=1001`);
      const search = `${members}/search`;
      await ask("search for nothing", "GET", search);
      await ask("search for empty", "GET", `${search}?query=`);
      await ask("search limit 0", "GET", `${search}?query=a&limit=0`);
      await ask("search limit 1001", "GET", `${search}?query=a&limit=1001`);
      // The start of a name finds it whatever the case; what comes later in it doesn't.
      const { username } = target.client.user!;
      const start = username.slice(0, 4);
      const isMe = (list: { user: { id: string } }[]) =>
        list.some(({ user }) => user.id === target.botId);
      for (const [name, query] of [
        ["start", start],
        ["upper case", start.toUpperCase()],
        ["middle", username.slice(2)],
      ] as const) {
        const { body } = await call(
          "GET",
          `${search}?query=${encodeURIComponent(query)}`,
        );
        note(`search by ${name}`, isMe(body as { user: { id: string } }[]));
        const nonce = `edge-${name}`;
        target.gatewaySend({
          op: 8,
          d: { guild_id: target.guildId, query, limit: 100, nonce },
        });
        const chunk = () =>
          target.dispatches.find(
            ({ t, d }) =>
              t === "GUILD_MEMBERS_CHUNK" &&
              (d as { nonce?: string }).nonce === nonce,
          )?.d as { members: { user: { id: string } }[] } | undefined;
        for (let tries = 0; tries < 50 && !chunk(); tries++)
          await new Promise((r) => setTimeout(r, 100));
        note(`gateway search by ${name}`, isMe(chunk()!.members));
      }
    },

    async channels() {
      const all = `${guild}/channels`;
      const id = await channel();
      const other = await channel();
      const category = await channel(4);
      const category2 = await channel(4);
      const voice = await channel(2);
      const create = (name: string, body: object) =>
        ask(`new channel ${name}`, "POST", all, { name: NAME, ...body });
      await create("without a name", { name: undefined });
      await create("type 99", { type: 99 });
      await create("type DM", { type: 1 });
      await create("type thread", { type: 11 });
      await create("type media", { type: 16 });
      await create("in nothing", { parent_id: NOBODY });
      await create("in a text channel", { parent_id: id });
      await create("category in category", { type: 4, parent_id: category });
      await create("archive after 61", { default_auto_archive_duration: 61 });
      await create("topic 4097", { topic: long(4097) });
      await create("overwrite type 5", {
        permission_overwrites: [{ id: target.botId, type: 5 }],
      });
      await create("overwrite text", {
        permission_overwrites: [{ id: target.botId, type: 1, allow: "x" }],
      });
      const edit = (name: string, body: object, to = id) =>
        ask(`channel ${name}`, "PATCH", `/channels/${to}`, body);
      await edit("topic 1025", { topic: long(1025) });
      await edit("name null", { name: null });
      await edit("nsfw text", { nsfw: "x" });
      await edit("type announcement", { type: 5 });
      await edit("type voice", { type: 2 });
      await edit("type kept", { type: 0 });
      await edit("into nothing", { parent_id: NOBODY });
      await edit("into a text channel", { parent_id: other });
      await edit("into itself", { parent_id: id });
      await edit("archive after 61", { default_auto_archive_duration: 61 });
      await edit("thread slowmode", {
        default_thread_rate_limit_per_user: 21_601,
      });
      await edit("category into category", { parent_id: category2 }, category);
      await edit("category topic", { topic: "x" }, category);
      await edit("voice topic", { topic: "x" }, voice);

      const overwrite = (name: string, on: string, body?: object) =>
        ask(
          `overwrite ${name}`,
          body ? "PUT" : "DELETE",
          `/channels/${id}/permissions/${on}`,
          body,
        );
      const allow = "1024";
      await overwrite("for no member", NOBODY, { type: 1, allow });
      await overwrite("for no role", NOBODY, { type: 0, allow });
      await overwrite("for a role as a member", target.guildId, {
        type: 1,
        allow,
      });
      await overwrite("for a member, no type", target.botId, { allow });
      await overwrite("type 5", target.botId, { type: 5 });
      await overwrite("text", target.botId, { type: 1, allow: "x" });
      await overwrite("deleted, not there", target.botId);
      await overwrite("deleted, nobody's", NOBODY);

      const move = (name: string, ...list: object[]) =>
        ask(`moved ${name}`, "PATCH", all, list);
      await move("nothing", { id: NOBODY, position: 1 });
      await move("into nothing", { id, parent_id: NOBODY });
      await move(
        "two into a category",
        { id, parent_id: category },
        { id: other, parent_id: category },
      );
      await move(
        "two out of none",
        { id, parent_id: null },
        { id: other, parent_id: null },
      );
      await ask(
        "threads of a voice channel",
        "GET",
        `/channels/${voice}/threads/archived/public`,
      );
      await ask(
        "invite to a category",
        "POST",
        `/channels/${category}/invites`,
        {},
      );
      await ask("stage in a voice channel", "POST", "/stage-instances", {
        channel_id: voice,
        topic: "x",
      });
      await ask(
        "sound, not in voice",
        "POST",
        `/channels/${voice}/send-soundboard-sound`,
        {
          sound_id: "1",
        },
      );
    },

    async threads() {
      const id = await channel();
      const message = `${messages(id)}/${idOf(
        await call("POST", messages(id), { content: "x" }),
      )}`;
      const threads = `/channels/${id}/threads`;
      const start = (name: string, body: object, path = threads) =>
        ask(`thread ${name}`, "POST", path, body);
      await deny(id, CREATE_PUBLIC_THREADS);
      await start(
        "not allowed, on a message",
        { name: "x" },
        `${message}/threads`,
      );
      await start(
        "not allowed, empty name",
        { name: "" },
        `${message}/threads`,
      );
      await start("not allowed, public", { name: "x", type: 11 });
      await deny(id, CREATE_PRIVATE_THREADS);
      await start("not allowed, private", { name: "x", type: 12 });
      await deny(id, 0n);
      await start(
        "on no message",
        { name: "x" },
        `${messages(id)}/${NOBODY}/threads`,
      );
      await start("without a name", { type: 11 });
      await start("slowmode", {
        name: "x",
        type: 11,
        rate_limit_per_user: 21_601,
      });
      await start("type 0", { name: "x", type: 0 });

      const make = async () =>
        `/channels/${idOf(await call("POST", threads, { name: "x", type: 11 }))}`;
      const thread = await make();
      const members = `${thread}/thread-members`;
      await ask("thread, nobody read", "GET", `${members}/${NOBODY}`);
      await ask("thread, nobody added", "PUT", `${members}/${NOBODY}`);
      await ask("thread, nobody removed", "DELETE", `${members}/${NOBODY}`);
      const withMember = "with_member=true";
      note(
        "thread member with member",
        "member" in
          ((await call("GET", `${members}/${target.botId}?${withMember}`))
            .body as object),
      );
      note(
        "thread members with member",
        "member" in
          (
            (await call("GET", `${members}?${withMember}`)).body as object[]
          )[0]!,
      );
      const notThread = `/channels/${id}/thread-members`;
      await ask("members of a channel", "GET", notThread);
      await ask("channel joined", "PUT", `${notThread}/@me`);
      await ask(
        "thread overwrite",
        "PUT",
        `${thread}/permissions/${target.botId}`,
        {
          type: 1,
          allow: "0",
        },
      );
      await ask("invite to a thread", "POST", `${thread}/invites`, {});
      await ask("thread member @me", "GET", `${members}/@me`);
      await ask("thread slowmode below 0", "PATCH", thread, {
        rate_limit_per_user: -1,
      });
      await ask("thread topic", "PATCH", thread, { topic: "x" });

      await call("PATCH", thread, { archived: true });
      await ask("archived thread left", "DELETE", `${members}/@me`);
      await ask("archived thread joined", "PUT", `${members}/@me`);
      await ask(
        "archived thread, member added",
        "PUT",
        `${members}/${target.botId}`,
      );
      const archived = `${threads}/archived/public`;
      for (const limit of [0, 1, 2, 101])
        await ask(
          `archived limit ${limit}`,
          "GET",
          `${archived}?limit=${limit}`,
        );
      await ask("archived before text", "GET", `${archived}?before=x`);
    },

    async forums() {
      const forum = `/channels/${await channel(15)}`;
      const edit = (name: string, body: object) =>
        ask(`forum ${name}`, "PATCH", forum, body);
      const tagged = await call("PATCH", forum, {
        available_tags: [..."abcdef"]
          .map((name): object => ({ name }))
          .concat({ name: "mod", moderated: true }),
      });
      const tags = (
        tagged.body as { available_tags: { id: string }[] }
      ).available_tags.map((tag) => tag.id);
      const emoji = (emoji_id?: string, emoji_name?: string) => ({
        default_reaction_emoji: { emoji_id, emoji_name },
      });
      await edit("reaction unknown", emoji(NOBODY));
      await edit("reaction bad", emoji(undefined, "nope"));
      await edit("reaction both", emoji(NOBODY, "👍"));
      await edit("tags as text", { available_tags: "x" });

      const post = (name: string, body: object) =>
        ask(`post ${name}`, "POST", `${forum}/threads`, {
          name: "x",
          message: { content: "x" },
          ...body,
        });
      const tagsOf = ({ body }: Answer) =>
        (body as { applied_tags?: string[] }).applied_tags?.length;
      await post("six tags", { applied_tags: tags.slice(0, 6) });
      await post("without a message", { message: undefined });
      await post("poll", { message: { poll: poll() } });
      await post("reply", {
        message: { content: "x", message_reference: { message_id: NOBODY } },
      });
      await post("slowmode", { rate_limit_per_user: 21_601 });
      note(
        "post tags kept, one unknown",
        tagsOf(await post("unknown tag", { applied_tags: [NOBODY, tags[0]] })),
      );
      await post("moderated tag", { applied_tags: [tags[6]] });
      const path = `/channels/${idOf(await post("tagged", { applied_tags: [tags[1]] }))}`;
      const retag = (name: string, ...applied_tags: (string | undefined)[]) =>
        ask(`post retagged ${name}`, "PATCH", path, { applied_tags });
      note("post tags kept, retagged", tagsOf(await retag("unknown", NOBODY)));
      await retag("moderated", tags[0], tags[6]);
      await retag("six", ...tags.slice(0, 6));
      await call("PATCH", forum, { flags: 1 << 4 });
      await post("no tag, required", {});
      await post("unknown tag, required", { applied_tags: [NOBODY] });
      await post("empty and untagged, required", { message: {} });
    },

    async invites() {
      const path = `/channels/${await channel()}/invites`;
      const invite = (name: string, body: object) =>
        ask(`invite ${name}`, "POST", path, body);
      await invite("uses 101", { max_uses: 101 });
      await invite("uses below 0", { max_uses: -1 });
      await invite("age below 0", { max_age: -1 });
      await invite("age text", { max_age: "x" });
      await invite("to no stream", { target_type: 1 });
      await invite("to no activity", {
        target_type: 2,
        target_application_id: NOBODY,
      });
      const code = async (body: object) =>
        ((await call("POST", path, body)).body as { code: string }).code;
      const first = await code({});
      note("invite reused", (await code({})) === first);
      const hour = await code({ max_age: 3600 });
      note("invite reused, other age", hour === first);
      note("invite reused, same age", (await code({ max_age: 3600 })) === hour);
      const unique = await code({ unique: true });
      note("invite reused, newest", (await code({})) === unique);
      await ask("invites of a channel", "GET", path);
    },

    async memberSearch() {
      const search = (name: string, body?: object) =>
        ask(`member search ${name}`, "POST", `${guild}/members-search`, body);
      await search("limit 0", { limit: 0 });
      await search("limit 1001", { limit: 1001 });
      await search("sort 9", { sort: 9 });
      await search("user text", { or_query: { user_id: { or_query: ["x"] } } });
      await search("for an unknown filter", { or_query: { nope: 1 } });
    },

    async events() {
      const events = `${guild}/scheduled-events`;
      const voice = await channel(2);

      const made = await ask(
        "new event cover GIF",
        "POST",
        events,
        event(NAME, { image: STILL_GIF }),
      );
      const path = `${events}/${idOf(made)}`;
      const edit = (name: string, body: object) =>
        ask(`event ${name}`, "PATCH", path, body);
      const cover = (answer: Answer) =>
        (answer.body as { image: string | null }).image !== null;
      note("event cover from a GIF", cover(made));
      note(
        "event cover kept, text",
        cover(await edit("cover text", { image: "x" })),
      );
      await edit("cover removed", { image: null });
      note(
        "event name kept, empty",
        ((await edit("name empty", { name: "" })).body as { name: string })
          .name === NAME,
      );
      await edit("into the past", { scheduled_start_time: at(-1) });
      await edit("ending first", { scheduled_end_time: at(1) });
      await edit("end removed", { scheduled_end_time: null });
      await edit("place removed", { entity_metadata: null });
      await edit("status 9", { status: 9 });
      await edit("completed before it starts", { status: 3 });
      await edit("to voice without a channel", { entity_type: 2 });
      await edit("to voice", {
        entity_type: 2,
        entity_metadata: null,
        channel_id: voice,
        scheduled_end_time: null,
      });
      await edit("to a place", {
        entity_type: 3,
        channel_id: null,
        entity_metadata: { location: "y" },
        scheduled_end_time: at(26),
      });
      await ask("event users limit 0", "GET", `${path}/users?limit=0`);
      await ask("event users limit 101", "GET", `${path}/users?limit=101`);
      await edit("started", { status: 2 });
      await edit("active, canceled", { status: 4 });
      await edit("active, scheduled", { status: 1 });
      await edit("completed", { status: 3 });
      await edit("completed, renamed", { name: NAME });
      await edit("completed again", { status: 3 });

      const hidden = await hideable(2);
      const unseen = idOf(
        await call("POST", events, event(NAME, inChannel(hidden.id))),
      );
      await hidden.hide();
      const list = (await call("GET", events)).body as { id: string }[];
      note(
        "hidden event listed",
        list.some(({ id }) => id === unseen),
      );
      await ask("hidden event read", "GET", `${events}/${unseen}`);
      await ask("hidden event edited", "PATCH", `${events}/${unseen}`, {
        name: NAME,
      });

      const gone = idOf(
        await call("POST", events, event(NAME, inChannel(voice))),
      );
      await call("DELETE", `/channels/${voice}`);
      await settle(2_000);
      await ask("event of a deleted channel", "GET", `${events}/${gone}`);
      note(
        "event of a deleted channel sends",
        target.dispatches
          .filter(
            ({ t, d }) =>
              /^GUILD_SCHEDULED_EVENT_(UPDATE|DELETE)$/.test(t) &&
              (d as { id: string }).id === gone,
          )
          .map(({ t, d }) => `${t} ${(d as { status: number }).status}`),
      );
    },

    async expressions() {
      for (const [whose, path] of [
        ["server", `${guild}/emojis`],
        ["app", `${app}/emojis`],
      ] as const) {
        await ask(
          `${whose} emoji, none, bad name`,
          "PATCH",
          `${path}/${NOBODY}`,
          {
            name: "a",
          },
        );
      }
      const gif = async (name: string, image: string) => {
        const { body } = await call("POST", `${guild}/emojis`, {
          name: EMOJI_NAME,
          image,
        });
        note(
          `emoji animated, ${name}`,
          (body as { animated: boolean }).animated,
        );
      };
      await gif("one frame", STILL_GIF);
      await gif("two frames", TWO_FRAME_GIF);

      const sticker = (
        name: string,
        fields: Record<string, string>,
        type?: string,
      ) => {
        const form = new FormData();
        for (const [key, value] of Object.entries(fields))
          form.append(key, value);
        if (type) form.append("file", new Blob(["hello"], { type }), "a.png");
        return ask(`sticker ${name}`, "POST", `${guild}/stickers`, form);
      };
      const fields = { name: NAME, description: "xx", tags: "x" };
      await sticker("without a file", fields);
      await sticker("text file", fields, "text/plain");
      await sticker(
        "too short",
        { name: "a", description: "x", tags: "" },
        "image/png",
      );
      await sticker(
        "too long",
        { name: long(31), description: long(101), tags: long(201) },
        "image/png",
      );

      const sounds = `${guild}/soundboard-sounds`;
      const sound = (name: string, body: object) =>
        ask(`sound ${name}`, "POST", sounds, {
          name: NAME,
          sound: NO_SOUND,
          ...body,
        });
      await sound("with nothing", { name: undefined, sound: undefined });
      await sound("name 1", { name: "a" });
      await sound("name 33", { name: long(33) });
      await sound("volume 2", { volume: 2 });
      await sound("broken", {});
      await sound("empty", { sound: "data:audio/ogg;base64," });
      await sound("picture", { sound: PNG });
      await sound("text", { sound: "x" });
      await sound("unknown emoji", { emoji_id: NOBODY });
      await ask("sound read, unknown", "GET", `${sounds}/${NOBODY}`);
    },

    async commandsAndAccount() {
      const commands = `${app}${guild}/commands`;
      const command = (more: object = {}) => ({
        name: NAME,
        description: "x",
        ...more,
      });
      const copied = await ask(
        "command copied from a server",
        "POST",
        commands,
        command({ guild_id: NOBODY }),
      );
      note(
        "command copied is in this server",
        (copied.body as { guild_id: string }).guild_id === target.guildId,
      );
      await ask("command with nothing", "POST", commands, {});
      await ask(
        "command permissions text",
        "POST",
        commands,
        command({
          default_member_permissions: "x",
        }),
      );
      const others = `/applications/${NOBODY}`;
      await ask("other app's commands", "GET", `${others}/commands`);
      await ask("other app's SKUs", "GET", `${others}/skus`);
      await ask("other app's emojis", "GET", `${others}/emojis`);
      const away = `${app}/guilds/${NOBODY}/commands`;
      await ask("commands of another server", "GET", away);
      await ask("command in another server", "POST", away, command());
      await ask("app description 401", "PATCH", "/applications/@me", {
        description: long(401),
      });
      await ask(
        "app role connection key",
        "PUT",
        `${app}/role-connections/metadata`,
        [{ type: 1, key: "A b", name: "x", description: "x" }],
      );
      await ask("servers limit 0", "GET", "/users/@me/guilds?limit=0");
      await ask("servers limit 201", "GET", "/users/@me/guilds?limit=201");
      await ask("bot name 1", "PATCH", "/users/@me", { username: "a" });
      await ask("DM to itself", "POST", "/users/@me/channels", {
        recipient_id: target.botId,
      });
      await ask("DM to nobody", "POST", "/users/@me/channels", {
        recipient_id: NOBODY,
      });
      await ask("DM without a user", "POST", "/users/@me/channels", {});
      const reply = `/webhooks/${target.botId}/abc/messages/@original`;
      await ask("reply read, bad token", "GET", reply);
      await ask("reply edited, bad token", "PATCH", reply, { content: "x" });
    },
  });
}

/** The same for the bot with moderation permissions. Nothing here acts on a member that exists. */
export async function runAdminEdgeScenarios(target: Target): Promise<Answers> {
  const { ask, call, channel, guild, note, run, settle } = edgeKit(
    target,
    ADMIN_NAME,
  );

  const lists = [
    `${guild}/channels`,
    `${guild}/scheduled-events`,
    `${guild}/auto-moderation/rules`,
    `${guild}/templates`,
  ];
  return run(lists, {
    async webhooks() {
      const id = await channel();
      const category = await channel(4);
      const voice = await channel(2);
      const create = (name: string, body: object, to = id) =>
        ask(`webhook ${name}`, "POST", `/channels/${to}/webhooks`, body);
      await create("name empty", { name: "" });
      await create("name blank", { name: "  " });
      await create("without a name", {});
      await create("name 81", { name: long(81) });
      await create("name with discord", { name: "my discord" });
      await create("name with clyde", { name: "Clyde2" });
      await create("name everyone", { name: "everyone" });
      await create("in a category", { name: "x" }, category);
      const hook = (
        await call("POST", `/channels/${id}/webhooks`, { name: "x" })
      ).body as { id: string; token: string };
      const path = `/webhooks/${hook.id}`;
      const own = `${path}/${hook.token}`;
      await ask("webhook moved to a category", "PATCH", path, {
        channel_id: category,
      });
      await ask("webhook name null", "PATCH", path, { name: null });
      await ask("webhook moved by its token", "PATCH", own, {
        channel_id: voice,
      });
      note(
        "webhook moved by its token went",
        ((await call("GET", path)).body as { channel_id: string })
          .channel_id === voice,
      );
      await ask("webhook read, wrong token", "GET", `${path}/abc`);
      await ask("webhook sent, wrong token", "POST", `${path}/abc`, {
        content: "x",
      });
      await ask("webhook deleted, wrong token", "DELETE", `${path}/abc`);
      await ask("webhook thread text", "POST", `${own}?thread_id=x`, {
        content: "x",
      });
      await call("DELETE", path);
      await ask("webhook deleted again", "DELETE", path);
      await ask("webhook sent after deletion", "POST", own, { content: "x" });
    },

    async automod() {
      const rules = `${guild}/auto-moderation/rules`;
      const block = (custom_message?: string) => ({
        type: 1,
        metadata: { custom_message },
      });
      const rule = (more: object) => ({
        name: ADMIN_NAME,
        event_type: 1,
        trigger_type: 1,
        trigger_metadata: { keyword_filter: ["contractnope"] },
        actions: [block()],
        enabled: false,
        ...more,
      });
      const create = (name: string, more: object) =>
        ask(`rule ${name}`, "POST", rules, rule(more));
      const act = (name: string, type: number, metadata: object) =>
        create(name, { actions: [{ type, metadata }] });
      const watch = (name: string, trigger_metadata: object) =>
        create(name, { trigger_metadata });
      await ask("rule with nothing", "POST", rules, {});
      await create("name 101", { name: long(101) });
      await create("event 9", { event_type: 9 });
      await create("without actions", { actions: undefined });
      await act("action 9", 9, {});
      await act("alert nowhere", 2, {});
      await act("alert in nothing", 2, { channel_id: NOBODY });
      await act("alert in a category", 2, { channel_id: await channel(4) });
      await create("timeout on spam", {
        trigger_type: 3,
        trigger_metadata: {},
        actions: [{ type: 3, metadata: { duration_seconds: 60 } }],
      });
      await watch("keyword 61", { keyword_filter: [long(61)] });
      await watch("keyword empty", { keyword_filter: [""] });
      await watch("regex 261", { regex_patterns: [long(261)] });
      await watch("allowed 61", {
        keyword_filter: ["contractnope"],
        allow_list: [long(61)],
      });
      await create("exempts nobody", {
        exempt_roles: [NOBODY],
        exempt_channels: [NOBODY],
      });
      const made = await create("name empty", {
        name: "",
        actions: [block(long(151))],
      });
      const path = `${rules}/${idOf(made)}`;
      const edit = (name: string, body: object) =>
        ask(`rule edited, ${name}`, "PATCH", path, body);
      // Swept by its name if a run stops here.
      await call("PATCH", path, { name: ADMIN_NAME });
      await edit("name empty", { name: "" });
      await call("PATCH", path, { name: ADMIN_NAME });
      await edit("name null", { name: null });
      await edit("trigger", { trigger_type: 3 });
      await edit("event 2", { event_type: 2 });
      await edit("event 9", { event_type: 9 });
      await edit("no actions", { actions: [] });
      await edit("no keywords", { trigger_metadata: {} });
      await edit("mention limit", {
        trigger_metadata: { mention_total_limit: 5 },
      });
      await edit("enabled null", { enabled: null });
      await edit("exempts nobody", { exempt_roles: [NOBODY] });
      await edit("timeout of nothing", {
        actions: [{ type: 3, metadata: { duration_seconds: 0 } }],
      });
      await edit("message 4000", { actions: [block(long(4000))] });
      await edit("action 4", { actions: [{ type: 4, metadata: {} }] });
    },

    async templates() {
      const templates = `${guild}/templates`;
      const create = (name: string, body: object) =>
        ask(`template ${name}`, "POST", templates, body);
      await create("with nothing", {});
      await create("name 101", { name: long(101) });
      await create("description 121", {
        name: ADMIN_NAME,
        description: long(121),
      });
      const { code } = (await create("made", { name: ADMIN_NAME })).body as {
        code: string;
      };
      await create("second", { name: ADMIN_NAME });
      await create("second, empty name", { name: "" });
      const changed = async (name: string) =>
        note(
          `template changed, ${name}`,
          (
            (await call("GET", `/guilds/templates/${code}`)).body as {
              is_dirty: boolean | null;
            }
          ).is_dirty,
        );
      await changed("new");
      await channel();
      await settle(2_000);
      await changed("after a new channel");
      for (const [name, method, body] of [
        ["edited", "PATCH", { name: "x" }],
        ["edited, empty name", "PATCH", { name: "" }],
        ["synced", "PUT", undefined],
        ["deleted", "DELETE", undefined],
      ] as const)
        await ask(`no template ${name}`, method, `${templates}/nope`, body);
    },

    async newEvents() {
      const events = `${guild}/scheduled-events`;
      const create = (name: string, more: object) =>
        ask(`new event ${name}`, "POST", events, event(ADMIN_NAME, more));
      const voice = await channel(2);
      await ask("new event with nothing", "POST", events, {});
      await create("in the past", { scheduled_start_time: at(-1) });
      await create("ending first", { scheduled_end_time: at(23) });
      await create("without an end", { scheduled_end_time: undefined });
      await create("without a location", { entity_metadata: undefined });
      await create("location 101", {
        entity_metadata: { location: long(101) },
      });
      await create("name 101", { name: long(101) });
      await create("description 1001", { description: long(1001) });
      await create("privacy 1", { privacy_level: 1 });
      await create("type 9", { entity_type: 9 });
      await create("outside, with a channel", { channel_id: voice });
      await create("voice without a channel", inChannel());
      await create("voice in nothing", inChannel(NOBODY));
      await create("stage in a voice channel", inChannel(voice, 1));
      await create("start text", { scheduled_start_time: "x" });
      await create("in six years", {
        scheduled_start_time: at(24 * 365 * 6),
        scheduled_end_time: at(24 * 365 * 6 + 1),
      });
    },

    async moderation() {
      const widget = (name: string, body: object) =>
        ask(`widget ${name}`, "PATCH", `${guild}/widget`, body);
      await widget("channel unknown", { channel_id: NOBODY });
      await widget("channel text", { channel_id: "x" });
      await widget("enabled text", { enabled: "x" });
      await ask("widget off", "GET", `${guild}/widget.json`);
      await ask("vanity link", "GET", `${guild}/vanity-url`);

      const bans = `${guild}/bans`;
      const ban = (name: string, body: object) =>
        ask(`ban ${name}`, "PUT", `${bans}/${NOBODY}`, body);
      await ban("of nobody", {});
      await ban("seconds over a week", { delete_message_seconds: 604_801 });
      await ban("seconds below 0", { delete_message_seconds: -1 });
      await ban("days 8", { delete_message_days: 8 });
      await ask("ban removed, nobody", "DELETE", `${bans}/${NOBODY}`);
      await ask("ban read, not banned", "GET", `${bans}/${target.botId}`);
      await ask("ban removed, not banned", "DELETE", `${bans}/${target.botId}`);
      await ask("bans limit 0", "GET", `${bans}?limit=0`);
      await ask("bans limit 1001", "GET", `${bans}?limit=1001`);
      const bulk = (name: string, body: object) =>
        ask(`bulk ban ${name}`, "POST", `${guild}/bulk-ban`, body);
      await bulk("empty", { user_ids: [] });
      await bulk("nothing", {});
      await bulk("201", { user_ids: ids(NOBODY, 201) });
      await bulk("seconds over a week", {
        user_ids: [NOBODY],
        delete_message_seconds: 604_801,
      });
      const prune = (name: string, query: string) =>
        ask(`prune ${name}`, "GET", `${guild}/prune?${query}`);
      await prune("days 0", "days=0");
      await prune("days 31", "days=31");
      await prune("days text", "days=x");
      await prune("role text", "days=30&include_roles=x");

      const edit = (name: string, who: string, body: object) =>
        ask(`member ${name}`, "PATCH", `${guild}/members/${who}`, body);
      const bot = target.botId;
      await edit("timeout text", bot, { communication_disabled_until: "x" });
      await edit("timeout over", bot, { communication_disabled_until: PAST });
      await edit("nobody timed out", NOBODY, {
        communication_disabled_until: at(1),
      });
      await edit("nobody muted", NOBODY, { mute: true });
      await edit("disconnected, not in voice", bot, { channel_id: null });
      await edit("deafened, not in voice", bot, { deaf: true });
    },

    async channelKinds() {
      const edit = async (name: string, id: string, body: object) => {
        const answer = await ask(
          `channel ${name}`,
          "PATCH",
          `/channels/${id}`,
          body,
        );
        if (answer.status < 300)
          note(`flags, ${name}`, (answer.body as { flags: number }).flags);
      };
      const id = await channel();
      await edit("a spoiler", id, { flags: SPOILER });
      await edit("a spoiler, then adult", id, { nsfw: true });
      await edit("adult, a spoiler", id, { flags: SPOILER });
      await edit("not adult", id, { nsfw: false });
      await edit("requires a tag, text", id, { flags: 1 << 4 });
      await edit("hides downloads, text", id, { flags: 1 << 15 });
      await edit("flags text", id, { flags: "x" });
      await edit("of no flags", id, { flags: null });
      await edit("turned announcement", id, { type: 5 });
      await edit("turned voice", id, { type: 2 });
      await edit("turned 99", id, { type: 99 });
      const voice = await channel(2);
      await edit("a voice spoiler", voice, { flags: SPOILER });
      await edit("voice turned text", voice, { type: 0 });
      const forum = await channel(15);
      await edit("requires a tag, no tags", forum, { flags: 1 << 4 });
    },

    async serverFeatures() {
      const { features } = (await call("GET", guild)).body as {
        features: string[];
      };
      const edit = (name: string, wanted: unknown) =>
        ask(`features ${name}`, "PATCH", guild, { features: wanted });
      await edit("invites paused", [...features, "INVITES_DISABLED"]);
      await edit("discoverable", [...features, "DISCOVERABLE"]);
      await edit("a bot can't set", [...features, "BANNER"]);
      await edit("unknown", [...features, "NOPE"]);
      await edit("text", "x");
    },

    async pins() {
      const id = await channel();
      const path = `/channels/${id}/messages`;
      const message = idOf(await call("POST", path, { content: "x" }));
      const pin = (name: string, which: string, method = "PUT") =>
        ask(`pin ${name}`, method, `${path}/pins/${which}`);
      await pin("removed, not pinned", message, "DELETE");
      await pin("added", message);
      await pin("added again", message);
      await pin("of nothing", NOBODY);
      await pin("removed, nothing", NOBODY, "DELETE");
      await settle(1_500);
      const notices = ((await call("GET", path)).body as Sent[]).filter(
        ({ type }) => type === 6,
      );
      note("pin notices", notices.length);
      await pin("of its notice", notices[0]!.id);
      await ask("pin notice edited", "PATCH", `${path}/${notices[0]!.id}`, {
        content: "x",
      });
      await ask("pins limit 0", "GET", `${path}/pins?limit=0`);
      await ask("pins limit 51", "GET", `${path}/pins?limit=51`);
    },
  });
}
