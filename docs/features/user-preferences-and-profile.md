# User preferences and profile

- **Status:** Planned
- **Milestone:** M2 (timezone, FR-3, in M1)
- **Related:** [Internationalization](platform-i18n.md), [Storage and aggregates](data-storage-and-aggregates.md), [Sleep page](page-sleep.md), [Workouts](page-workouts.md), [Energy expenditure](goals-energy-expenditure.md)

## Summary

Per-user settings that drive display and calculations: language, units, timezone, theme, week start, sleep window, goals, heart rate settings, and a profile (date of birth, sex, height) needed for zones, BMI and energy estimates. Profile values are prefilled from Apple Health when available.

## User stories

- As a user, I want metric units but kilocalories, or imperial units with kilojoules.
- As a user, I want "today" and my nights to follow my timezone.
- As a user, I want my heart rate zones to use my real maximum heart rate.

## Scope

### In scope

- Display preferences, time preferences, profile, heart rate settings.
- Prefill from Apple Health data.

### Out of scope

- Per-device preferences (all preferences are stored server-side and follow the user).

## Functional requirements

- **FR-1**: Language: English or French (more as contributed). Without a preference, the language is the one of [Internationalization](platform-i18n.md) FR-5: the browser language when Verve supports it, else the default language of the instance ([Accounts and administration](accounts-and-administration.md) FR-14), else English.
- **FR-2**: Units: a unit system (`metric` or `imperial`) plus per-dimension overrides:

  | Dimension | Options |
  |---|---|
  | Weight | kg, lb, st |
  | Distance | km, mi |
  | Height | cm, ft and in |
  | Energy | kcal, kJ |
  | Temperature | degC, degF |
  | Elevation | m, ft |

  - `metric` gives kg, km, cm, kcal, degC and m, and `imperial` gives lb, mi, ft and in, kcal, degF and ft. An override replaces the unit of one dimension.
  - A user without a unit system gets `imperial` when the region of the browser locale is the United States, Liberia or Myanmar, and `metric` otherwise. The instance has no default units.
  - Each curated type has a dimension in the catalog ([Storage and aggregates](data-storage-and-aggregates.md) FR-1), which says how its values are shown:

    | Dimension | Shown in | Examples |
    |---|---|---|
    | `weight` | the Weight unit | `body_mass`, `lean_body_mass` |
    | `distance` | the Distance unit | `distance_walking_running`, `six_minute_walk_test_distance` |
    | `height` | the Height unit | `height` |
    | `length` | cm, or in when the Height unit is ft and in | `waist_circumference`, `walking_step_length`, `running_stride_length` |
    | `energy` | the Energy unit | `active_energy_burned`, `dietary_energy_consumed` |
    | `temperature` | the Temperature unit | `body_temperature`, `sleeping_wrist_temperature` |
    | `elevation` | the Elevation unit | `underwater_depth` |
    | `speed` | km/h, or mph when the Distance unit is mi | `walking_speed`, `running_speed` |
    | `mass` | g, mg or µg, whatever the units of the user | `dietary_protein` (g), `dietary_iron` (mg), `dietary_vitamin_d` (µg) |

    A `mass` type gives its unit in the catalog, the one the Health app shows it in, so that protein never shows in pounds. A type without a dimension, uncurated types included, shows its canonical unit, such as `count/min` or `mmHg`.
  - The fields of a workout have fixed dimensions: distance, elevation gain and loss, energy, and the pace and speed of the workout follow the Distance unit (min/km or min/mi, km/h or mph).
  - A temperature difference, such as the deviation of the sleeping wrist temperature from its baseline ([Sleep page](page-sleep.md) FR-5), converts without the offset of the scale.

- **FR-3** (M1): Timezone: IANA timezone, detected from the browser at first login and confirmed by the user. The user can change it later on the account page, and from M2 in the Time section of the preferences page (UX notes). Changing it triggers recomputation of hourly and daily aggregates.
- **FR-4**: Week start: Monday or Sunday. Used for weekly aggregates, weekly volume and check-in scheduling defaults.
  - The server computes the weeks ([Storage and aggregates](data-storage-and-aggregates.md) FR-11) and never sees the locale, so the week start of the locale is stored rather than computed on read: the setup wizard and the first-login timezone dialog also store the week start of the browser locale (`Intl.Locale` week info: Sunday when it gives Sunday, Monday otherwise, and Monday when the browser gives none) when the user has none.
  - The server uses Monday for a user without one, such as a user who confirmed their timezone in M1, and the web app does the same, so that its weeks match the ones of the server.
