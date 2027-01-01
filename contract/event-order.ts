/**
 * Measures, for writes that also cause events, whether Discord's answer or its Dispatch reaches the bot
 * first, and in which order the Dispatches of one request come. Through the stock Client, since that's
 * where a bot sees them.
 */
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { Events, type RequestMethod, type RouteLike } from "discord.js";
import type { Target } from "./targets.js";

/** One request: what arrived, in order, with ms since the answer (negative: before it). */
export interface Sample {
  order: string[];
  /** ms from the answer, as the bot's `await` sees it, to each Dispatch in `order`. */
  gaps: Record<string, number>;
  /** ms from sending the request to its answer. */
  took: number;
  /** ms from the answer's headers reaching the client to the bot's `await` going on. */
  parse: number | null;
}
export type Samples = Record<string, Sample[]>;

const ADD_REACTIONS = "64";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function measureEventOrder(
  target: Target,
  {
    admin,
    other,
    times,
  }: {
    /** Whether the bot may pin and make webhooks. */
    admin: boolean;
    /** Another member the bot can give a role to. */
    other?: string | undefined;
    /** How often each request is sent, for those Discord lets a bot send often. */
    times: number;
  },
): Promise<Samples> {
  const { rest } = target.client;
  const real = target.name === "discord";
  const samples: Samples = {};
  const made: string[] = [];
  const guild = `/guilds/${target.guildId}`;
  const few = Math.ceil(times / 3);

  let arrivals: { t: string; d: unknown; at: number }[] = [];
  const onRaw = (packet: { t?: string; d: unknown }) => {
    if (packet.t)
      arrivals.push({ t: packet.t, d: packet.d, at: performance.now() });
  };
  target.client.on(Events.Raw, onRaw);
  let headersAt: number | null = null;
  const onHeaders = () => {
    headersAt = performance.now();
  };
  subscribe("undici:request:headers", onHeaders);

  const send = (method: string, path: string, body?: unknown) =>
    rest.request({
      method: method as RequestMethod,
      fullRoute: path as RouteLike,
      body,
      auth: !/^\/webhooks\/\d+\/./.test(path),
    }) as Promise<{ id: string; token?: string }>;

  /** Sends the request, then listens until nothing came for a while. */
  const measure = async (
    name: string,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    arrivals = [];
    headersAt = null;
    const sentAt = performance.now();
    const answer = await send(method, path, body);
    const answeredAt = performance.now();
    const parse = headersAt === null ? null : answeredAt - headersAt;
    const quiet = real ? 600 : 30;
    while (
      performance.now() - Math.max(answeredAt, arrivals.at(-1)?.at ?? 0) <
      quiet
    )
      await wait(real ? 50 : 5);
    const seen = arrivals.filter((a) => a.t !== "PRESENCE_UPDATE");
    const order = seen.map((a) => ({ name: a.t, at: a.at }));
    const index = order.findIndex((a) => a.at > answeredAt);
    order.splice(index < 0 ? order.length : index, 0, {
      name: "answer",
      at: answeredAt,
    });
    (samples[name] ??= []).push({
      order: order.map((a) => a.name),
      gaps: Object.fromEntries(
        seen.map((a, i) => [`${i} ${a.t}`, +(a.at - answeredAt).toFixed(2)]),
      ),
      took: +(answeredAt - sentAt).toFixed(2),
      parse: parse === null ? null : +parse.toFixed(2),
    });
    return answer;
  };
  /** One refused kind of request doesn't end the others. */
  const part = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      console.log(`${target.name}: ${name} stopped: ${String(error)}`);
    }
  };
  /** Named as scenarios.ts names its own, so the next contract run sweeps what a stopped one left. */
  const channelName = () => `contract-${Date.now()}`;

  try {
    const home = await send("POST", `${guild}/channels`, {
      name: channelName(),
    });
    made.push(`/channels/${home.id}`);
    const messages = `/channels/${home.id}/messages`;
    await wait(real ? 1_000 : 20);

    await part("messages", async () => {
      for (let i = 0; i < times; i++) {
        const { id } = await measure("send", "POST", messages, {
          content: `order ${i}`,
        });
        await measure("edit", "PATCH", `${messages}/${id}`, {
          content: `order ${i}, edited`,
        });
        const thumb = `${messages}/${id}/reactions/${encodeURIComponent("👍")}/@me`;
        await measure("react", "PUT", thumb);
        await measure("unreact", "DELETE", thumb);
        await measure("delete", "DELETE", `${messages}/${id}`);
      }
    });
    await part("bulk delete", async () => {
      for (let i = 0; i < few; i++) {
        const ids = [];
        for (const content of ["one", "two"])
          ids.push((await send("POST", messages, { content })).id);
        await wait(real ? 400 : 5);
        await measure("bulkDelete", "POST", `${messages}/bulk-delete`, {
          messages: ids,
        });
      }
    });
    await part("threads", async () => {
      for (let i = 0; i < few; i++) {
        const { id } = await send("POST", messages, { content: "thread" });
        await wait(real ? 400 : 5);
        await measure("threadOnMessage", "POST", `${messages}/${id}/threads`, {
          name: "order",
        });
        await measure("sendInThread", "POST", `/channels/${id}/messages`, {
          content: "first",
        });
        const { id: bare } = await measure(
          "threadAlone",
          "POST",
          `/channels/${home.id}/threads`,
          { name: "order", type: 11 },
        );
        await measure("archiveThread", "PATCH", `/channels/${bare}`, {
          archived: true,
        });
      }
    });
    await part("forum posts", async () => {
      const forum = await send("POST", `${guild}/channels`, {
        name: channelName(),
        type: 15,
      });
      made.push(`/channels/${forum.id}`);
      await wait(real ? 1_000 : 20);
      for (let i = 0; i < few; i++)
        await measure("forumPost", "POST", `/channels/${forum.id}/threads`, {
          name: "order",
          message: { content: "post" },
        });
    });
    await part("channels", async () => {
      for (let i = 0; i < few; i++) {
        const { id } = await measure(
          "createChannel",
          "POST",
          `${guild}/channels`,
          {
            name: channelName(),
          },
        );
        made.push(`/channels/${id}`);
        await measure("editChannel", "PATCH", `/channels/${id}`, {
          rate_limit_per_user: 5 + i,
        });
        // Needs Manage Roles, which only the first bot has.
        if (!admin)
          await measure(
            "overwrite",
            "PUT",
            `/channels/${id}/permissions/${target.botId}`,
            { type: 1, allow: "0", deny: ADD_REACTIONS },
          );
        await measure("createInvite", "POST", `/channels/${id}/invites`, {
          max_age: 60,
          unique: true,
        });
        await measure("deleteChannel", "DELETE", `/channels/${id}`);
        made.pop();
      }
    });
    if (!admin)
      await part("roles", async () => {
        for (let i = 0; i < few; i++) {
          const { id } = await measure("createRole", "POST", `${guild}/roles`, {
            name: "contract role",
            permissions: "0",
          });
          made.push(`${guild}/roles/${id}`);
          await measure("editRole", "PATCH", `${guild}/roles/${id}`, {
            color: 1 + i,
          });
          const people = { Self: target.botId, Other: other };
          for (const [who, member] of Object.entries(people)) {
            if (!member) continue;
            const held = `${guild}/members/${member}/roles/${id}`;
            await measure(`addRole${who}`, "PUT", held);
            await measure(`removeRole${who}`, "DELETE", held);
          }
          if (other) {
            // The whole list, as `member.roles.set` sends it, with what the member had.
            const member = `${guild}/members/${other}`;
            const { roles } = (await send("GET", member)) as unknown as {
              roles: string[];
            };
            await measure("setRolesOther", "PATCH", member, {
              roles: [...roles, id],
            });
            await measure("unsetRolesOther", "PATCH", member, { roles });
          }
          // Discord takes the role from who holds it, the bot or another member, and half the time from
          // a channel's overwrites too.
          const holder = other && i % 2 ? other : target.botId;
          const written = i % 4 > 1;
          await send("PUT", `${guild}/members/${holder}/roles/${id}`);
          if (written)
            await send("PUT", `/channels/${home.id}/permissions/${id}`, {
              type: 0,
              allow: "0",
              deny: ADD_REACTIONS,
            });
          await wait(real ? 1_000 : 5);
          await measure(
            `deleteRoleHeldBy${holder === other ? "Other" : "Self"}${written ? "WithOverwrite" : ""}`,
            "DELETE",
            `${guild}/roles/${id}`,
          );
          made.pop();
        }
      });
    if (admin) {
      await part("pins", async () => {
        for (let i = 0; i < few; i++) {
          const { id } = await send("POST", messages, { content: "pin" });
          await wait(real ? 400 : 5);
          await measure("pin", "PUT", `${messages}/pins/${id}`);
          await measure("unpin", "DELETE", `${messages}/pins/${id}`);
        }
      });
      await part("webhooks", async () => {
        const hook = await measure(
          "createWebhook",
          "POST",
          `/channels/${home.id}/webhooks`,
          { name: "contract" },
        );
        for (let i = 0; i < few; i++)
          await measure(
            "webhookSend",
            "POST",
            `/webhooks/${hook.id}/${hook.token}?wait=true`,
            { content: `order ${i}` },
          );
      });
    }
  } finally {
    target.client.off(Events.Raw, onRaw);
    unsubscribe("undici:request:headers", onHeaders);
    for (const path of made.reverse())
      await send("DELETE", path).catch((error: unknown) =>
        console.log(`left behind ${path}: ${String(error)}`),
      );
  }
  return samples;
}

const quantile = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;

/** For each kind of request, how often each order came, and how far the first Dispatch was from the answer. */
export function summarize(samples: Samples): string {
  return Object.entries(samples)
    .map(([name, all]) => {
      const counts = new Map<string, number>();
      for (const { order } of all) {
        const key = order.join(" > ");
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const gaps = all
        .flatMap(({ gaps: g }) => Object.values(g).slice(0, 1))
        .sort((a, b) => a - b);
      const spread = gaps.length
        ? `first event minus answer, ms: min ${gaps[0]} p10 ${quantile(gaps, 0.1)} p50 ${quantile(gaps, 0.5)} p90 ${quantile(gaps, 0.9)} max ${gaps.at(-1)}`
        : "no event";
      return [
        `${name} (${all.length}) ${spread}`,
        ...[...counts]
          .sort((a, b) => b[1] - a[1])
          .map(([order, n]) => `  ${n}x ${order}`),
      ].join("\n");
    })
    .join("\n");
}
