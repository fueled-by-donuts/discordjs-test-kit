import { GatewayIntentBits, type APIGuildMember } from "discord-api-types/v10";
import {
  formError,
  idProblems,
  isObject,
  notInEnum,
  outOfRange,
  type Problem,
} from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import { respond, type RestHandler } from "./rest.js";
import type { GuildRecord } from "./state.js";

// Search Guild Members, the member list moderators see. Only docs.discord.food/resources/guild#search-guild-members
// has it. The refusals, the orders, the pages and the empty filters are what the test guild answered on
// 2027-01-02. It also answered 202 to the first search, while it built its index; that isn't modelled.

type Query = {
  or_query?: unknown[];
  and_query?: unknown[];
  range?: { gte?: unknown; lte?: unknown };
};
type Filter = Record<string, unknown>;
interface Found {
  member: APIGuildMember;
  joined: number;
  invite: { code: string; inviterId: string } | undefined;
}

/** How each sort compares two members: 1 and 2 by when they joined, 3 and 4 by user id. */
const SORTS: Record<number, (a: Found, b: Found) => number> = {
  1: (a, b) => b.joined - a.joined || byId(b, a),
  2: (a, b) => a.joined - b.joined || byId(a, b),
  3: (a, b) => byId(b, a),
  4: (a, b) => byId(a, b),
};
const byId = (a: Found, b: Found) =>
  Number(BigInt(a.member.user.id) - BigInt(b.member.user.id));

/** docs.discord.food/resources/guild#join-source-type; how a bot or anyone else came in isn't known here. */
const sourceOf = ({ invite }: Found) => (invite ? 5 : 0);

/** What each filter compares. A name is matched by its start, as Search by name does (one prefix was checked). */
const FIELDS: Record<string, (found: Found) => (string | number)[]> = {
  user_id: ({ member }) => [member.user.id],
  usernames: ({ member: { user, nick } }) =>
    [user.username, user.global_name, nick].filter((name) => name != null),
  role_ids: ({ member }) => member.roles,
  guild_joined_at: ({ joined }) => [joined],
  join_source_type: (found) => [sourceOf(found)],
  source_invite_code: ({ invite }) => (invite ? [invite.code] : []),
};
const IDS = ["user_id", "role_ids"];

/** What a filter says about a member, by field; one that asks nothing isn't there. */
function answers(filter: Filter, found: Found): boolean[] {
  return Object.entries(FIELDS)
    .flatMap(([field, valuesOf]) => {
      const {
        or_query: any,
        and_query: all,
        range,
      } = (filter[field] ?? {}) as Query;
      const values = valuesOf(found);
      const has = (wanted: unknown) =>
        values.some((value) =>
          field === "usernames"
            ? String(value)
                .toLowerCase()
                .startsWith(String(wanted).toLowerCase())
            : String(value) === String(wanted),
        );
      const within = ({ gte, lte }: NonNullable<Query["range"]>) =>
        values.some(
          (value) =>
            (gte == null || BigInt(value) >= BigInt(gte as string)) &&
            (lte == null || BigInt(value) <= BigInt(lte as string)),
        );
      const said = [
        ...(any?.length ? [any.some(has)] : []),
        ...(all?.length ? [all.every(has)] : []),
        ...(range ? [within(range)] : []),
      ];
      return said.length ? [said.every(Boolean)] : [];
    })
    .concat(
      filter.is_pending == null
        ? []
        : [found.member.pending === filter.is_pending],
    );
}

const pageProblems = (name: string, page: unknown): Problem[] =>
  isObject(page)
    ? [
        ...idProblems([name, "user_id"], page.user_id),
        ...(page.guild_joined_at == null
          ? idProblems([name, "guild_joined_at"], undefined)
          : []),
      ]
    : [];

const filterProblems = (name: string, filter: unknown): Problem[] =>
  isObject(filter)
    ? IDS.flatMap((field) =>
        (["or_query", "and_query"] as const).flatMap((list) =>
          ((filter[field] as Query | undefined)?.[list] ?? []).flatMap(
            (id, i) => idProblems([name, field, list, i], id),
          ),
        ),
      )
    : [];

export function registerMemberSearch(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;

  const foundIn = (guild: GuildRecord): Found[] =>
    [...guild.members.values()].map((member) => ({
      member,
      joined: Date.parse(member.joined_at ?? ""),
      invite: guild.joinedWith.get(member.user.id),
    }));

  rest.route(
    "POST",
    "/guilds/:guildId/members-search",
    authed((req) => {
      const guild = state.guilds.get(req.params.guildId!);
      if (!guild) return respond.error(404, 10004, "Unknown Guild");
      const body = req.body ?? {};
      if (!isObject(body))
        return formError([
          {
            path: [],
            code: "DICT_TYPE_CONVERT",
            message: "Only dictionaries may be used in a DictType",
          },
        ]);
      const sort = Number(body.sort ?? 1);
      const malformed = formError([
        ...outOfRange(["limit"], body.limit, 1, 1000),
        ...(SORTS[sort] ? [] : [notInEnum("sort", body.sort)]),
        ...pageProblems("after", body.after),
        ...pageProblems("before", body.before),
        ...filterProblems("or_query", body.or_query),
        ...filterProblems("and_query", body.and_query),
      ]);
      if (malformed) return malformed;
      // "Restricted according to whether the GUILD_MEMBERS Privileged Intent is enabled": 50001 without it.
      if (!(mock.privilegedIntents & GatewayIntentBits.GuildMembers))
        return respond.missingAccess();
      const filters = [body.or_query, body.and_query].map((f) =>
        isObject(f) ? f : {},
      );
      for (const field of ["safety_signals", "did_rejoin"])
        if (filters.some((filter) => filter[field] != null))
          return rest.gap(`searching members by ${field}`);

      const [or = {}, and = {}] = filters;
      const order = SORTS[sort]!;
      const matches = foundIn(guild)
        .filter((found) => {
          const any = answers(or, found);
          return (
            (!any.length || any.some(Boolean)) &&
            answers(and, found).every(Boolean)
          );
        })
        .sort(order);
      const at = (page: unknown) => {
        const { user_id: id, guild_joined_at: joined } = page as Filter;
        return {
          member: { user: { id: String(id) } },
          joined: Number(joined),
        } as Found;
      };
      const limit = Number(body.limit ?? 25);
      const page = matches.filter(
        (found) =>
          (!isObject(body.after) || order(at(body.after), found) < 0) &&
          (!isObject(body.before) || order(found, at(body.before)) < 0),
      );
      // That a page before someone holds those next to them is inferred, not checked.
      const members =
        isObject(body.before) && !isObject(body.after)
          ? page.slice(-limit)
          : page.slice(0, limit);
      // The docs ask for MANAGE_GUILD. The test guild answered a bot without it too, and left out how
      // each member joined; that one with it gets these three is the docs' word.
      const manages =
        computePermissions(state, guild, state.bot.id) & Permission.ManageGuild;
      return respond.json({
        guild_id: guild.id,
        members: members.map((found) => ({
          member: found.member,
          ...(manages
            ? {
                source_invite_code: found.invite?.code ?? null,
                join_source_type: sourceOf(found),
                inviter_id: found.invite?.inviterId ?? null,
              }
            : {}),
        })),
        page_result_count: members.length,
        total_result_count: matches.length,
      });
    }),
  );
}
