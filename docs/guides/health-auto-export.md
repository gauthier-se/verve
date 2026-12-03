# Set up Health Auto Export

[Health Auto Export](https://apps.apple.com/app/id1115567069) is an iOS app whose REST API automations read Apple Health on your iPhone and POST it as JSON to a URL on a schedule. This guide sets up four automations that keep Verve up to date, explains the choices behind them, and tells what to change when a sync fails.

The rules that Verve applies to what the app sends are in the [Health Auto Export endpoint](../features/ingestion-health-auto-export.md) specification.

## Before you start

Verve needs two things before the app can send it data:

1. **An address that your iPhone reaches over HTTPS.** Verve serves plain HTTP and has no built-in TLS, so put it behind a reverse proxy: follow the [reverse proxy guide](../deployment/reverse-proxy.md). Do not use `localhost` or an address that only the server knows: the app runs on the phone. Do not put `/api/v1/ingest/*` behind forward-auth, since the app cannot pass a login page.
2. **An API token with the `ingest` scope.** In Verve, open **API tokens** in the settings, create a token with the **Health Auto Export** preset, and copy it: Verve shows it once. A token with only the `ingest` scope can send data but never read it ([API tokens](../features/api-tokens.md)).

Every automation then uses:

| Setting of the app | Value |
|---|---|
| URL | `https://<host>/api/v1/ingest/health-auto-export` |
| HTTP Headers | key `Authorization`, value `Bearer <token>` |

Replace `<host>` with the public host name of Verve, such as `verve.example.com`, and `<token>` with the token. The four automations can share one token: the imports page tells them apart by the automation name that the app sends with each request.

## Recommended automations

Create four automations of type **REST API** in the app. Splitting the data this way lets each kind of data use the settings that suit it.

| Automation | Data Type | Settings | Sync Frequency |
|---|---|---|---|
| Verve metrics | **Health Metrics**: select every metric except sleep analysis | **Summarize Data** on, **Time Grouping** hours | Every hour (1 Hours) |
| Verve sleep | **Health Metrics**: select sleep analysis only | **Summarize Data** off | Daily, mid-morning (1 Days, run after you wake up) |
| Verve workouts | **Workouts** | **Include Route Data** on, **Include Workout Metrics** on, **Time Grouping** minutes | Every few hours (for example 4 Hours) |
| Verve events | **Symptoms**, **Cycle Tracking**, **Heart Rate Notifications** (one data type per automation if the app asks for one) | Default | Daily (1 Days) |

The **Automation** column is a suggested name: any name works, and Verve shows it on the imports page.

### Settings shared by every automation

| Setting of the app | Value | Why |
|---|---|---|
| Automation Type | REST API | Verve receives pushes over HTTP |
| URL | `https://<host>/api/v1/ingest/health-auto-export` | The endpoint of Verve for the app |
| HTTP Headers | `Authorization`: `Bearer <token>` | Verve refuses a request without a valid token |
| Export Format | JSON | Verve answers `415` to CSV and Markdown |
| Export Version | Version 2 | Verve does not read version 1 |
| Date Range | Since Last Sync | Each run sends what the previous one missed, so a skipped run loses nothing |
| Batch Requests | on | Splits a large export across several requests, each well under the size limit of Verve |
| Enabled | on, once the rest is set | |

Leave **Preferred Sources** and **Excluded Sources** as they are unless you have a reason: Verve already avoids double counting between iPhone and Apple Watch with its source priority.

For automatic runs, iOS needs **Background App Refresh** on for the app and **Low Power Mode** off, and the iPhone must be unlocked at some point: see [Locked iPhone](#the-iphone-was-locked).

### Check the first sync

Run an automation once by hand, then open **Imports** in Verve. Each request of the app is an import of origin Health Auto Export, with the automation name as its client, and the requests of one batched run show as one row that expands to each request. A completed import with records received means the setup works. **Details** shows what happened to the records, with sample error messages when some were not stored.

### Fill in the history

"Since Last Sync" starts from the first run. For your history, upload the Apple Health export of your iPhone once (**Imports**, **Import an Apple Health export**). Verve combines both without double counting: the summarized hours of Health Auto Export and the raw samples of the export for the same hours are deduplicated by source, and the same workout received both ways is flagged as a duplicate.

## Trade-offs

- **Hourly grouping of metrics.** With Summarize Data on and Time Grouping hours, the app sends one point per metric and hour, already deduplicated across your devices by HealthKit. Payloads stay small and the sync stays fast, but the metrics of this automation have a resolution of one hour: you cannot see the minute your heart rate peaked from them. A point of the current hour is replaced when the next sync sends it again with a new value. Days, weeks, months and years work too, with a coarser resolution. Minutes and seconds give finer charts at the cost of much larger payloads.
- **Minute grouping for workout metrics.** Include Workout Metrics with Time Grouping minutes sends the heart rate, cadence, power and speed of each workout by the minute, which gives detailed workout charts even though the metrics automation is hourly. Seconds gives even finer charts with payloads up to sixty times larger.
- **Summarized sleep is not stored.** A summarized sleep point holds totals for a night (hours of core, deep and REM sleep) without saying when each stage happened, so Verve cannot draw the night without inventing its timeline. It counts such points as unsupported. This is why sleep has its own automation, with Summarize Data off: the app then sends each stage with its start and end.

## Troubleshooting

Where Verve rejects a request, the app shows the error of the request. Otherwise the request is accepted, and what happened shows on the **Imports** page: the status of the import, its counters, and in **Details** up to 100 sample error messages. A sample error message names the position of the record in the payload, its type and the reason, such as `record 12 (sleep_analysis): ...`. It never contains a health value.

| Problem | What you see | What to change |
|---|---|---|
| [Version 1 payload](#version-1-payload) | The import fails with `the payload is in export version 1, which Verve does not read: set Export Version to 2 in the automation` | Export Version 2 |
| [CSV automation](#csv-or-markdown-automation) | The app reports `415 Unsupported Media Type`, with `the body must be application/json: set Export Format to JSON in the automation` | Export Format JSON |
| [Unknown time grouping](#unknown-time-grouping) | The import fails with `the time grouping of the automation is not one that Verve reads: "<grouping>", set Time Grouping to hours in the automation` | Time Grouping hours |
| [Summarized sleep](#summarized-sleep) | The import completes, `sleep_analysis` counts as unsupported, with `summarized sleep is not stored, since it gives no time to the stages of a night: turn Summarize Data off in the sleep automation` | Summarize Data off in the sleep automation |
| [Unsupported metric name](#unsupported-metric-name) | The import completes, the name counts as unsupported, with `the catalog lists no type for this metric name, so Verve does not store it` | Nothing, or report it |
| [Unknown unit](#unknown-unit) | The import completes, the records of the metric count as invalid, with `unit "<unit>" is not a unit of <canonical unit>` | Report it |
| [Body too large](#body-too-large) | The app reports `413 Request Entity Too Large`, with `the body is larger than <bytes> bytes, the limit of VERVE_MAX_INGEST_BODY` | Batch Requests on |
| [Locked iPhone](#the-iphone-was-locked) | Imports complete with no record received | Nothing, the next run catches up |
| [Automation removed from the app](#an-automation-was-removed-from-the-app) | The automation stays in the list of automations of Verve and looks stale | Forget it in Verve |

### Version 1 payload

Version 1 differs from version 2 in its workouts. The request is accepted, then the import fails at the first workout in version 1 shape with:

```
the payload is in export version 1, which Verve does not read: set Export Version to 2 in the automation
```

The records before that workout stay stored. Set **Export Version** to **Version 2** in the automation and run it again: Since Last Sync resends what was missed.

### CSV or Markdown automation

Verve reads JSON only. It refuses a request of another content type before reading its body, so the app reports the failure at once:

```
415 Unsupported Media Type
the body must be application/json: set Export Format to JSON in the automation
```

Set **Export Format** to **JSON**.

### Unknown time grouping

Verve reads the time grouping that the app sends with each request (the `automation-aggregation` header) to know how long each summarized point lasts: seconds, minutes, hours, days, weeks, months or years. A grouping that it does not know, such as one added by a newer version of the app, fails the import before any record is stored, since storing a point over an interval of the wrong length would count it twice:

```
the time grouping of the automation is not one that Verve reads: "<grouping>", set Time Grouping to hours in the automation
```

Set **Time Grouping** to hours, and [report the grouping](#report-a-problem-with-the-format) so that Verve learns it.

### Summarized sleep

The import completes, but `sleep_analysis` counts as unsupported in **Details**, with:

```
summarized sleep is not stored, since it gives no time to the stages of a night: turn Summarize Data off in the sleep automation
```

Turn **Summarize Data** off in the automation that exports sleep analysis, and keep sleep analysis out of the summarized metrics automation (see [Trade-offs](#trade-offs)). The same goes for summarized handwashing and toothbrushing, whose points are average durations: export them from an automation with Summarize Data off if you want them.

### Unsupported metric name

Verve stores each metric of the app under a type of its catalog. A metric name that the catalog does not list, such as one added by a newer version of the app, counts as unsupported under the name as received, with:

```
record 3 (<metric name>): the catalog lists no type for this metric name, so Verve does not store it
```

The other metrics of the import are stored. Deselect the metric in the automation to silence the message, or [report the name](#report-a-problem-with-the-format): once the catalog lists it, the next syncs store it.

### Unknown unit

The app lets you choose the units of its export, and Verve converts each value to the canonical unit of its type. A unit that Verve does not know makes the records of that metric invalid, with:

```
record 7 (<metric>): unit "<unit>" is not a unit of <canonical unit>
```

Verve already accepts `bpm`, `mph` and `kmph`, which HealthKit writes otherwise. If another unit shows here, [report it](#report-a-problem-with-the-format), and in the meantime pick another unit for that metric in the app if it offers one.

### Body too large

Verve refuses a request larger than `VERVE_MAX_INGEST_BODY` (1 GB by default), and the app reports:

```
413 Request Entity Too Large
the body is larger than <bytes> bytes, the limit of VERVE_MAX_INGEST_BODY
```

Turn **Batch Requests** on in the automation, so that the app splits the export across several requests. This happens most after a long gap, when Since Last Sync has weeks to send. You can also raise `VERVE_MAX_INGEST_BODY` ([configuration reference](../features/platform-configuration-and-deployment.md)). A `413` from the reverse proxy, without this message, means the limit of the proxy is lower: see Large request bodies in the [reverse proxy guide](../deployment/reverse-proxy.md#what-a-proxy-must-do).

### The iPhone was locked

HealthKit cannot be read while the iPhone is locked. An automation that runs then sends nothing, or an empty payload, whose import completes with no record received. Verve does not count such a run as data received, so the automation still looks stale until real data arrives. Nothing needs to change: Since Last Sync sends the missing data at the next run on an unlocked iPhone. If it happens often, open the app now and then, or keep Background App Refresh on and Low Power Mode off.

### An automation was removed from the app

Verve tracks when each automation last sent data, so that a silent sync is noticed. An automation that you deleted in the app keeps its row and looks stale for good. Forget it in Verve: it accepts a signed-in browser session only, through `DELETE /api/v1/ingest/health-auto-export/automations/{id}`, where `{id}` is the `id` that `GET /api/v1/ingest/health-auto-export/automations` lists for it. For example, in the developer console of a browser tab signed in to Verve:

```js
const { items } = await (await fetch("/api/v1/ingest/health-auto-export/automations")).json();
console.table(items.map(({ id, name, lastDataAt }) => ({ id, name, lastDataAt })));

// Then, with the id of the automation to forget:
await fetch(`/api/v1/ingest/health-auto-export/automations/${encodeURIComponent("<id>")}`, {
  method: "DELETE",
  headers: { "Verve-Csrf": "1" },
});
```

The request answers `204`. If the automation sends again later, Verve tracks it again.

## Report a problem with the format

No request of the app has been captured for Verve. The format comes from the [help center of the app](https://help.healthyapps.dev/en/health-auto-export/export-format) and from open source receivers of the app, listed in [Sources of the format](../features/ingestion-health-auto-export.md#sources-of-the-format). Where those sources are thin, Verve fails or counts the records with a message that names what it met, rather than store wrong data, with one exception: it assumes that the app writes a percentage, such as body fat or blood oxygen saturation, as a percent from 0 to 100, and divides it by 100. If a percentage shows 100 times too small or too large in Verve, this assumption is wrong for that metric.

When something does not import as you expect, open an issue on the [Verve repository](https://github.com/gauthier-se/verve/issues) with:

- the version of the app, and the settings of the automation,
- the sample error messages of the import,
- the **shape** of the payload: its keys, the metric names, units and value types, with every value replaced, such as `{"name": "heart_rate", "units": "count/min", "data": [{"date": "<date>", "Min": <number>, "Avg": <number>, "Max": <number>, "source": "<source>"}]}`.

Never share the values of your payload: dates, measurements, sources and locations are your health data.
