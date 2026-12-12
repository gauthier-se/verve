# 0016. The contract of the chart wrappers

- **Status:** Accepted
- **Date:** 2026-12-12
- **Extends:** [ADR 0003](0003-tanstack-charts-behind-wrappers.md)

## Context

[ADR 0003](0003-tanstack-charts-behind-wrappers.md) put TanStack Charts behind Verve wrappers, named some of them and asked that their API stay in Verve concepts, without writing that API down. Every page of M2 draws its charts with them, and the library is young. Checked against the documentation of TanStack Charts 1.5.0, published 2026-11-07, its defaults do not fit Verve on four points:

- Time: the compact time scale of `@tanstack/charts/scales/time` puts its ticks at UTC boundaries, with English UTC labels, while the points of the series answer ([Storage and aggregates](../features/data-storage-and-aggregates.md) FR-11) start at local hours and local midnights. For a user in Paris, the ticks of a daily chart would sit one or two hours off the bars.
- Values: the default tooltip formats dates in UTC ISO and numbers with the locale of the browser, while the [Metric explorer](../features/page-metric-explorer.md) (FR-10) shows the units of the user and the bucket range.
- Colors: the palette `--ts-chart-1` to `--ts-chart-6` colors series in their order, so a category would change color from one chart to the next.
- Tests: jsdom has no layout and no Canvas, so a test of a rendered chart cannot see what it draws.

## Decision

### Package and boundary

- The package is `@tanstack/charts`, pinned to a minor version in `web/package.json` (`~1.5.0`). Its subpaths bring the `Chart` component (`/react`), the Canvas renderer of a mark (`/canvas`), the shared cursor (`/cursor`), zoom (`/interaction/zoom`), the tooltip (`/tooltip`) and the compact scales (`/scales/*`). No other chart or scale library is added.
- Only `web/src/components/charts/` imports it. An ESLint `no-restricted-imports` rule forbids `@tanstack/charts` and its subpaths in every other file of `web/`, so that lint fails when a page imports the library.

### Props

Each wrapper takes Verve data, never a library type:

```ts
type Point = { start: Date; value: number; source?: string };
type BandPoint = Point & { min: number; max: number };
type Interval = { start: Date; end: Date; category: string };

type TimeFrame = {
  start: Date;
  end: Date;
  bucket?: "hour" | "day" | "week" | "month" | "year";
  timeZone: string;
  weekStart?: "monday" | "sunday";
};
```

- `start` of a point is the UTC instant of the series answer: the local hour, or the local midnight that starts the day, week, month or year of the bucket. A raw point, such as a sample of the streams of a workout, starts at its own instant. `source` is the name of the source that a point used, which the tooltip and the table show when the page gives it ([Metric explorer](../features/page-metric-explorer.md) FR-10). An interval carries its category rather than a value.
- The time frame is the period shown, its start and its end, the end excluded: for a series, the local midnight of `from` and the local midnight after `to`. Its bucket is the one of the series answer, and is absent for raw points, which draw as a line. Its timezone is the IANA name of the timezone of the user, and its week start the one of the user ([User preferences and profile](../features/user-preferences-and-profile.md) FR-4), needed with `week` buckets.
- A value formatter (Units), for the wrappers that draw values, and an accessible label (Accessibility).
- `loading` and `updating`, for the states.

The page turns the answer of the API into these props: no wrapper reads the API.

### Time

Axes, tooltips and tables use the timezone of the user, never UTC and never the timezone of the browser. Dates and times are formatted with `formatDate` ([Internationalization](../features/platform-i18n.md) FR-7) in the language and the timezone of the user.

With buckets, the x domain runs from the start of the bucket that holds the start of the period to the end of the bucket that holds its last day, so that a first week, month or year that begins before `from`, where the series answer puts its point, stays in view. Without buckets, the x domain is the period.

- Bars of buckets use a band scale (`scales/band`) keyed by bucket start. The domain holds every bucket of the period, computed in the timezone of the user, so that a bucket without a point stays an empty slot instead of closing the gap. Each band is labeled with its start, with the fields its bucket needs: the hour for `hour`, the day for `day` and `week`, the month for `month`, the year for `year`. Labels are thinned to fit the width.
- Lines use the time scale (`scales/time`), which places points by elapsed time, so that sparse points sit at their real distance. Its own ticks are UTC, so the wrapper computes the tick values at local boundaries of the timezone of the user, hours, midnights, week starts, first days of months or years depending on the length of the domain, and gives them to the axis with their labels. A line of buckets does not join two points with an empty bucket between them, and a point without a neighbor shows as a dot ([Metric explorer](../features/page-metric-explorer.md), Edge cases).
- A tooltip shows the bucket range in the timezone of the user ([Metric explorer](../features/page-metric-explorer.md) FR-10): the hour and the next for `hour`, the date for `day`, the first and last days for `week`, `month` and `year`. A bucket that the period cuts shows the days of the period only, as the series answer holds them. A raw point shows its instant. Next to the range, the tooltip shows the formatted value of each series, and the source of the point when the page gives it. The wrappers replace the content of the default tooltip, so its UTC dates never show.

