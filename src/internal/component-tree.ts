import { isObject, type Problem } from "./limits.js";

// The components Discord added on 2026-12-17 (docs.discord.com/developers/change-log), by number: the
// oldest discord-api-types the kit takes has no name for them.
export const COLLAPSIBLE = 24;
export const OVERFLOW_MENU = 25;
export const MENU_ACTION_ITEM = 26;
export const COLOR_PICKER = 28;

/**
 * The components `component` holds, each with its place in it, in the order the test guild numbers them
 * (2026-12-31): a row's, section's or container's `components`, those in a collapsible's `items` and
 * an overflow menu's `groups`, then a section's `accessory`. An item or a group isn't a component.
 */
export function childrenOf<T extends object>(
  component: T,
): { child: T; path: Problem["path"] }[] {
  const { components, items, groups, accessory } = component as Record<
    string,
    unknown
  >;
  const inside = (list: unknown, path: Problem["path"]) =>
    Array.isArray(list)
      ? list.flatMap((child: T, i) =>
          isObject(child) ? [{ child, path: [...path, i] }] : [],
        )
      : [];
  const inEach = (holders: unknown, field: string) =>
    Array.isArray(holders)
      ? holders.flatMap((holder, i) =>
          inside(holder?.components, [field, i, "components"]),
        )
      : [];
  return [
    ...inside(components, ["components"]),
    ...inEach(items, "items"),
    ...inEach(groups, "groups"),
    ...(isObject(accessory)
      ? [{ child: accessory as T, path: ["accessory"] }]
      : []),
  ];
}
