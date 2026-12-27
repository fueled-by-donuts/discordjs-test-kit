/**
 * Branch-only: prints how Discord answers the message fields the mock doesn't model yet. It never
 * compares anything and isn't meant for main.
 */
import { it } from "vitest";
import { discordTarget, type Target } from "./targets.js";

const GUILD = process.env.DISCORD_CONTRACT_GUILD!;
const QUIET = 4096;
const V2 = 1 << 15;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);
type Json = Record<string, any>;
type Upload = { name: string; data: Uint8Array | string; type?: string };

it("prints what Discord does", { timeout: 900_000 }, async () => {
  const narrow = await discordTarget(
    process.env.DISCORD_CONTRACT_TOKEN!,
    GUILD,
  );
  const admin = await discordTarget(
    process.env.DISCORD_CONTRACT_ADMIN_TOKEN!,
    GUILD,
    [1, 512], // Guilds, GuildMessages
  );
  const known = new Map<string, string>([
    [narrow.botId, "BOT"],
    [admin.botId, "OTHER"],
    [GUILD, "GUILD"],
  ]);
  // Ids out of the log: the ones the run made by name, any other by kind.
  const mask = (value: unknown): unknown =>
    JSON.parse(
      JSON.stringify(value ?? null).replace(
        /\d{17,20}/g,
        (id) => known.get(id) ?? "ID",
      ),
    );
  const say = (name: string, value: unknown) =>
    console.log(`FACT ${name} ${JSON.stringify(mask(value))}`);
  const urlKind = (url: unknown) =>
    typeof url === "string"
      ? url.replace(/\?.*/, "?…").replace(/\d{17,20}/g, "ID")
      : url;

  const send = async (
    target: Target | { api: string; token: string | null },
    method: string,
    path: string,
    body?: unknown,
    files?: Record<string, Upload>,
  ): Promise<{ status: number; body: Json }> => {
    for (let attempt = 0; ; attempt++) {
      let payload: BodyInit | undefined;
      const headers: Record<string, string> = target.token
        ? { authorization: `Bot ${target.token}` }
        : {};
      if (files) {
        const form = new FormData();
        for (const [key, f] of Object.entries(files))
          form.append(
            key,
            new Blob([f.data as BlobPart], f.type ? { type: f.type } : {}),
            f.name,
          );
        if (body !== undefined)
          form.append("payload_json", JSON.stringify(body));
        payload = form;
      } else if (body !== undefined) {
        headers["content-type"] = "application/json";
        payload = JSON.stringify(body);
      }
      const res = await fetch(`${narrow.api}${path}`, {
        method,
        headers,
        body: payload,
      });
      const text = await res.text();
      let parsed: Json = {};
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        parsed = { nonJson: text.slice(0, 200) };
      }
      if (res.status === 429 && attempt < 5) {
        await new Promise((r) =>
          setTimeout(r, (parsed.retry_after ?? 1) * 1000 + 50),
        );
        continue;
      }
      return { status: res.status, body: parsed };
    }
  };

  const digest = ({ status, body: m }: { status: number; body: Json }) => {
    if (!m || !m.id || !("channel_id" in m)) return { status, body: m };
    return {
      status,
      type: m.type,
      flags: m.flags,
      content: String(m.content).slice(0, 60),
      tts: m.tts,
      ...("nonce" in m ? { nonce: m.nonce, nonceType: typeof m.nonce } : {}),
      everyone: m.mention_everyone,
      users: (m.mentions ?? []).map((u: Json) => u.id),
      roles: m.mention_roles,
      ...(m.attachments?.length
        ? {
            attachments: m.attachments.map((a: Json) => ({
              ...a,
              id: undefined,
              url: urlKind(a.url),
              proxy_url: urlKind(a.proxy_url),
            })),
          }
        : {}),
      ...(m.embeds?.length
        ? {
            embeds: m.embeds.map((e: Json) => ({
              ...e,
              ...(e.image
                ? {
                    image: {
                      ...e.image,
                      url: urlKind(e.image.url),
                      proxy_url: urlKind(e.image.proxy_url),
                    },
                  }
                : {}),
            })),
          }
        : {}),
      ...(m.components?.length
        ? {
            components: JSON.parse(
              JSON.stringify(m.components).replace(/\?ex=[^"]*/g, "?…"),
            ),
          }
        : {}),
      ...("sticker_items" in m ? { sticker_items: m.sticker_items } : {}),
      ...("message_reference" in m
        ? { message_reference: m.message_reference }
        : {}),
      ...("referenced_message" in m
        ? { referenced: m.referenced_message === null ? null : "present" }
        : {}),
      ...("message_snapshots" in m
        ? {
            snapshots: JSON.parse(
              JSON.stringify(m.message_snapshots).replace(/\?ex=[^"]*/g, "?…"),
            ),
          }
        : {}),
      edited: m.edited_timestamp !== null,
      keys: Object.keys(m).sort().join(),
    };
  };

  const guild = `/guilds/${GUILD}`;
  const made: string[] = [];
  let channelId = "";
  const attempt = async (name: string, run: () => Promise<unknown>) => {
    try {
      const result = await run();
      if (result !== undefined) say(name, result);
    } catch (error) {
      say(name, { threw: String(error) });
    }
  };
  const events = (from: number, target = narrow) =>
    target.dispatches.slice(from);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  try {
    const B = narrow.botId;
    const O = admin.botId;
    const overwrites = [
      { id: GUILD, type: 0, allow: "0", deny: "1024" },
      { id: B, type: 1, allow: "1024", deny: "0" },
      { id: O, type: 1, allow: "1024", deny: "0" },
    ];
    channelId = (
      await send(narrow, "POST", `${guild}/channels`, {
        name: `contract-${Date.now()}`,
        type: 0,
        permission_overwrites: overwrites,
      })
    ).body.id as string;
    known.set(channelId, "CHANNEL");
    const messages = `/channels/${channelId}/messages`;
    const post = (
      body: unknown,
      files?: Record<string, Upload>,
      path = messages,
      as: Target = narrow,
    ) => send(as, "POST", path, body, files);
    const patch = (id: string, body: unknown, files?: Record<string, Upload>) =>
      send(narrow, "PATCH", `${messages}/${id}`, body, files);
    const quiet = (body: Json) => ({ flags: QUIET, ...body });
    const fresh = async (body: Json, files?: Record<string, Upload>) =>
      (await post(quiet(body), files)).body.id as string;
    const txt = (name = "a.txt"): Upload => ({ name, data: "hello" });
    const png = (name = "a.png"): Upload => ({
      name,
      data: PNG,
      type: "image/png",
    });

    // ---- roles, ordered as discord.js asks for it ----
    const everyRole = async () =>
      (await send(narrow, "GET", `${guild}/roles`)).body as unknown as Json[];
    const top = (await everyRole()).find((r) => r.tags?.bot_id === B);
    if (top) known.set(top.id, "BOTROLE");
    const label = (list: Json[]) =>
      list.map((r) => `${known.get(r.id) ?? "r"}:${r.position}`).join(" ");
    const newRole = async (name: string) => {
      const res = await send(narrow, "POST", `${guild}/roles`, {
        name: "contract role",
      });
      made.push(res.body.id);
      known.set(res.body.id, name);
      return res.body.id as string;
    };
    const drop = async (...ids: string[]) => {
      for (const id of ids)
        await send(narrow, "DELETE", `${guild}/roles/${id}`);
    };
    // discord.js: ascending by position, the newest first on a tie (Util#discordSort).
    const sorted = (list: Json[]) =>
      list.toSorted(
        (a, b) =>
          a.position - b.position || (BigInt(a.id) > BigInt(b.id) ? -1 : 1),
      );
    // Util#setPosition: the whole list, renumbered from 0, with the one role moved.
    const asDiscordJs = (list: Json[], id: string, position: number) => {
      const items = sorted(list);
      const [item] = items.splice(
        items.findIndex((r) => r.id === id),
        1,
      );
      items.splice(position, 0, item!);
      return items.map((r, i) => ({ id: r.id as string, position: i }));
    };
    const move = async (
      name: string,
      asked: { id: string; position: number }[],
    ) => {
      const since = narrow.dispatches.length;
      const res = await send(narrow, "PATCH", `${guild}/roles`, asked);
      await wait(2000);
      say(`move: ${name}`, {
        asked: label(asked),
        status: res.status,
        body: res.status === 200 ? undefined : res.body,
        events: events(since)
          .filter((e) => e.t.startsWith("GUILD_ROLE"))
          .map((e) => {
            const d = e.d as Json;
            return `${known.get(d.role?.id) ?? "r"} ${d.role?.position}`;
          }),
        after: label(await everyRole()),
      });
    };
    await attempt("roles", async () => {
      let R1 = await newRole("R1");
      let R2 = await newRole("R2");
      say("two new roles", label(await everyRole()));
      await move(
        "R1.setPosition(2) as discord.js sends it",
        asDiscordJs(await everyRole(), R1, 2),
      );
      await move(
        "R2.setPosition(2) as discord.js sends it, nothing shared",
        asDiscordJs(await everyRole(), R2, 2),
      );
      await drop(R1, R2);
      R1 = await newRole("R1");
      R2 = await newRole("R2");
      const list = await everyRole();
      const index = sorted(list).findIndex((r) => r.id === top?.id);
      say("the bot's role", { position: top?.position, index });
      await move("R1 to the bot's index, above its position", [
        { id: R1, position: index },
      ]);
      await drop(R1, R2);
      R1 = await newRole("R1");
      R2 = await newRole("R2");
      const now = (await everyRole()).find((r) => r.id === top?.id);
      await move("R1 to one above the bot's position", [
        { id: R1, position: (now?.position ?? 0) + 1 },
      ]);
      await move("R1 far above the bot's position", [{ id: R1, position: 50 }]);
      await move("the bot's own role up one", [
        { id: top!.id, position: (now?.position ?? 0) + 1 },
      ]);
      const since = narrow.dispatches.length;
      await send(narrow, "PATCH", `${guild}/roles/${R1}`, {
        name: "contract role",
      });
      await send(narrow, "PATCH", `${guild}/roles/${R1}`, {});
      await wait(1500);
      say(
        "edit a role into what it is, then with nothing",
        events(since).map((e) => e.t),
      );
      const before = narrow.dispatches.length;
      const path = `${guild}/members/${B}/roles/${R1}`;
      const codes = [
        (await send(narrow, "PUT", path)).status,
        (await send(narrow, "PUT", path)).status,
      ];
      await wait(1500);
      say("give a role twice", {
        codes,
        events: events(before).map((e) => e.t),
      });
      const removed = narrow.dispatches.length;
      const gone = [
        (await send(narrow, "DELETE", path)).status,
        (await send(narrow, "DELETE", path)).status,
      ];
      await wait(1500);
      say("take a role twice", {
        codes: gone,
        events: events(removed).map((e) => e.t),
      });
    });

    // ---- a file added by an edit, without Attach Files ----
    const deny = (bits: bigint) =>
      send(narrow, "PUT", `/channels/${channelId}/permissions/${B}`, {
        type: 1,
        allow: "1024",
        deny: String(bits),
      });
    await attempt("edits without Attach Files", async () => {
      const text = await fresh({ content: "x" });
      const withFile = await fresh(
        { content: "x" },
        { "files[0]": txt("kept.txt") },
      );
      await deny(1n << 15n);
      await wait(1000);
      say(
        "post a file without Attach Files",
        digest(await post(quiet({}), { "files[0]": txt() })),
      );
      say(
        "edit adding a file without Attach Files",
        digest(await patch(text, {}, { "files[0]": txt() })),
      );
      say(
        "edit replacing a file without Attach Files",
        digest(await patch(withFile, {}, { "files[0]": txt() })),
      );
      await deny(0n);
      await wait(1000);
    });

    // ---- a kept file's description ----
    await attempt("a kept file's description", async () => {
      const sent = await post(
        quiet({
          content: "x",
          attachments: [{ id: "0", description: "first" }],
        }),
        { "files[0]": txt() },
      );
      const id = sent.body.id as string;
      const file = sent.body.attachments[0].id as string;
      const described = async (name: string, entry: Json) => {
        const res = await patch(id, { attachments: [{ id: file, ...entry }] });
        const now = res.body.attachments?.[0];
        say(`kept file: ${name}`, {
          status: res.status,
          description: now ? (now.description ?? null) : "no file",
          flags: now?.flags ?? null,
          title: now?.title ?? null,
          filename: now?.filename,
          body: res.status === 200 ? undefined : res.body,
        });
      };
      await described("nothing said", {});
      await described("description second", { description: "second" });
      await described("nothing said again", {});
      await described("is_spoiler true", { is_spoiler: true });
      await described("nothing said after a spoiler", {});
      await described("is_spoiler false", { is_spoiler: false });
      await described("title", { title: "a title" });
      await described("description null", { description: null });
      await described("description empty", { description: "" });
    });

    // ---- an embed sent back with the url it was read with ----
    await attempt("embed urls read back", async () => {
      const shape = (m: Json) => ({
        attachments: (m.attachments ?? []).map((a: Json) => a.filename),
        image: String(m.embeds?.[0]?.image?.url ?? "none")
          .replace(/\?.*/, "?…")
          .replace(/\d{17,20}/g, "ID"),
      });
      const sent = await post(
        quiet({
          embeds: [{ title: "x", image: { url: "attachment://a.png" } }],
        }),
        { "files[0]": png() },
      );
      say("embed with a file", shape(sent.body));
      const read = sent.body.embeds[0];
      const again = await patch(sent.body.id, {
        embeds: [{ title: "y", image: { url: read.image.url } }],
      });
      say("the same embed with the url it was read with", {
        status: again.status,
        ...shape(again.body),
      });
      const listed = await patch(sent.body.id, {
        embeds: [{ title: "z", image: { url: read.image.url } }],
        attachments: [],
      });
      say("and with attachments []", {
        status: listed.status,
        ...shape(listed.body),
      });
      const moved = await post(
        quiet({ embeds: [{ title: "x", image: { url: read.image.url } }] }),
      );
      say("a new message with that url", {
        status: moved.status,
        ...shape(moved.body),
      });
      const back = await patch(sent.body.id, {
        embeds: [{ title: "z", image: { url: "attachment://a.png" } }],
      });
      say("attachment:// after attachments []", {
        status: back.status,
        ...shape(back.body),
      });
    });

    // ---- someone else's message ----
    await attempt(
      "flags on another's message, without Manage Messages",
      async () => {
        const id = await fresh({ content: "x" });
        const res = await send(admin, "PATCH", `${messages}/${id}`, {
          flags: 4,
        });
        return {
          status: res.status,
          body: res.status === 200 ? "changed" : res.body,
        };
      },
    );

    // ---- mentions in a private thread ----
    await attempt("private thread mentions", async () => {
      const inThread = async (thread: string) =>
        (
          (await send(narrow, "GET", `/channels/${thread}/thread-members`))
            .body as unknown as Json[]
        ).map((m) => known.get(m.user_id) ?? "?");
      const thread = async () => {
        const started = await send(
          narrow,
          "POST",
          `/channels/${channelId}/threads`,
          {
            name: "contract",
            type: 12,
          },
        );
        known.set(started.body.id, "THREAD");
        return started.body.id as string;
      };
      const one = await thread();
      say("a new private thread", await inThread(one));
      await post(
        quiet({ content: `<@${O}>`, allowed_mentions: { parse: [] } }),
        undefined,
        `/channels/${one}/messages`,
      );
      await wait(1500);
      say("after a silenced mention", await inThread(one));
      const plain = await post(
        quiet({ content: "x" }),
        undefined,
        `/channels/${one}/messages`,
      );
      await send(
        narrow,
        "PATCH",
        `/channels/${one}/messages/${plain.body.id}`,
        {
          content: `<@${O}>`,
        },
      );
      await wait(1500);
      say("after an edit that mentions", await inThread(one));
      await post(
        quiet({ content: `<@${O}>` }),
        undefined,
        `/channels/${one}/messages`,
      );
      await wait(1500);
      say("after a mention", await inThread(one));
      const two = await thread();
      await post(
        { flags: QUIET | V2, components: [{ type: 10, content: `<@${O}>` }] },
        undefined,
        `/channels/${two}/messages`,
      );
      await wait(1500);
      say("after a mention in a Text Display", await inThread(two));
    });
  } finally {
    for (const id of made) await send(narrow, "DELETE", `${guild}/roles/${id}`);
    if (channelId) await send(narrow, "DELETE", `/channels/${channelId}`);
    await narrow.close();
    await admin.close();
  }
});
