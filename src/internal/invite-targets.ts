import { formError, type Problem } from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import {
  respond,
  type RestHandler,
  type RestRequest,
  type RestResponse,
} from "./rest.js";
import type { InviteRecord } from "./state.js";

// An invite only the people on a list can use. Sources: discord-api-docs resources/invite (Get and
// Update Target Users, Get Target Users Job Status), and every answer below from the test guild
// (2026-12-31).

const FILE = "target_users_file";

/** How long Discord takes over a list: 0.6 to 4 seconds on the test guild. */
const PROCESSING_MS = 1_000;

const processed = ({ at }: NonNullable<InviteRecord["targets"]>) =>
  Date.now() >= at + PROCESSING_MS;

/**
 * The ids in the CSV a request carries: the first column, one a line, each once. A first line that isn't
 * an id is a header, whatever it says.
 */
export function targetsIn(req: RestRequest): {
  refused?: RestResponse;
  userIds?: string[];
} {
  const file = req.files.find(({ part }) => part === FILE);
  if (!file) return {};
  const problems: Problem[] = [];
  const ids = new Set<string>();
  const problem = (code: string, message: string) =>
    problems.push({
      path: [FILE],
      code: `GUILD_INVITE_TARGET_USERS_${code}`,
      message,
    });
  new TextDecoder()
    .decode(file.data)
    .split(/\r?\n/)
    .forEach((line, i) => {
      const id = line.split(",")[0]!.trim();
      if (!id || (i === 0 && !/^\d+$/.test(id))) return;
      if (!/^\d+$/.test(id))
        problem("INVALID_FORMAT", `Line ${i + 1}: invalid user ID format`);
      // It refused "12". Where it draws the line is inferred: an id made since Discord began has 17 digits.
      else if (id.length < 17)
        problem(
          "INVALID_USER_ID",
          `Line ${i + 1}: invalid user ID - must be a valid Discord snowflake`,
        );
      else ids.add(id);
    });
  if (!ids.size) problem("NO_VALID_IDS", "No valid user IDs found in CSV file");
  const refused = formError(problems);
  return refused ? { refused } : { userIds: [...ids] };
}

export function registerInviteTargetRoutes(
  mock: DiscordMock,
  authed: (handler: RestHandler) => RestHandler,
) {
  const { rest, state } = mock;

  /** The invite, for its inviter or a bot with one of `perms`. */
  const allowed =
    (
      perms: bigint,
      answer: (invite: InviteRecord, req: RestRequest) => RestResponse,
    ): RestHandler =>
    (req) => {
      const invite = state.invites.get(req.params.code!);
      if (!invite) return respond.error(404, 10006, "Unknown Invite");
      const guild = state.requireGuild(invite.guildId);
      const may =
        invite.inviterId === state.bot.id ||
        (computePermissions(state, guild, state.bot.id) & perms) !== 0n;
      return may ? answer(invite, req) : respond.missingPermissions();
    };
  const readers = Permission.ManageGuild | Permission.ViewAuditLog;

  rest.route(
    "GET",
    "/invites/:code/target-users",
    authed(
      allowed(readers, ({ code, targets }) => {
        if (!targets)
          return respond.error(404, 10129, "Unknown invite target users");
        if (!processed(targets))
          return respond.error(
            400,
            40115,
            "Target users file has not been processed",
          );
        return {
          status: 200,
          headers: {
            "content-disposition": `attachment; filename="target_users_${code}.csv"`,
          },
          file: {
            data: new TextEncoder().encode(
              ["user_id", ...targets.userIds, ""].join("\r\n"),
            ),
            contentType: "text/csv",
          },
        };
      }),
    ),
  );

  rest.route(
    "GET",
    "/invites/:code/target-users/job-status",
    authed(
      allowed(readers, ({ targets }) => {
        if (!targets)
          return respond.error(404, 10124, "Unknown invite target users job");
        const done = processed(targets);
        const count = done ? targets.userIds.length : 0;
        return respond.json({
          status: done ? 2 : 1,
          total_users: count,
          processed_users: count,
          created_at: new Date(targets.at).toISOString(),
          completed_at: done
            ? new Date(targets.at + PROCESSING_MS).toISOString()
            : null,
          error_message: null,
        });
      }),
    ),
  );

  // A list replaces the one before. The test guild answered 40114 to adding and removing one user while a
  // list was being processed; that a second list gets it too is inferred.
  rest.route(
    "PUT",
    "/invites/:code/target-users",
    authed(
      allowed(Permission.ManageGuild, (invite, req) => {
        const { refused, userIds } = targetsIn(req);
        if (refused) return refused;
        if (!userIds)
          return rest.gap("an invite's target users without their file");
        if (invite.targets && !processed(invite.targets))
          return respond.error(
            400,
            40114,
            "Target users are already being processed for this invite",
          );
        invite.targets = { userIds, at: Date.now() };
        return respond.noContent();
      }),
    ),
  );
}