### Units

- Wrappers never convert. The page converts the values into the units of the user before it passes them, with the unit conversion of the web app ([User preferences and profile](../features/user-preferences-and-profile.md) FR-2), the one place that converts.
- The page passes a formatter, `(value: number) => string`, built from the dimension of the type and the units of the user, such as "12.4 km" or "7h 32m". Axes, tooltips and the table use it alike, so the chart and its table show the same numbers.
- A duration is passed in the unit its axis reads best, such as hours for a night of sleep or minutes for exercise, so that ticks fall on whole hours or minutes, and its formatter writes it as a duration.

### Colors

- The chart colors are CSS variables of `web/src/styles.css`, each with a light value and a dark value that switch with the theme of the app ([User preferences and profile](../features/user-preferences-and-profile.md) FR-6). They replace the grayscale `--chart-1` to `--chart-5` of shadcn/ui with a palette `--chart-1` to `--chart-6`.
- `styles.css` maps them to the library variables on the container of every wrapper: the palette to `--ts-chart-1` to `--ts-chart-6`, and the tooltip variables to the popover colors of the theme. Axis text and grid lines follow `currentColor`, which the container sets to the muted foreground of the theme.
- A series takes the first palette color, and the second series the second. The previous period and a reference line keep the color of their series and differ from it by their stroke, not by color alone. A band takes the color of its line at a lower opacity, and the line carries the contrast.
- A category takes its color from a fixed map of `web/src/components/charts/`, from its key to a variable of `styles.css`, such as `--chart-sleep-deep` or `--chart-zone-3`, never from the order of the categories present. Deep sleep has the same color on the Today card and on the sleep page. A source takes the palette color of its rank among the sources of the user, ordered by id as `GET /api/v1/sources` lists them, so that it keeps its color across pages and the first six sources never share one. Any other key without an entry, such as the value of an uncurated category type, takes one of the six palette colors from its key, the same key always giving the same color. A chart of categories has a legend.
- In both themes, marks have a contrast of at least 3:1 (WCAG 2.1 SC 1.4.11) and text at least 4.5:1 (SC 1.4.3) against the backgrounds charts sit on, the page and the card. A Vitest test of `styles.css` checks each ratio.

### Wrappers and interactions

| Wrapper | Draws |
|---|---|
| `TimeSeriesChart` | Points as bars or as a line, such as the series of the explorer, the streams of a workout or the hourly bars of the [Today page](../features/page-today.md) (FR-1) |
| `RangeBandChart` | A line of means with a min to max band, from `BandPoint`, such as the discrete metrics of the explorer (FR-4) |
| `IntervalTimeline` | Intervals along time, colored by category, such as sleep stages or category samples, with category names from a function of the page |
| `Sparkline` | A small line of points, without axes or interaction, for the cards of the [Today page](../features/page-today.md) (FR-2) |

`TimeSeriesChart` and `RangeBandChart` share the options of a series, which the explorer offers on both ([Metric explorer](../features/page-metric-explorer.md) FR-6):

- a second series with its own kind, formatter and axis on the right, never on the scale of the first,
- the previous period, overlaid on the same axis, each bucket over the bucket of the same rank from the start of the period,
- a reference line on the same axis, such as the 7-day moving average, which the page computes from the points,
- Canvas marks for a series of more than 1,000 points, axes and interactions staying in SVG (ADR 0003).

Every wrapper but `Sparkline` offers a shared cursor and zoom on x, and `TimeSeriesChart` also offers range selection:

- The shared cursor is a Verve object, made by a function of `web/src/components/charts/` around `createChartCursor`. The page passes it to each chart that shares it, and reads or sets the instant under it, so that hovering a chart of a workout moves the marker of the map and the cursor of the other charts ([Workouts](../features/page-workouts.md) FR-2).
- Zoom uses `zoomX`. The chart does not keep the zoomed range: it reports the new period to the page, at bucket boundaries for bars, and the page turns it into its own period, such as the local dates of the explorer (UX notes), then passes it back.
- Range selection uses `brushX`, so that a range of a workout highlights its segment on the map ([Workouts](../features/page-workouts.md) FR-2). The page holds the range, as the instants of its start and end: the chart reports the range the user draws, and shows with handles the range the page sets, such as a split or a lap the user taps.

