import { isDeepStrictEqual } from "node:util";
import {
  AuditLogEvent,
  GatewayDispatchEvents,
  GatewayIntentBits,
  type APIAuditLogChange,
  type APIGuildMember,
  type APIRole,
  type APIUser,
} from "discord-api-types/v10";
import {
  auditChange,
  change,
  recordAudit,
  roleFacts,
  type AuditedBy as By,
} from "./audit.js";
import { permissionNames, type DiscordMock } from "./mock.js";
import { computePermissions, Permission } from "./payloads.js";
import { snowflake } from "./snowflake.js";
import type { GuildRecord } from "./state.js";

// Who ranks above whom, and changing roles, by the bot or by a moderator in the Discord app. Sources:
// topics/permissions#permission-hierarchy and #role-object, gateway-events#guild-role-update and
// #guild-member-update, resources/audit-log, and for the order of roles what the test guild answered
// on 2026-12-26.

/**
 * Above zero when `a` ranks above `b`. "Roles with the same position are sorted by id": the older one
 * ranks higher (discord.js RoleManager#comparePositions). New roles all start at position 1, so
 * that's common.
 */
export const compareRoles = (
  a: Pick<APIRole, "id" | "position">,
  b: Pick<APIRole, "id" | "position">,
) => a.position - b.position || Number(BigInt(b.id) - BigInt(a.id));

/** A member's highest role: @everyone when they have no other. */
export function highestRole(guild: GuildRecord, userId: string): APIRole {
  return [guild.id, ...(guild.members.get(userId)?.roles ?? [])]
    .flatMap((id) => guild.roles.get(id) ?? [])
    .reduce((top, role) => (compareRoles(role, top) > 0 ? role : top));
}

/** Whether `role` ranks below everything `userId` has, so they can edit it, move it and hand it out. */
export const canReach = (guild: GuildRecord, userId: string, role: APIRole) =>
  guild.ownerId === userId ||
  compareRoles(role, highestRole(guild, userId)) < 0;

/**
 * Whether `userId` can give the role to a member, or take it. Nobody gives a managed role, one a bot
 * or an integration came with, even below their own (test guild, 2026-12-29); taking it is inferred.
 */
export const canHandOut = (guild: GuildRecord, userId: string, role: APIRole) =>
  !role.managed && canReach(guild, userId, role);

/**
 * Whether `userId` can act on `targetId`, whose highest role must be lower than theirs. Nobody acts
 * on the owner (discord.js GuildMember.manageable).
 */
export const outranks = (
  guild: GuildRecord,
  userId: string,
  targetId: string,
) =>
  targetId !== guild.ownerId &&
  (guild.ownerId === userId ||
    compareRoles(highestRole(guild, userId), highestRole(guild, targetId)) > 0);

/** Every role but @everyone, lowest first. */
export const rankedRoles = (guild: GuildRecord) =>
  [...guild.roles.values()]
    .filter((role) => role.id !== guild.id)
    .toSorted(compareRoles);

export const announceRole = (
  mock: DiscordMock,
  guild: GuildRecord,
  t: GatewayDispatchEvents,
  payload: { role: APIRole } | { role_id: string },
) =>
  mock.gateway.dispatch(
    t,
    { guild_id: guild.id, ...payload },
    GatewayIntentBits.Guilds,
  );

/** MEMBER_ROLE_UPDATE's changes: `$add` and `$remove`, each with partial roles (id and name). */
export function roleDiff(
  guild: GuildRecord,
  before: string[],
  after: string[],
) {
  const partial = (ids: string[]) =>
    ids.map((id) => ({ id, name: guild.roles.get(id)?.name ?? "" }));
  const added = after.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !after.includes(id));
  return [
    ...(added.length ? [{ key: "$add", new_value: partial(added) }] : []),
    ...(removed.length
      ? [{ key: "$remove", new_value: partial(removed) }]
      : []),
  ] as APIAuditLogChange[];
}

/** Gives `member` the role, or takes it: GUILD_MEMBER_UPDATE, unless that changes nothing. */
export function setMemberRole(
  mock: DiscordMock,
  guild: GuildRecord,
  member: APIGuildMember,
  role: APIRole,
  held: boolean,
  by: By,
) {
  const before = member.roles;
  if (before.includes(role.id) === held) return;
  member.roles = held
    ? [...before, role.id]
    : before.filter((id) => id !== role.id);
  mock.announceMember(guild, member);
  recordAudit(mock, guild, {
    action_type: AuditLogEvent.MemberRoleUpdate,
    user_id: by.id,
    target_id: member.user.id,
    changes: roleDiff(guild, before, member.roles),
    reason: by.reason,
  });
}

