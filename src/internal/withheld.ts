import { OverwriteType, type APIChannel } from "discord-api-types/v10";
import { computePermissions, Permission } from "./payloads.js";
import type { DiscordState } from "./state.js";

/** Every permission Discord documents. */
const EVERY = Object.values(Permission).reduce((all, bit) => all | bit, 0n);

/**
 * One permission the bot goes without, for the Permission check. It's gone from what the bot's invite
 * grants, and denied to the bot in every channel where it would still hold it, so what discord.js
 * computes (`permissionsFor`) and what an interaction carries (`app_permissions`) agree with the
 * refusals. Members keep theirs.
 */
export class Withheld {
  private administrator = false;

  constructor(
    private readonly state: DiscordState,
    private readonly permission: bigint,
  ) {}

  /** The invite's `permissions` without it. An administrator gets every other one instead. */
  from(permissions: bigint): bigint {
    this.administrator ||= (permissions & Permission.Administrator) !== 0n;
    return this.administrator ? this.others() : permissions & ~this.permission;
  }

  private others() {
    return EVERY & ~Permission.Administrator & ~this.permission;
  }

  /** Denies it to the bot in `channel`, whatever the overwrites there allow. */
  denyIn(channel: APIChannel) {
    if (!("permission_overwrites" in channel)) return;
    const { bot } = this.state;
    const guild = this.state.requireGuild(channel.guild_id!);
    const overwrites = channel.permission_overwrites ?? [];
    const held = computePermissions(this.state, guild, bot.id, channel);
    // An administrator isn't stopped by a channel's overwrites, so the stand-in for one isn't either.
    const short = this.administrator && (this.others() & ~held) !== 0n;
    if (!(held & this.permission) && !short) return;
    const own = overwrites.find((o) => o.id === bot.id);
    const [allow, deny] = this.administrator
      ? [this.others(), this.permission]
      : [
          BigInt(own?.allow ?? 0) & ~this.permission,
          BigInt(own?.deny ?? 0) | this.permission,
        ];
    channel.permission_overwrites = [
      ...overwrites.filter((o) => o !== own),
      {
        id: bot.id,
        type: OverwriteType.Member,
        allow: String(allow),
        deny: String(deny),
      },
    ];
  }
}
