import type { Preferences, Units } from "@/api/generated";

/** A unit system of the preferences: `metric` or `imperial`. */
export type UnitSystem = NonNullable<Preferences["unitSystem"]>;

/**
 * The unit of each dimension of the preferences for a user, once the unit
 * system and its overrides apply: `ftin` is feet and inches.
 */
export type ResolvedUnits = {
  readonly [D in keyof Units]: NonNullable<Units[D]>;
};

/** The regions whose locales use the imperial system (FR-2). */
const imperialRegions: ReadonlySet<string> = new Set(["US", "LR", "MM"]);

/** The units of each unit system, before overrides. */
const systemUnits: Record<UnitSystem, ResolvedUnits> = {
  metric: {
    weight: "kg",
    distance: "km",
    height: "cm",
    energy: "kcal",
    temperature: "degC",
    elevation: "m",
  },
  imperial: {
    weight: "lb",
    distance: "mi",
    height: "ftin",
    energy: "kcal",
    temperature: "degF",
    elevation: "ft",
  },
};

/**
 * The unit system of a user without one: `imperial` when the region of
 * `locale` is the United States, Liberia or Myanmar, and `metric` otherwise.
 * A locale without a region takes the one of its likely subtags, so that
 * `en` counts as the United States, and a locale that is not one is metric.
 */
export function localeUnitSystem(locale: string): UnitSystem {
  let region: string | undefined;
  try {
    region = new Intl.Locale(locale).maximize().region;
  } catch {
    return "metric";
  }
  return region !== undefined && imperialRegions.has(region)
    ? "imperial"
    : "metric";
}

/**
 * The units of a user: the units of their unit system, or of the system of
 * `locale`, the locale of the browser, while they have none, each replaced
 * by the override of its dimension when there is one.
 */
export function resolveUnits(
  preferences: Pick<Preferences, "unitSystem" | "units">,
  locale: string,
): ResolvedUnits {
  const system =
    systemUnits[preferences.unitSystem ?? localeUnitSystem(locale)];
  const overrides = preferences.units;
  return {
    weight: overrides.weight ?? system.weight,
    distance: overrides.distance ?? system.distance,
    height: overrides.height ?? system.height,
    energy: overrides.energy ?? system.energy,
    temperature: overrides.temperature ?? system.temperature,
    elevation: overrides.elevation ?? system.elevation,
  };
}
