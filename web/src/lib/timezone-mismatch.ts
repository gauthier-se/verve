/**
 * How long the zone of the browser must differ from the timezone of the user
 * before the app offers to switch to it.
 */
const mismatchDelayMs = 24 * 60 * 60 * 1000;

/**
 * A zone of the browser that differs from the timezone of the user, as the
 * web app keeps it while the user travels (Edge cases of
 * user-preferences-and-profile.md).
 */
export interface TimezoneMismatch {
  /** The zone of the browser, as an IANA name. */
  zone: string;
  /** Since when the zone of the browser differs, as an ISO 8601 time. */
  since: string;
  /** Whether the user kept their timezone rather than switch to `zone`. */
  kept: boolean;
}

/** The timezone of the user, null without one, and the zone of the browser. */
export interface Zones {
  preference: string | null;
  browser: string;
}

/**
 * The mismatch once the app sees `zones` at `now`, from the one it kept
 * before, `entry`: none when the zones match or the user has no timezone,
 * the same while the zone of the browser stays, and a new one from `now`
 * when it moves to another zone. It never changes the timezone of the user.
 */
export function trackMismatch(
  entry: TimezoneMismatch | null,
  zones: Zones,
  now: Date,
): TimezoneMismatch | null {
  if (zones.preference === null || zones.browser === zones.preference) {
    return null;
  }
  if (entry?.zone === zones.browser) {
    return entry;
  }
  return { zone: zones.browser, since: now.toISOString(), kept: false };
}

/**
 * Whether the app offers to switch to the zone of `entry` at `now`: once it
 * has differed for 24 hours, unless the user kept their timezone.
 */
export function offersSwitch(
  entry: TimezoneMismatch | null,
  now: Date,
): boolean {
  if (entry === null || entry.kept) {
    return false;
  }
  return now.getTime() - Date.parse(entry.since) >= mismatchDelayMs;
}

/**
 * The mismatch once the user keeps their timezone: the switch is offered no
 * more until the zone of the browser changes again.
 */
export function keepPreference(entry: TimezoneMismatch): TimezoneMismatch {
  return { ...entry, kept: true };
}

/**
 * Where the web app keeps the mismatch, which the server never sees: it does
 * not know the zone of the browser.
 */
const timezoneMismatchKey = "verve.timezoneMismatch";

/**
 * The mismatch that the app keeps, or null without a valid one or when local
 * storage throws, as in a private window.
 */
export function readTimezoneMismatch(): TimezoneMismatch | null {
  try {
    return parseMismatch(localStorage.getItem(timezoneMismatchKey));
  } catch {
    return null;
  }
}

/**
 * Keeps `entry` as the mismatch, or removes the one kept when it is null.
 * Without local storage, the app keeps none, and so never offers a switch.
 */
export function writeTimezoneMismatch(entry: TimezoneMismatch | null) {
  try {
    if (entry === null) {
      localStorage.removeItem(timezoneMismatchKey);
    } else {
      localStorage.setItem(timezoneMismatchKey, JSON.stringify(entry));
    }
  } catch {
    // Without local storage, there is nothing to keep or remove.
  }
}

/** Forgets the mismatch, once the user switched or the session ends. */
export function forgetTimezoneMismatch() {
  writeTimezoneMismatch(null);
}

/** The mismatch that `raw` holds, or null when it holds no valid one. */
export function parseMismatch(raw: string | null): TimezoneMismatch | null {
  if (raw === null) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { zone, since, kept } = value as Record<string, unknown>;
  if (
    typeof zone !== "string" ||
    typeof since !== "string" ||
    Number.isNaN(Date.parse(since)) ||
    typeof kept !== "boolean"
  ) {
    return null;
  }
  return { zone, since, kept };
}