- **FR-5**: Sleep window: the start hour of the 24 hour window used to assign sleep to nights, a whole hour from 0 to 23 (18 by default, for 18:00), nights labeled by wake-up date. The sleep goal is a goal of FR-10.
- **FR-6**: Theme: `light`, `dark` or `system`, `system` by default, which follows the system preference (`prefers-color-scheme`), and its changes while the app is open. The pages without a session follow the system preference too. The app shell sets the class `dark` and the `color-scheme` of `<html>` (`web/src/theme/theme.ts`), which the Tailwind dark variant and the colors of `web/src/styles.css` follow, and keeps the last theme of the session to show it at the next load ([Single binary](platform-single-binary.md), UX notes).
- **FR-7**: Profile: date of birth, sex used for physiological formulas (`female`, `male`, `not_specified`), height. The date of birth is from 1900-01-01 to 13 years ago, and the height is from 0.5 to 2.5 m. When the sex is `not_specified` or unknown, formulas use the average of both variants and the UI says so.
- **FR-8**: Heart rate settings:
  - Maximum heart rate: a manual value from 100 to 240 bpm, or without one the Tanaka estimate `208 - 0.7 x age`, rounded to the nearest bpm, with the age in whole years from the date of birth (FR-7) on today in the timezone of the user, a user born on 29 February being a year older on 1 March of a year without one. Without a manual value or a date of birth, the maximum is unknown. When the highest heart rate of the last 12 months, the highest daily maximum of `heart_rate` rounded to the nearest bpm, exceeds the maximum, or the maximum is unknown, it is offered as a suggestion, never applied by itself. The 12 months end today in the timezone of the user and start the day after the same date a year before.
  - Resting heart rate: a manual value from 30 to 120 bpm, or without one the median of the daily means of `resting_heart_rate` over the last 30 days, today and the 29 days before in the timezone of the user, rounded to the nearest bpm, unknown without a sample there. The median of an even count of days is the mean of the two middle daily means, rounded once: 50.6 and 51.6 give 51.
  - Zone method: `percent_max`, a percentage of the maximum (by default), `karvonen`, a percentage of the heart rate reserve (the maximum minus the resting heart rate) added to the resting heart rate, or `custom`.
  - Zone bounds: the 5 lower bounds of the zones, strictly increasing, in percent for `percent_max` and `karvonen` (50, 60, 70, 80, 90 by default) and in bpm for `custom`. Zone 5 has no upper bound, and a heart rate below the lower bound of zone 1 is in no zone.

  The server computes the effective values, since the time in zone of a workout needs them there ([Workouts](page-workouts.md) FR-4): one function of `internal/preferences` computes them for the workouts and for `GET /api/v1/account/heart-rate`, which answers the maximum and the resting heart rate with their origins, the 5 zones in bpm and the suggestion (Data and API notes). The page shows them rather than computing them again. A method that needs an unknown value, such as `karvonen` without a resting heart rate, gives no zones.
- **FR-9**: Prefill from Apple Health: each field of the profile has an origin, `user` or `apple_health`.
  - An XML import stores the date of birth and the sex of the `Me` element with the origin `apple_health` while the field has no `user` value, and a later import updates them on the same condition. `HKBiologicalSexFemale` and `HKBiologicalSexMale` give `female` and `male`, `HKBiologicalSexOther` gives `not_specified`, and `HKBiologicalSexNotSet`, an unknown sex or a missing one leaves the field as it is. So does a date of birth that is empty, missing or refused by FR-7, today being the day the import was created in the timezone of the user, so that a resumed import stores what an uninterrupted one does.
  - The height of the origin `apple_health` is read from the latest `height` sample of the user each time the profile is read, never copied, so that a new sample shows at once and no import has to update the profile.
  - A value that the user sets has the origin `user`, and imports never overwrite it. Clearing it gives the field back to Apple Health: the height of the latest sample at once, the date of birth and the sex at the next import that carries them.
  - The page marks the values of the origin `apple_health` "from Apple Health".
