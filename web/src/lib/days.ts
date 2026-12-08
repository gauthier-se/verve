/** A calendar day as an input of type date writes it: YYYY-MM-DD. */
const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The year, month (1 to 12) and day of `day`, or undefined when it is not one. */
function parseDay(day: string) {
  const match = dayPattern.exec(day);
  if (match === null) {
    return undefined;
  }
  const [year, month, date] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  const utc = new Date(Date.UTC(year, month - 1, date));
  // Date.UTC rolls February 30 over to March, and reads years 0 to 99 as
  // 1900 to 1999.
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== date
  ) {
    return undefined;
  }
  return { year, month, date };
}

/** Whether `value` is a calendar day that exists, written YYYY-MM-DD. */
export function isDay(value: unknown): value is string {
  return typeof value === "string" && parseDay(value) !== undefined;
}

/** The midnight in UTC of `day`, which must be a valid day, in milliseconds. */
function utcMidnight(day: string) {
  const parsed = parseDay(day);
  if (parsed === undefined) {
    throw new Error(`not a day: ${day}`);
  }
  return Date.UTC(parsed.year, parsed.month - 1, parsed.date);
}

/** The day after `day`, both written YYYY-MM-DD. */
export function nextDay(day: string): string {
  const next = new Date(utcMidnight(day) + 24 * 60 * 60 * 1000);
  return next.toISOString().slice(0, 10);
}

/** The offset from UTC of `timeZone` at `instant`, in milliseconds. */
function offsetAt(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value);
  const wallClock = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  return wallClock - (instant - (instant % 1000));
}

/** The day that the clocks of `timeZone` show at `instant`. */
function dayAt(instant: number, timeZone: string) {
  return new Date(instant + offsetAt(instant, timeZone))
    .toISOString()
    .slice(0, 10);
}

/**
 * The first instant of `day` in `timeZone`: its midnight, or the end of the
 * gap when the clocks skip midnight, as they do in some zones when daylight
 * saving time starts.
 */
export function startOfDay(day: string, timeZone: string): Date {
  const midnight = utcMidnight(day);
  // The offset at the midnight in UTC is a guess, which is wrong when the
  // offset changes between it and the midnight of the zone: the offset at
  // the instant that the guess gives is then the right one.
  const guess = midnight - offsetAt(midnight, timeZone);
  const corrected = midnight - offsetAt(guess, timeZone);
  const starts = [guess, corrected].filter(
    (instant) => dayAt(instant, timeZone) === day,
  );
  return new Date(starts.length === 0 ? guess : Math.min(...starts));
}

/** `date` in RFC 3339, to the second, in UTC: 2026-11-01T23:00:00Z. */
export function toRfc3339(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}
