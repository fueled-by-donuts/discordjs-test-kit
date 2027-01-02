/** The member search moderators use, which discord.js has no method for. */
import { Client, GatewayIntentBits } from "discord.js";
import { expect, it } from "vitest";
import { createDiscord, Permission } from "../src/index.js";

interface Page {
  members: {
    member: { user: { username: string; id: string }; joined_at: string };
    inviter_id?: string | null;
    source_invite_code?: string | null;
    join_source_type?: number;
  }[];
  page_result_count: number;
  total_result_count: number;
}

async function start(
  permissions = Permission.ManageGuild,
  portal: GatewayIntentBits.GuildMembers[] = [GatewayIntentBits.GuildMembers],
) {
  const discord = await createDiscord({ privilegedIntents: portal });
  const server = discord.guild("Server");
  const general = discord.textChannel(server, "general");
  const staff = discord.role(server, "Staff");
  const alice = discord.member(server, "Alice", { roles: [staff] });
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    ...discord.clientOptions,
  });
  await discord.start(client, { permissions });
  const code = alice.createInvite(general);
  const bob = discord.member(server, "Bob", { invite: code });
  const search = (body?: unknown) =>
    client.rest.post(`/guilds/${server.id}/members-search`, {
      body,
    }) as Promise<Page>;
  const names = async (body?: unknown) =>
    (await search(body)).members.map(({ member }) => member.user.username);
  return { server, staff, alice, bob, code, search, names };
}

it("says who invited each member, to a bot with Manage Server", async () => {
  const { alice, bob, code, search } = await start();

  const { members } = await search({ sort: 2, limit: 1000 });

  expect(members.find(({ member }) => member.user.id === bob.id)).toMatchObject(
    {
      inviter_id: alice.id,
      source_invite_code: code,
      join_source_type: 5,
    },
  );
  expect(
    members.find(({ member }) => member.user.id === alice.id)?.inviter_id,
  ).toBeNull();
  const plain = await (await start(0n)).search({});
  expect(Object.keys(plain.members[0]!)).toEqual(["member"]);
});

it("finds members by name, role, id and the invite they used", async () => {
  const { staff, bob, code, names } = await start();

  expect(
    await names({ or_query: { usernames: { or_query: ["al", "zz"] } } }),
  ).toEqual(["Alice"]);
  expect(
    await names({ and_query: { role_ids: { and_query: [staff.id] } } }),
  ).toEqual(["Alice"]);
  expect(
    await names({ or_query: { user_id: { or_query: [bob.id] } } }),
  ).toEqual(["Bob"]);
  expect(
    await names({ or_query: { source_invite_code: { or_query: [code] } } }),
  ).toEqual(["Bob"]);
  expect(await names({ and_query: { is_pending: true } })).toEqual([]);
});

it("pages through everyone, oldest first, and counts them all", async () => {
  const { search, names } = await start();
  const everyone = await names({ sort: 4 });
  const seen: string[] = [];

  for (let after: object | undefined; ;) {
    const page = await search({ sort: 4, limit: 1, after });
    const last = page.members[0]?.member;
    if (!last) break;
    expect(page.total_result_count).toBe(everyone.length);
    seen.push(last.user.username);
    after = {
      user_id: last.user.id,
      guild_joined_at: Date.parse(last.joined_at),
    };
  }

  expect(seen).toEqual(everyone);
  expect(await names({ sort: 3 })).toEqual(everyone.toReversed());
});

it("refuses a bad search, and any search without the GuildMembers intent", async () => {
  const { search } = await start();

  await expect(search({ limit: 1001 })).rejects.toMatchObject({ code: 50035 });
  await expect(search({ sort: 9 })).rejects.toMatchObject({ code: 50035 });
  await expect(search({ after: { user_id: "1" } })).rejects.toThrow(
    "This field is required",
  );
  const blind = await start(Permission.ManageGuild, []);
  await expect(blind.search({})).rejects.toMatchObject({ code: 50001 });
});
