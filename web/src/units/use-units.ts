import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Metric, Preferences, Problem } from "@/api/generated";
import {
  getPreferencesOptions,
  listMetricsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import {
  type Conversion,
  metricConversion,
  workoutConversion,
  type WorkoutField,
} from "@/units/convert";
import {
  differenceFormatter,
  type Formatter,
  unitFormatter,
} from "@/units/format";
import { type ResolvedUnits, resolveUnits } from "@/units/resolve";

/**
 * How the values of a metric type or of a field of a workout show for the
 * user: the conversions of their unit, and the formatter of the converted
 * values, which a chart takes for its axes, tooltips and table.
 */
export interface UnitView extends Conversion {
  /** Writes a value in the unit shown, already converted, with its unit. */
  readonly format: Formatter;
  /**
   * Writes a difference in the unit shown, already converted with
   * `toDisplayDifference`, with its sign, such as "+1.8 °F".
   */
  readonly formatDifference: Formatter;
}

/** The units of the user, and the views of their types and workouts. */
export interface UserUnits {
  /** The unit of each dimension of the preferences, once resolved. */
  readonly units: ResolvedUnits;
  /**
   * The view of the metric type of `key`. A key that the metric types do not
   * list shows its values as they are, as a count without a unit.
   */
  metric(key: string): UnitView;
  /** The view of a field of a workout. */
  workout(field: WorkoutField): UnitView;
}

/** The answer of `useUnits`. */
export interface UnitsQuery {
  /**
   * The units of the user, once their preferences and the metric types have
   * loaded, and undefined until both have.
   */
  data: UserUnits | undefined;
  /**
   * The error of a request that failed, the preferences first, or null, for
   * `errorMessage`.
   */
  error: Problem | null;
}

/** The type of the keys that the metric types do not list. */
const unknownType = { unit: "count" } as const;

/**
 * The units of the user from their preferences, the metric types, the
 * locale of the browser for a user without a unit system, and the language
 * of the formatters. The view of a type or a field is made once, so that a
 * chart that receives its formatter again receives the same function.
 */
function userUnits(
  preferences: Pick<Preferences, "unitSystem" | "units">,
  types: readonly Pick<Metric, "key" | "unit" | "dimension" | "displayUnit">[],
  { locale, lng }: { locale: string; lng: string },
): UserUnits {
  const units = resolveUnits(preferences, locale);
  const typesByKey = new Map(types.map((type) => [type.key, type]));
  const views = new Map<string, UnitView>();

  function cachedView(id: string, convert: () => Conversion): UnitView {
    let view = views.get(id);
    if (view === undefined) {
      const conversion = convert();
      view = {
        ...conversion,
        format: unitFormatter(conversion.unit, lng),
        formatDifference: differenceFormatter(conversion.unit, lng),
      };
      views.set(id, view);
    }
    return view;
  }

  return {
    units,
    metric: (key) =>
      cachedView(`metric:${key}`, () =>
        metricConversion(typesByKey.get(key) ?? unknownType, units),
      ),
    workout: (field) =>
      cachedView(`workout:${field}`, () => workoutConversion(field, units)),
  };
}

/**
 * The units and the formatters of the user, from their preferences and the
 * metric types, read through the generated client, in the language of the
 * app. The only place where components get them: no other code converts
 * units (ADR 0016, Units).
 */
export function useUnits(): UnitsQuery {
  const { i18n } = useTranslation();
  const lng = i18n.language;
  const preferences = useQuery(getPreferencesOptions());
  const metrics = useQuery(listMetricsOptions());

  const data = useMemo(
    () =>
      preferences.data && metrics.data
        ? userUnits(preferences.data, metrics.data.items, {
            locale: navigator.language,
            lng,
          })
        : undefined,
    [preferences.data, metrics.data, lng],
  );

  return { data, error: preferences.error ?? metrics.error };
}
