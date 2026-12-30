const DISCORD_EPOCH = 1420070400000n;
let increment = 0n;

/** A real-shaped snowflake: timestamp in the high bits, so ordering by id is ordering by time. */
export function snowflake(now = Date.now()): string {
  increment = (increment + 1n) & 0xfffn;
  return (((BigInt(now) - DISCORD_EPOCH) << 22n) | increment).toString();
}

/** When `id` was made. */
export const timeOf = (id: string) =>
  Number((BigInt(id) >> 22n) + DISCORD_EPOCH);

/** events/gateway#sharding-formula: "shard_id = (guild_id >> 22) % num_shards". */
export function shardOf(guildId: string, shardCount: number): number {
  return Number((BigInt(guildId) >> 22n) % BigInt(shardCount));
}

/** The smallest number every count from 1 to 16 divides. In milliseconds, 12 minutes. */
const ANY_COUNT_TO_16 = 720_720;

/**
 * An id `shardOf` puts on `shard`, whether the bot runs `recommended` shards or any number up to 16: a
 * test makes its guilds before the bot says how many it runs. The id's time is the latest one that
 * fits, 12 minutes ago at most when `recommended` is 16 or less.
 */
export function snowflakeOnShard(shard: number, recommended: number): string {
  let cycle = ANY_COUNT_TO_16;
  while (cycle % recommended) cycle += ANY_COUNT_TO_16;
  const now = Date.now();
  const sinceEpoch = now - Number(DISCORD_EPOCH);
  return snowflake(now - ((sinceEpoch - shard) % cycle));
}
