import {
  Base,
  BaseChannel,
  BaseManager,
  BitField,
  Client,
  Collection,
  Guild,
  GuildMember,
  Message,
  Role,
  User,
} from "discord.js";

export type Plain =
  | string
  | number
  | boolean
  | null
  | undefined
  | Plain[]
  | { [key: string]: Plain };

/** Kept in a cache of their own, so a structure that points at one is compared by its id. */
const REFERENCES = [
  BaseChannel,
  Client,
  Guild,
  GuildMember,
  Message,
  Role,
  User,
];

/** The managers whose cache belongs to the structure that has them. */
const OWN = ["permissionOverwrites", "reactions", "members"];

/** Everything a discord.js structure says, as plain data. */
export function plain(
  value: unknown,
  top = true,
  inside: readonly unknown[] = [],
): Plain {
  if (typeof value === "bigint") return String(value);
  if (typeof value === "function" || typeof value === "symbol")
    return undefined;
  if (typeof value !== "object" || value === null) return value as Plain;
  if (value instanceof Date) return value.getTime();
  if (value instanceof BitField) return String(value.bitfield);
  // A poll's answers point back at the poll.
  if (inside.includes(value)) return "↺";
  const path = [...inside, value];
  if (!top && REFERENCES.some((kind) => value instanceof kind))
    return `→ ${(value as { id?: string }).id}`;
  if (value instanceof Collection || value instanceof Map)
    return Object.fromEntries(
      [...value].map(([id, item]) => [String(id), plain(item, top, path)]),
    );
  if (Array.isArray(value))
    return value.map((item) => plain(item, false, path));
  const entries = Object.keys(value).flatMap((key): [string, Plain][] => {
    const field = (value as Record<string, unknown>)[key];
    if (field instanceof BaseManager) {
      if (!OWN.includes(key) || !(value instanceof Base)) return [];
      return [
        [
          key,
          plain((field as unknown as { cache: unknown }).cache, true, path),
        ],
      ];
    }
    return [[key, plain(field, false, path)]];
  });
  return Object.fromEntries(entries);
}

/** Where `a` and `b` differ, one line each: `path: a ≠ b`. Null and left out are the same. */
export function differences(
  a: Plain,
  b: Plain,
  ignored: (path: string) => boolean,
  path = "",
): string[] {
  if (ignored(path)) return [];
  const isNode = (x: Plain) => typeof x === "object" && x !== null;
  if (isNode(a) && isNode(b)) {
    const [left, right] = [a, b] as Record<string, Plain>[];
    return [...new Set([...Object.keys(left!), ...Object.keys(right!)])]
      .toSorted()
      .flatMap((key) =>
        differences(
          left![key],
          right![key],
          ignored,
          path ? `${path}.${key}` : key,
        ),
      );
  }
  if (Object.is(a ?? null, b ?? null)) return [];
  const show = (x: Plain) =>
    x === undefined ? "nothing" : JSON.stringify(x).slice(0, 300);
  return [`${path}: ${show(a)} ≠ ${show(b)}`];
}