- **FR-10**: Goals used across pages: daily steps goal (1 to 100,000 steps), sleep goal (60 to 960 minutes), weekly exercise goal (1 to 3,000 minutes). Defaults: 10,000 steps, 8 h, 150 min. The sleep goal lives here only, and FR-5 keeps the sleep window.
- **FR-11**: Changing preferences takes effect immediately in the UI. Server-side computations depending on them are recomputed in the background:
  - a new timezone recomputes the hourly and daily aggregates (FR-3) and the sleep nights,
  - a new sleep window recomputes the sleep nights ([Sleep page](page-sleep.md) FR-8).

  The week start, units, heart rate settings, goals and the other preferences apply on read and recompute nothing: weekly values are computed on read ([Storage and aggregates](data-storage-and-aggregates.md) FR-6), and so are heart rate zones.
- **FR-12**: Stale threshold: the hours without data after which an origin or a Health Auto Export automation counts as stale, from 1 to 168, 24 by default. The sync status of the [Today page](page-today.md) (FR-5) and `sync.stale` of [Notifications](notifications.md) (M3) both use it.
- **FR-13**: Today layout: the ordered list of the cards of the [Today page](page-today.md), named by their id (FR-1 there), each with a hidden flag: `[{"card": "sleep", "hidden": false}, {"card": "steps", "hidden": true}]`. It is changed from the Today page only (FR-6 there). An unknown or repeated card answers 422 `today_layout_invalid`. A card that the layout does not list, such as one that a later version adds, shows after the listed ones until the user moves it.

## UX notes

- Preferences page (M2), `/settings/preferences`, after Account in the settings navigation ([Accounts and administration](accounts-and-administration.md), UX notes): one page rather than five, since the sections are short and the navigation already has eight entries. Its sections, in this order, are each saved on its own, with their own button, so that saving one keeps the edits of another:
  - Profile: the date of birth, the sex and the height of FR-7, in the Height unit, which it follows at once, converting a typed height and keeping the other edits, saved with `PATCH /api/v1/account/profile`. A value of Apple Health is marked "from Apple Health" (FR-9), and clearing a value of the user gives the field back to Apple Health. Saving sends the fields that the user changed only, an emptied one as `null`, so that a value of Apple Health left as it is keeps following Apple Health, then shows the profile that the API answers, with the values of Apple Health that cleared fields get back. Without a sex, or with `not_specified`, the section says that formulas use the average of both variants. A profile that does not load leaves the section with why in place of its form, and the other sections still show.
  - Display: the language, the unit system and its overrides, and the theme.
  - Time: the timezone, the week start, the sleep window and the stale threshold (FR-12).
  - Heart rate: the settings of FR-8, with the effective values of `GET /api/v1/account/heart-rate`: the maximum and the resting heart rate with their origin, the 5 zones by their lower bounds in bpm, as the API answers them, and the suggestion, which a button copies into the manual maximum. Without a maximum, the section asks for a date of birth or a manual value, and links to the Profile section. The manual maximum and resting heart rate are empty without a value, since the effective values show what their defaults give. Choosing `custom` empties the bounds, which it asks for in bpm, and leaving it gives the bounds back to their default percents. Saving the profile or the heart rate settings refreshes the effective values.
  - Goals: the goals of FR-10, the sleep goal in hours and minutes.

  A field without a value shows the value it gets by default, marked as the default, and the user can go back to the default, which saves `null`. The fields of the profile and the manual heart rates are the exceptions above. The Today layout (FR-13) is not there: the Today page changes it.
- Units preview next to the selector ("72.4 kg", "2,150 kcal").
- Timezone at first login (M1): when the user of the session has no timezone, the shell opens a dialog with the zone of the browser (`Intl.DateTimeFormat().resolvedOptions().timeZone`) in an editable field. Confirming stores it, and from M2 the week start of the browser locale when the user has none (FR-4). "Not now" or Escape closes the dialog until the app loads again, and the days of the user stay in UTC until then.
- Timezone on the account page (M1), `/settings/account` ([Accounts and administration](accounts-and-administration.md), UX notes): the same editable field as the first-login dialog, holding the timezone of the user, or the zone of the browser while they have none, saved with `PATCH /api/v1/account/preferences`. A note says that a change recomputes the hourly and daily values, and `timezone_invalid` is translated. In M2, the field moves from the account page to the Time section of the preferences page, with the travel suggestion of the edge cases.

## Data and API notes