/** A new role, announced: GUILD_ROLE_CREATE, and ROLE_CREATE in the audit log. */
export function addRole(
  mock: DiscordMock,
  guild: GuildRecord,
  role: APIRole,
  by: By,
) {
  guild.roles.set(role.id, role);
  announceRole(mock, guild, GatewayDispatchEvents.GuildRoleCreate, { role });
  auditChange(
    mock,
    guild,
    AuditLogEvent.RoleCreate,
    role.id,
    { after: roleFacts(role) },
    by,
  );
}

/**
 * Deletes the role, and logs ROLE_DELETE. Who holds it loses it first, each with a GUILD_MEMBER_UPDATE, then
 * the channels whose overwrites name it, each with a CHANNEL_UPDATE, and GUILD_ROLE_DELETE comes last. The
 * test guild did so for one holder (43 of 43) and one channel (4 of 4), 2027-01-01.
 */
export function deleteRole(
  mock: DiscordMock,
  guild: GuildRecord,
  role: APIRole,
  by: By,
) {
  for (const member of guild.members.values()) {
    if (!member.roles.includes(role.id)) continue;
    member.roles = member.roles.filter((id) => id !== role.id);
    mock.announceMember(guild, member);
  }
  for (const id of guild.channelIds) {
    const channel = mock.state.requireChannel(id);
    if (!("permission_overwrites" in channel)) continue;
    const overwrites = channel.permission_overwrites ?? [];
    const left = overwrites.filter((o) => o.id !== role.id);
    if (left.length === overwrites.length) continue;
    channel.permission_overwrites = left;
    mock.announceUpdate(channel);
  }
  guild.roles.delete(role.id);
  announceRole(mock, guild, GatewayDispatchEvents.GuildRoleDelete, {
    role_id: role.id,
  });
  auditChange(
    mock,
    guild,
    AuditLogEvent.RoleDelete,
    role.id,
    { before: roleFacts(role) },
    by,
  );
}

/** Changes what `changes` has: GUILD_ROLE_UPDATE, and ROLE_UPDATE in the audit log. */
export function editRole(
  mock: DiscordMock,
  guild: GuildRecord,
  role: APIRole,
  changes: Partial<APIRole>,
  by: By,
) {
  const changed = (Object.keys(changes) as (keyof APIRole)[])
    .filter((key) => !isDeepStrictEqual(changes[key], role[key]))
    .map((key) => change(key, role[key] ?? null, changes[key] ?? null));
  Object.assign(role, changes);
  announceRole(mock, guild, GatewayDispatchEvents.GuildRoleUpdate, { role });
  if (changed.length)
    recordAudit(mock, guild, {
      action_type: AuditLogEvent.RoleUpdate,
      user_id: by.id,
      target_id: role.id,
      changes: changed,
      reason: by.reason,
    });
}

/**
 * Puts the roles in the order `lowestFirst`, numbered from 1. Each role that moves is announced, from
 * the lowest, and so is one in `asked`: the test guild announced a role it was asked to move even when
 * that one ended up where it was. The audit log entry has no changes, and its count, the roles that
 * moved, is inferred.
 */
export function orderRoles(
  mock: DiscordMock,
  guild: GuildRecord,
  lowestFirst: APIRole[],
  asked: APIRole[],
  by: By,
) {
  const announced = lowestFirst.filter(
    (role, i) => role.position !== i + 1 || asked.includes(role),
  );
  lowestFirst.forEach((role, i) => (role.position = i + 1));
  for (const role of announced)
    announceRole(mock, guild, GatewayDispatchEvents.GuildRoleUpdate, { role });
  if (announced.length)
    recordAudit(mock, guild, {
      action_type: AuditLogEvent.RolePositionUpdate,
      user_id: by.id,
      target_id: null,
      options: { count: String(announced.length) },
      reason: by.reason,
    });
}

/** Throws unless `moderator` could do it in the Discord app: Manage Roles, and a role above each of `roles`. */
function requireReach(
  mock: DiscordMock,
  guild: GuildRecord,
  moderator: APIUser,
  roles: APIRole[],
  action: string,
) {
  const manages =
    computePermissions(mock.state, guild, moderator.id) &
    Permission.ManageRoles;
  if (manages && roles.every((role) => canReach(guild, moderator.id, role)))
    return;
  const names = roles.map((role) => role.name).join(" and ");
  throw new Error(
    `discordjs-test-kit: ${moderator.username} can't ${action}: it needs Manage Roles and a role above ${names}`,
  );
}

