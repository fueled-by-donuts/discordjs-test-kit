import type { APIGuildScheduledEventRecurrenceRule } from "discord-api-types/v10";
import {
  dateProblems,
  isObject,
  NOT_A_MODEL,
  notInEnum,
  outOfRange,
  REQUIRED,
  type Problem,
} from "./limits.js";

// How a scheduled event repeats: resources/guild-scheduled-event#guild-scheduled-event-recurrence-rule-object.
// The docs give discord.js's numbers for `frequency`. Each refusal, each default and each next date below is
// the test guild's (2026-12-31).

const [YEARLY, MONTHLY, WEEKLY, DAILY] = [0, 1, 2, 3];
const DAY = 86_400_000;

/** The days a daily event can keep to: "Mon - Fri", "Tue - Sat", "Sun - Thu" and the weekends next to them. */
const SETS_OF_DAYS = new Set([
  "0,1,2,3,4",
  "1,2,3,4,5",
  "0,1,2,3,6",
  "4,5",
  "5,6",
  "0,6",
]);

type Rule = Partial<
  Record<keyof APIGuildScheduledEventRecurrenceRule, unknown>
>;

const inOrder = (days: unknown) =>
  Array.isArray(days) ? days.toSorted((a, b) => Number(a) - Number(b)) : null;
const sizeOf = (list: unknown) => (Array.isArray(list) ? list.length : 0);

function numbersIn(
  path: Problem["path"],
  value: unknown,
  min: number,
  max: number,
): Problem[] {
  if (value == null) return [];
  if (!Array.isArray(value))
    return [
      {
        path,
        code: "SET_TYPE_CONVERT",
        message: "Only iterables may be used in a SetType",
      },
    ];
  return value.flatMap((item, i) =>
    Number.isInteger(item) && item >= min && item <= max
      ? []
      : [notInEnum([...path, i], item)],
  );
}

/** The fields of a rule that Discord can't read. */
export function malformedRule(rule: unknown): Problem[] {
  const at = "recurrence_rule";
  if (rule == null) return [];
  if (!isObject(rule)) return [{ path: [at], ...NOT_A_MODEL }];
  const { start, frequency, by_n_weekday: nth } = rule;
  return [
    ...(start == null ? [{ path: [at, "start"], ...REQUIRED }] : []),
    ...dateProblems([at, "start"], start),
    ...(frequency == null
      ? [{ path: [at, "frequency"], ...REQUIRED }]
      : [YEARLY, MONTHLY, WEEKLY, DAILY].includes(frequency as number)
        ? []
        : [notInEnum([at, "frequency"], frequency)]),
    ...numbersIn([at, "by_weekday"], rule.by_weekday, 0, 6),
    ...numbersIn([at, "by_month"], rule.by_month, 1, 12),
    ...(Array.isArray(nth) ? nth : []).flatMap((item, i) =>
      outOfRange([at, "by_n_weekday", i, "n"], item?.n, 1, 5, "int32"),
    ),
  ];
}

/** A rule Discord can read, and doesn't take. It names the first thing wrong. */
export function unsupportedRule(rule: unknown): Problem[] {
  if (rule == null) return [];
  const {
    frequency,
    interval,
    by_weekday: days,
    by_n_weekday: nth,
    by_month: months,
    by_month_day: dates,
    by_year_day,
    count,
    end,
  } = rule as Rule;
  const problem = (kind: string, message: string): Problem[] => [
    {
      path: ["recurrence_rule"],
      code: `GUILD_SCHEDULED_EVENT_INVALID_RECURRENCE_RULE_${kind}`,
      message,
    },
  ];
  const every = interval == null ? 1 : Number(interval);
  if (
    [by_year_day, count, end].some((field) => field != null) ||
    !(every === 1 || (every === 2 && frequency === WEEKLY))
  )
    return problem(
      "UNSUPPORTED",
      "This field is not supported for recurring events.",
    );
  if (nth != null && (frequency !== MONTHLY || sizeOf(nth) !== 1))
    return problem("MONTHLY", "Invalid monthly recurring event.");
  if (days != null && frequency === DAILY)
    return SETS_OF_DAYS.has(inOrder(days)!.join())
      ? []
      : problem("WEEKDAY", "Invalid set of weekdays for recurring events.");
  if (days != null && (frequency !== WEEKLY || sizeOf(days) > 1))
    return problem("WEEKLY", "Invalid weekly recurring event.");
  if (
    (months != null || dates != null) &&
    (frequency !== YEARLY || sizeOf(months) !== 1 || sizeOf(dates) !== 1)
  )
    return problem("YEARLY", "Invalid yearly recurring event.");
  return [];
}

/** A rule as Discord gives it back: every field, the days in order. */
export function storedRule(
  value: unknown,
): APIGuildScheduledEventRecurrenceRule | null {
  if (value == null) return null;
  const rule = value as Rule;
  return {
    start: new Date(String(rule.start)).toISOString(),
    end: null,
    frequency: rule.frequency,
    interval: rule.interval ?? 1,
    by_weekday: inOrder(rule.by_weekday),
    by_n_weekday: rule.by_n_weekday ?? null,
    by_month: rule.by_month ?? null,
    by_month_day: rule.by_month_day ?? null,
    by_year_day: null,
    count: null,
  } as APIGuildScheduledEventRecurrenceRule;
}

/** Monday is 0 here, and Sunday in JavaScript. */
const weekday = (date: Date) => (date.getUTCDay() + 6) % 7;
const weekOf = (date: Date) => Math.floor(date.getTime() / DAY) - weekday(date);

function fallsOn(rule: APIGuildScheduledEventRecurrenceRule, date: Date) {
  const start = new Date(rule.start);
  const day = weekday(date);
  switch (Number(rule.frequency)) {
    case DAILY:
      return rule.by_weekday?.length ? rule.by_weekday.includes(day) : true;
    case WEEKLY:
      return (
        day === (rule.by_weekday?.[0] ?? weekday(start)) &&
        ((weekOf(date) - weekOf(start)) / 7) % rule.interval === 0
      );
    case MONTHLY: {
      const nth = rule.by_n_weekday?.[0];
      return nth
        ? day === nth.day && Math.ceil(date.getUTCDate() / 7) === nth.n
        : date.getUTCDate() === start.getUTCDate();
    }
    default:
      return (
        date.getUTCMonth() + 1 ===
          (rule.by_month?.[0] ?? start.getUTCMonth() + 1) &&
        date.getUTCDate() === (rule.by_month_day?.[0] ?? start.getUTCDate())
      );
  }
}

/** The rule's first date after `after`, or undefined for one that never comes, such as February 30. */
export function nextOccurrence(
  rule: APIGuildScheduledEventRecurrenceRule,
  after: number,
): Date | undefined {
  const start = Date.parse(rule.start);
  const first = Math.max(0, Math.floor((after - start) / DAY));
  // February 29 can be eight years away.
  for (let day = first; day < first + 8 * 366 + 2; day++) {
    const date = new Date(start + day * DAY);
    if (date.getTime() > after && fallsOn(rule, date)) return date;
  }
  return undefined;
}