- `user_preferences` and `user_profile` tables. A user has no `user_preferences` row until they set a preference, nor a `user_profile` row until they set a profile value or an import stores one, and the rows are deleted with them. The height of Apple Health is never stored there (FR-9).
- Endpoints: `GET/PATCH /api/v1/account/preferences` (timezone only in M1, the preferences of FR-1, FR-2, FR-4 to FR-6, FR-8, FR-10, FR-12 and FR-13 joining it in M2), `GET/PATCH /api/v1/account/profile` and `GET /api/v1/account/heart-rate` (M2).
- `GET /api/v1/account/preferences` answers every preference, each `null` until the user sets it, so that the web app can tell a default from a choice. The default applies on read, so that the defaults that depend on the browser stay live, and a later change of a default reaches the users who never chose. `PATCH` takes the preferences to change, keeps the ones left out, takes `null` to unset one, and answers as `GET` does. A value out of its list or range answers 422 with the code of its field, the one of the first in the order of the table when several are invalid, and a request with an invalid value changes nothing. A body that does not match the schema, such as a fraction or a string where a whole number is expected, an unknown field, or a card without its `hidden` flag, answers 422 `validation_failed`, as every body of the API does.

  | Field | Values | Without a value | Code |
  |---|---|---|---|
  | `timezone` | an IANA name (FR-3, M1) | UTC | `timezone_invalid` |
  | `language` | `en`, `fr` | the order of FR-1 | `language_unsupported` |
  | `unitSystem` | `metric`, `imperial` | from the browser region (FR-2) | `unit_system_invalid` |
  | `units` | an object of overrides: `weight` (`kg`, `lb`, `st`), `distance` (`km`, `mi`), `height` (`cm`, `ftin`), `energy` (`kcal`, `kJ`), `temperature` (`degC`, `degF`), `elevation` (`m`, `ft`) | the unit of the system | `units_invalid` |
  | `theme` | `light`, `dark`, `system` | `system` | `theme_invalid` |
  | `weekStart` | `monday`, `sunday` | `monday` (FR-4) | `week_start_invalid` |
  | `sleepWindowStart` | a whole hour, 0 to 23 | 18 | `sleep_window_start_invalid` |
  | `staleThresholdHours` | a whole number of hours, 1 to 168 | 24 | `stale_threshold_hours_invalid` |
  | `goals` | an object of whole numbers: `steps` (1 to 100,000), `sleepMinutes` (60 to 960), `exerciseMinutesPerWeek` (1 to 3,000) | 10,000, 480, 150 | `goals_invalid` |
  | `heartRate` | an object: `maxHeartRate`, `restingHeartRate`, `zoneMethod`, `zoneBounds` (below) | FR-8 | `heart_rate_invalid` |
  | `todayLayout` | a list of `{"card": "steps", "hidden": false}` (FR-13) | the order of [Today](page-today.md) FR-1, no card hidden | `today_layout_invalid` |

  ```json
  {
    "timezone": "Europe/Paris",
    "language": null,
    "unitSystem": "metric",
    "units": {"weight": null, "distance": null, "height": null, "energy": "kJ", "temperature": null, "elevation": null},
    "theme": "dark",
    "weekStart": "monday",
    "sleepWindowStart": null,
    "staleThresholdHours": null,
    "goals": {"steps": 8000, "sleepMinutes": null, "exerciseMinutesPerWeek": null},
    "heartRate": {"maxHeartRate": null, "restingHeartRate": null, "zoneMethod": "karvonen", "zoneBounds": null},
    "todayLayout": null
  }
  ```