/** `moderator` gives `target` the role from the Discord app, or takes it back. */
export function moderateMemberRole(
  mock: DiscordMock,
  guild: GuildRecord,
  moderator: APIUser,
  target: APIUser,
  role: APIRole,
  held: boolean,
) {
  if (role.managed)
    throw new Error(
      `discordjs-test-kit: ${role.name} is a bot's own role, which nobody can give or take`,
    );
  requireReach(
    mock,
    guild,
    moderator,
    [role],
    held
      ? `give ${target.username} ${role.name}`
      : `take ${role.name} from ${target.username}`,
  );
  const member = guild.members.get(target.id);
  if (!member)
    throw new Error(
      `discordjs-test-kit: ${target.username} isn't a member of ${guild.name}`,
    );
  setMemberRole(mock, guild, member, role, held, moderator);
}

/**
 * `moderator` makes a role from the Discord app. Like one the bot makes, it starts at the bottom, and
 * without `permissions` it has @everyone's.
 */
export function moderateNewRole(
  mock: DiscordMock,
  guild: GuildRecord,
  moderator: APIUser,
  name: string,
  permissions?: bigint,
) {
  const held = computePermissions(mock.state, guild, moderator.id);
  if (!(held & Permission.ManageRoles))
    throw new Error(
      `discordjs-test-kit: ${moderator.username} can't create ${name}: it needs Manage Roles`,
    );
  const missing = (permissions ?? 0n) & ~held;
  if (missing)
    throw new Error(
      `discordjs-test-kit: ${moderator.username} can't give ${name} permissions they don't have: ${permissionNames(missing)}`,
    );
  const everyone = guild.roles.get(guild.id)!;
  const role: APIRole = {
    ...everyone,
    id: snowflake(),
    name,
    permissions: String(permissions ?? everyone.permissions),
    position: 1,
  };
  addRole(mock, guild, role, moderator);
  return role;
}

/** `moderator` deletes the role from the Discord app. */
export function moderateRoleDeletion(
  mock: DiscordMock,
  guild: GuildRecord,
  moderator: APIUser,
  role: APIRole,
) {
  if (role.managed)
    throw new Error(
      `discordjs-test-kit: ${role.name} is a bot's own role, which nobody can delete`,
    );
  requireReach(mock, guild, moderator, [role], `delete ${role.name}`);
  deleteRole(mock, guild, role, moderator);
}

/** `moderator` edits the role from the Discord app, which grants only permissions they have. */
export function moderateRole(
  mock: DiscordMock,
  guild: GuildRecord,
  moderator: APIUser,
  role: APIRole,
  {
    name = role.name,
    permissions = BigInt(role.permissions),
    mentionable = role.mentionable,
    ...others
  }: {
    name?: string | undefined;
    permissions?: bigint | undefined;
    mentionable?: boolean | undefined;
  },
) {
  // Types stop these. In JavaScript, one left out in silence would fail the test for another reason.
  const [other] = Object.keys(others);
  if (other)
    throw new Error(
      `discordjs-test-kit: editRole can't change ${other}: it takes name, permissions, mentionable`,
    );
  requireReach(mock, guild, moderator, [role], `edit ${role.name}`);
  const missing =
    permissions &
    ~BigInt(role.permissions) &
    ~computePermissions(mock.state, guild, moderator.id);
  if (missing)
    throw new Error(
      `discordjs-test-kit: ${moderator.username} can't give ${role.name} permissions they don't have: ${permissionNames(missing)}`,
    );
  const changes = { name, permissions: String(permissions), mentionable };
  editRole(mock, guild, role, changes, moderator);
}

/** `moderator` drags the role next to `other`, from the Discord app. */
export function moderateRolePosition(
  mock: DiscordMock,
  guild: GuildRecord,
  moderator: APIUser,
  role: APIRole,
  side: "above" | "below",
  other: APIRole,
) {
  const action = `move ${role.name} ${side} ${other.name}`;
  if (role === other)
    throw new Error(`discordjs-test-kit: can't ${action}: that's one role`);
  // Under their own highest role is as high as a moderator can put one.
  const underTheirs =
    side === "below" && other === highestRole(guild, moderator.id);
  requireReach(
    mock,
    guild,
    moderator,
    underTheirs ? [role] : [role, other],
    action,
  );
  const ranked = rankedRoles(guild).filter((r) => r !== role);
  ranked.splice(ranked.indexOf(other) + (side === "above" ? 1 : 0), 0, role);
  orderRoles(mock, guild, ranked, [], moderator);
}