Gestures, on every wrapper but `Sparkline`:

- A tap or a hover shows the tooltip and moves the cursor.
- On a touch screen, a horizontal drag scrubs the cursor while a vertical one scrolls the page, and a pinch zooms where zoom is on ([PWA and mobile](../features/pwa-and-mobile.md) FR-8). Since a drag scrubs, a range starts from the page there, and its handles are dragged.
- With a mouse, a drag draws a range where range selection is on, and the wheel or the pinch of a trackpad zooms where zoom is on, as `zoomX` offers them.
- With a keyboard, the chart takes the focus and the arrow keys move the cursor from point to point, with the same tooltip. Zoom and the handles of a range take the keys of `zoomX` and `brushX`.

Animations follow `prefers-reduced-motion` ([PWA and mobile](../features/pwa-and-mobile.md), UX notes): with reduced motion, a chart appears and updates without transition.

### Accessibility

- Every wrapper requires a label, translated by the page, which names the chart to assistive technologies. A wrapper without one does not type check.
- Every wrapper renders its values as a table, hidden visually but not from assistive technologies, captioned with the label: one row per bucket or point, with its range in the timezone of the user, the formatted value of each series and the source when the page gives it, and for an interval its category, start, end and duration.

### States

- While `loading`, a wrapper shows a skeleton of its size.
- Without a point, it shows an empty state with a translated text, which the page can replace, rather than empty axes.
- When the series answer has `updating: true`, it draws the points it has with the "updating" mark of [Storage and aggregates](../features/data-storage-and-aggregates.md) (UX notes), which assistive technologies read too.

### Tests

- Each wrapper builds its library definition in a pure function, tested with Vitest without rendering: scales and their domains, tick values and labels, the formatter in axes and tooltips, marks and their renderer. The time helpers (buckets of a period, bucket ranges, local ticks) are pure functions tested the same way, in a timezone with a 30 minute offset and across changes of daylight saving time.
- The rendered component is tested with Testing Library for what jsdom can see: its label, its table and its states.
- Playwright checks the rendering of each wrapper, SVG and Canvas marks, ticks, tooltip on hover and tap, in Chromium and WebKit, on a test page that only the development build serves, with synthetic series. The page needs no API, so these tests run against the Vite dev server, in a Playwright project of their own next to the tests against the production binary, which never ships the page.

### Other charts

The other charts, such as `Hypnogram`, `SleepRangeChart` and `ZoneBars`, and `CalendarHeatmap` and `TrajectoryChart` of ADR 0003, are specified with the page that first draws them. They live in `web/src/components/charts/` and follow this contract: Verve data, the timezone and a formatter, a label and a table, the states, the colors and the tests.

## Consequences

- A page passes points, a time frame and a formatter: its stories never touch the library, and replacing the library rewrites `web/src/components/charts/` only.
- Ticks, labels and tooltips are Verve code: more than the defaults of the library, but right in every timezone, offsets of 30 and 45 minutes and days of 23 or 25 hours included, and testable without a browser.
- Values are converted once, by the page through the unit conversion of the web app, so that a chart, its table and the statistics next to it agree.
- The source of a point shows only once the series answer carries it: [Storage and aggregates](../features/data-storage-and-aggregates.md) FR-11 does not yet, and the story of the explorer settles it.
- A category keeps its color across pages. A new category with its own color, such as a new sleep stage, needs an entry in the map and a pair of values in `styles.css`.
- jsdom covers the definitions and what assistive technologies read, and Playwright covers the drawing, at the cost of a test page in the development build.
- A minor version of the library is a deliberate bump, checked by the definition tests and the test page.

## Alternatives considered

- **A time scale for bars**: its ticks fall at UTC midnights, and each bar needs a width computed from its bucket. A band scale gives each bucket its slot and its local label.
- **`scaleTime` of `d3-scale` for local ticks**: it computes ticks in the timezone of the browser, which can differ from the timezone of the user (a user who travels), and adds a dependency.
- **Points in canonical units, with a formatter that converts**: the ticks would fall on round canonical values, such as 5 km labeled 3.1 mi on an imperial axis.
- **Colors from the order of the series**: a category would change color with the categories present in a chart, so that Deep sleep would differ between the Today card and the sleep page.
- **The default tooltip of the library**: dates in UTC ISO and numbers in the locale of the browser rather than the language of the user.