- The objects `units`, `goals` and `heartRate` answer all their fields, each `null` until set. `PATCH` replaces an object as a whole: its fields left out or `null` take their default, and `null` for the object unsets all of them. A section of the page sends its objects whole, and bounds in percent never stay behind when the zone method becomes `custom`, whose bounds are in bpm.
- `heartRate` holds `maxHeartRate` (a whole number from 100 to 240, or `null` for the Tanaka estimate), `restingHeartRate` (a whole number from 30 to 120, or `null` for the 30-day median of `resting_heart_rate`), `zoneMethod` (`percent_max`, `karvonen` or `custom`, `null` for `percent_max`) and `zoneBounds`, the 5 lower bounds of the zones as whole numbers, strictly increasing: from 1 to 100 percent for `percent_max` and `karvonen`, `null` giving 50, 60, 70, 80, 90, and from 30 to 240 bpm for `custom`, which needs them.
- The timezone is checked as in M1: a name that is not an IANA name answers 422 `timezone_invalid`, and so do the empty name and `Local`, which `time.LoadLocation` would read as UTC and as the zone of the server. `GET /api/v1/auth/me` includes the timezone, so that the web app knows at once whether to ask for it.
- Names are checked against the timezone database of the system, then the one embedded in the binary (`time/tzdata`), so that every name loads on a system without one, such as Windows. The `posix/` and `right/` trees that many systems install beside the IANA names answer 422 `timezone_invalid` too: the embedded database has neither, and `right/` counts leap seconds.
- `preferences.Location` gives the effective zone of a user for the computations: their timezone, or UTC until they confirm one.
- `GET /api/v1/account/profile` answers the fields of FR-7, each with its origin (FR-9), and `null` while unknown:

  ```json
  {
    "dateOfBirth": {"value": "1989-04-12", "origin": "apple_health"},
    "sex": {"value": "female", "origin": "user"},
    "height": {"value": 1.72, "origin": "apple_health"}
  }
  ```

  `PATCH` takes plain values, such as `{"height": 1.75}`, keeps the fields left out, stores the ones given with the origin `user`, and answers as `GET` does. `null` clears the value of the user and gives the field back to Apple Health (FR-9), and changes nothing for a value of Apple Health. A date of birth that is not a date, before 1900-01-01 or less than 13 years before today in the timezone of the user answers 422 `date_of_birth_invalid`, a sex out of its list `sex_invalid`, and a height out of 0.5 to 2.5 m `height_invalid`, the code of the first in the order `dateOfBirth`, `sex`, `height` when several are invalid. The height is in meters, the canonical unit of `height`. A request with an invalid value changes nothing.
- `GET /api/v1/account/heart-rate` answers the effective values of FR-8, the ones the workouts use:

  ```json
  {
    "maxHeartRate": {"value": 182, "origin": "estimated"},
    "restingHeartRate": {"value": 52, "origin": "median"},
    "zoneMethod": "karvonen",
    "zones": [117, 130, 143, 156, 169],
    "suggestedMaxHeartRate": 191
  }
  ```

  - Both values are in bpm, with the shape of the profile fields. The origin of the maximum is `manual` or `estimated`, and the maximum is `null` without a manual value or a date of birth. The origin of the resting heart rate is `manual` or `median`, and it is `null` without a manual value or a sample in the last 30 days.
  - `zones` holds the lower bounds of the 5 zones in bpm, rounded to the nearest bpm, and is `null` when the method needs an unknown value.
  - `suggestedMaxHeartRate` is the highest daily maximum of `heart_rate` over the last 12 months, read from the daily aggregates and rounded to the nearest bpm, when it exceeds the maximum or the maximum is unknown, and `null` otherwise.
  - One function of `internal/preferences` computes these values, for this endpoint and for the time in zone of the workouts ([Workouts](page-workouts.md) FR-4). The zones of every workout, past ones included, use the current values, since they are computed on read (FR-11).
- Values are always stored in canonical units, the SPA converts for display and input, in `web/src/units/` only. A value in st or in ft and in is a number of stones or feet, which shows as two parts, "11 st 5.6 lb" and "5 ft 8 in", leaving out a part of zero, and a field typed as two parts converts back from both. A difference, such as the deviation of the sleeping wrist temperature, shows with its sign, "+1.8 °F", and without one once it rounds to zero. The pace of a workout is in s/m, shown in minutes and seconds, "5:32 /km". A type without a dimension shows its canonical unit, but `count`, which shows the number alone, `fraction`, which shows as a percentage, and `s`, which shows as a duration.

## Edge cases

- No date of birth: age-based estimates are disabled and pages that need them ask for it.
- No timezone yet (a user who has not logged in to the web app): aggregates use UTC until the user confirms one.
- Timezone changed while traveling (M2): the server does not know the zone of the browser, so the web app keeps in `localStorage["verve.timezoneMismatch"]` the zone of the browser, since when it differs from the preference, and whether the user kept the preference, checked when the app loads and when the page becomes visible again. After 24 hours, the shell shows a banner that offers to switch to the zone of the browser, saved as the preference, or to keep the preference. Keeping it hides the banner until the zone of the browser changes again. The entry is removed once the zones match again and when the session ends, at logout as when it expires, and the preference never changes by itself. Without local storage, as in some private windows, the app keeps no entry and never offers the switch. A user without a timezone gets the first-login dialog instead.

## Acceptance criteria

- [ ] Every displayed value follows the selected units, including chart axes and tooltips.
- [ ] Changing the timezone moves the day boundaries of Today and daily charts.
- [ ] Prefilled profile values never overwrite manual edits.

## Future ideas

- Multiple saved locations or automatic timezone from travel.
