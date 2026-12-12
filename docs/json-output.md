# JSON output

With `--json`, read one document from stdout, including on failure. Use `npm run --silent` to avoid npm's
banner. The `umami-harness.v1` envelope evolves by adding fields. Ignore fields you don't need.

## The envelope

Real responses from a lab (Umami 3.5.1), reformatted for space. `--version --json` works without a project.

```json
{
  "schema": "umami-harness.v1",
  "ok": true,
  "command": "version",
  "generatedAt": "2026-12-12T08:21:09.352Z",
  "harness": {"version": "0.2.2"},
  "umami": null,
  "website": null,
  "privacy": null,
  "data": {"text": "umami-harness 0.2.2 (Umami 3.4.0+, tested 3.4.0, 3.4.1, 3.5.1)", "supportedUmami": {"floor": "3.4.0", "tested": ["3.4.0", "3.4.1", "3.5.1"], "cloud": "unverified"}},
  "warnings": []
}
```

With a strict project, `events --utm-source newsletter --json` exits 5 before contacting Umami.

```json
{
  "schema": "umami-harness.v1",
  "ok": false,
  "command": "events",
  "generatedAt": "2026-12-12T08:21:10.424Z",
  "harness": {"version": "0.2.2"},
  "umami": {"flavor": "self-hosted", "baseUrl": "http://127.0.0.1:3971", "version": null},
  "website": {"key": "example", "id": "11111111-2222-4333-8444-555555555555"},
  "privacy": {"profile": "strict", "widened": false, "affected": false, "unlocked": [], "config": "umami-harness.config.json"},
  "error": {"kind": "privacy_guard", "code": "EVENTS_WITH_ACQUISITION", "message": "events restricted by --utm-source would join events to how visitors arrived", "fix": "read that audience's traffic with traffic, pages or sources (--utm-source works there)", "exitCode": 5},
  "warnings": []
}
```

- `umami`, `website` and `privacy` can be null without a loaded configuration.
- `umami.version` is `{ value, source }` on every answer that reached Umami: `3.5.1` from the telemetry script, or a
  probe range (`>=3.5.0`, `3.4.x`) when telemetry is off. It is null on a refusal (nothing was sent) or when the version
  cannot be told.
- `privacy.affected` means this answer used an [opt-in capability](privacy.md).
- Check `warnings` even on success. Explicit configuration and retry notices appear there.

`error` may also carry `status` (the HTTP status of Umami's answer), `rule` (the guard rule that refused, for
`privacy_guard`) and `policy` (the project's `privacy.policyRef`, for `privacy_guard`).

## Exit codes

| Code | Kind | Meaning |
|---|---|---|
| 0 | | success |
| 1 | `internal` | a bug: report it with the output of the same command run with `UMAMI_HARNESS_DEBUG=1` |
| 2 | `usage` | a bad command line |
| 3 | `config` | the config, the project or the environment is wrong |
| 4 | `auth` | the credential is missing, malformed, refused, or cannot read the website |
| 5 | `privacy_guard` | refused by the privacy guard: the refusal is the answer, do not work around it |
| 6 | `upstream` | Umami answered with an error or something unexpected |
| 7 | `network` | Umami could not be reached |
| 10 | `findings` | the command worked and found something that needs a look (`status` / `privacy` with `--fail-on attention`, `doctor` with a failing check, `provision` blocked or a read-back that fails) |

## Error codes

| Kind | Codes |
|---|---|
| `internal` | `INTERNAL` |
| `usage` | `UNKNOWN_COMMAND`, `UNKNOWN_OPTION`, `OPTION_NOT_APPLICABLE`, `BAD_VALUE`, `CONFLICTING_OPTIONS`, `MISSING_OPTION`, `UNKNOWN_FUNNEL`, `UNKNOWN_SEGMENT`, `AMBIGUOUS_SEGMENT`, `SEGMENT_UNSUPPORTED` |
| `config` | `CONFIG_NOT_FOUND`, `CONFIG_INVALID_JSON`, `CONFIG_INVALID`, `CONFIG_PROFILE_NOT_ACKNOWLEDGED`, `WEBSITE_UNKNOWN`, `CATALOGUE_UNREADABLE`, `TOKEN_CACHE_IN_PROJECT`, `NODE_TOO_OLD`, `CLOUD_UNSUPPORTED` (provision on Umami Cloud), `ADMIN_PASSWORD_FILE` (provision: the admin password file is missing, empty or readable by others), `CONFIG_EXISTS` (init over an existing config without `--force`), `DOTENV_NOT_IGNORED` (`init` or `provision --apply` would write the key to a dotenv file git tracks or does not ignore; `--force` overrides "not ignored", never "tracked"), `DOTENV_OUTSIDE_PROJECT` (the config's `dotenv` resolves outside the project and every checkout of its repository; `--dotenv PATH` may point anywhere), `DOTENV_UNREADABLE` (the dotenv path is a directory or cannot be read) |
| `auth` | `CREDENTIAL_MISSING`, `CREDENTIAL_MALFORMED`, `CREDENTIAL_REFUSED`, `TWO_FACTOR_REQUIRED`, `WEBSITE_NOT_READABLE` (the credential works, but its user cannot view the website), `NOT_ADMIN` (provision: the admin login is not an admin) |
| `privacy_guard` | `PER_VISITOR_REFUSED` (a per-visitor command such as `sessions`), `BREAKDOWN_REFUSED` (`sources --by city`), `PERSONAL_VALUE` (a flag value that reads as one person's data, never echoed), `ENDPOINT_REFUSED`, `PARAM_REFUSED`, `EVENTS_WITH_ACQUISITION`, `FILTER_LIST_REFUSED` (attribution: a list or a negation on an answer joined to acquisition), `VALUES_NOT_ALLOWED`, `IDENTIFIER_NAME`, `SEGMENT_REFUSED`, `PROFILE_REQUIRED`, `COMMAND_DISABLED`, `ADMIN_REFUSED` (provision's own allow-list) |
| `upstream` | `UMAMI_ERROR`, `UMAMI_NOT_JSON` (an HTML page, not Umami: check `instance.url`), `UMAMI_CONTRACT`, `UMAMI_VERSION_UNSUPPORTED`, `UMAMI_PARTIAL_LISTING` |
| `network` | `UNREACHABLE`, `TIMEOUT` (one request took longer than `--timeout`, 30 s by default, tries included; library: `connect({ timeoutMs })`), `ABORTED` (the library caller's `signal` cancelled it), `TLS`, `REDIRECT_REFUSED` |
| `findings` | `FINDINGS` |

## Warnings

`warnings` is a list of `{ code, message }`:

| Code | When |
|---|---|
| `caveat` | a dated note from the config (`websites.<key>.caveats`) whose date falls in the period |
| `no_hostname_filter` | the website has no `hostnames`: every hostname counts, localhost and previews too |
| `retry` | a request was retried (a timeout, a 429 or 5xx, a reset connection; a 500 is tried twice, the others four times) |
| `note` | any other line the client logged (for example a token refreshed) |
| `profile_from_explicit_config` | a non-strict profile comes from a config chosen with `--config` / `UMAMI_HARNESS_CONFIG` |
| `small_counts_withheld` | an answer restricted by acquisition (attribution profile) withheld small counts |
| `dotenv_not_ignored` | a `provision agent` dry run whose dotenv file `--apply` would refuse (tracked, not ignored, or unverifiable) |

## Findings

`status` and `privacy` report findings: `{ code, severity: "attention" | "info", message, suggestion? }`. With
`--fail-on attention`, any `attention` finding exits 10.

| Command | Code | Severity |
|---|---|---|
| `status` | `credential_admin` | attention: the credential acts as an admin |
| `status` | `credential_not_view_only` | attention: the credential's global role is not view-only |
| `status` | `websites_listing_unreadable` | attention: `/api/websites` did not answer a list |
| `status` | `website_not_readable` | attention: the configured website cannot be read |
| `status` | `credential_sees_many_websites` | attention: the credential sees websites beyond the configured ones |
| `status` | `website_not_listed` | info: the website is not in the user's listing (normal for a view-only team member on 3.4.x) |
| `status` | `version_unsupported` | attention: Umami is older than the floor |
| `status` | `version_untested` | attention: Umami is newer than the newest tested version |
| `status` | `version_inexact` | info: telemetry is off, and the probes place Umami at 3.5.0 or newer without the exact version |
| `status` | `data_stale` | attention: no data for longer than `staleHours` |
| `status` | `production_stale` | attention: no pageview from the production hostnames in `staleHours` |
| `status` | `privacy_profile_widened` | attention: a profile other than strict is active |
| `status` | `instance_cleartext` | attention: `instance.url` is plain `http://` to a host other than this machine, so the credential crosses the network unencrypted |
| `privacy` | `identified_sessions` | attention: sessions carry an `identify()` id |
| `privacy` | `session_properties` | attention: sessions carry `identify()` properties |
| `privacy` | `identifier_event_properties` | attention: event properties whose names read as identifiers |
| `privacy` | `acquisition_event_properties` | attention: event properties whose names read as acquisition |
| `privacy` | `recorder_enabled` | attention: session replay or heatmaps are on |
| `privacy` | `non_production_hostnames` | info: other hostnames send to this website |
| `privacy` | `privacy_incomplete` | attention: a part of the check could not be read |

## `data`, per command

Shared pieces:

```ts
type PeriodOut = {
  label: string; current: { start: string; end: string }; previous: { start: string; end: string };
  partial?: true;   // the period includes today: it ends now, and the previous one ends at the same elapsed time
  compare?: "year"; // --compare year: previous is the same span a year earlier (52 weeks for --week)
};
type Change = { current: number; previous: number; delta: number; pct: number | null }; // pct null when previous is 0
// A rate or an average: null without visits, and its delta and pct with it; bounceRate's pct is always null.
type RateChange = { current: number | null; previous: number | null; delta: number | null; pct: number | null };
type HostScope = string[] | string; // the hostnames counted, "all", or a description
type FilterInfo = { segment?: {...}; direct?: {...}[]; applied: string; query: Record<string, string>; notes: string[] };
```

A previous period that starts before the website's data does not read as "no traffic" by itself: Umami clamps a
range's start to the website's reset date (*Settings → Data → Reset*) and, on Umami Cloud without a subscription, to
about 6 months back. A `previous` of 0 with `pct: null` ("new" in the text output) right after a reset, or on an old
period on Cloud, means "not measured", not "nothing happened"; `status` shows the first and last days with data.

Under the attribution profile, an answer restricted by acquisition may hold `null` where a count was withheld, with
`"withheld": "<N"` next to it, and carries `suppressed: { minCount, withheld, note }` and `privacy` (the flag).

| Command | `data` |
|---|---|
| `help`, `--help` | `{ text, topic: null, commands: [{ name, summary }] }` or `{ text, topic, synopsis, profile, options: [{ name, kind, value?, help, profiles? }] }` for one command: `profile` is the config's privacy profile (null without a config), and `options` are those it accepts (`profiles` lists the profiles an option needs) |
| `--version` | `{ text, supportedUmami: { floor, tested, cloud } }` |
| `status` | `{ instance: { baseUrl, flavor, heartbeat, version }, credential: { kind, username, role, isAdmin, authType }, websites: { atLeast, listed, configured, leastPrivilege, note }, website: { key, id, readable, firstEvent, lastEvent, hoursSinceLastEvent, productionViewsLast24h }, findings }` |
| `segments` | `{ meaning, segments: [{ id, name, type, match, filters, sessionPropertyFilters, applicable, refused?, refusedBy?, createdAt, updatedAt }] }` |
| `traffic` | `{ period, hostnames, page?, meaning, metrics: { visitors, visits, views: Change; bounceRate, avgVisitSeconds, viewsPerVisit: RateChange }, unit?, series?: [{ date, views, visitors, days?, visits?, partial? }], partialDays?, filter? }` (`bounceRate`, `avgVisitSeconds` and `viewsPerVisit` are null without visits. With `--by`: `unit` is `day`, `week` or `month` and `series` has a point for every day, ISO week or month of the period, zeros included; a week or month point is named by its first day and carries `days` (its days in the period), `visits` and `partial`) |
| `pages` | `{ period, hostnames, kind: "path" \| "entry" \| "exit", meaning, rows: [{ path, visitors, visits, views }], filter? }` |
| `sources` | `{ period, hostnames, page?, meaning, breakdowns: [{ by, label, rows: [{ value } & Change] }], filter? }` |
| `events` | `{ period, hostnames, page?, meaning, catalogue, events: [{ name, status } & Change], neverFired: [{ name, previous }], uncatalogued: { known, legacy, unknown: [{ name, count, reason }] } }` |
| `events --event E` | `{ period, hostnames, event, occurrences: { current, previous }, meaning, properties: [{ name, type, count }] }` (`occurrences`: times the event fired; retries a full 500-row list at 10,000 names and fails on a still-full list) |
| `events --event E --values` | `{ period, hostnames, event, occurrences, meaning, properties: [{ name, count, values?: [{ value, count }], withheld? }] }` |
| `events --by day\|week\|month` | `{ period, hostnames, page?, meaning, unit, days: string[], buckets?: string[], partialDays, partialBuckets?: string[], events: [{ name, total, firstDay, lastDay, counts: number[] }] }` (`counts` follow `days`, or `buckets` (each week's Monday, each month's 1st) by week or month; `partialBuckets` lists the buckets the period covers only in part, by week or month) |
| `events --by page` | `{ period, hostnames, meaning, pages: [{ path, visitors, events: [{ name, count }] }] }` (the top pages by distinct visitors) |
| `funnel` | `{ period, hostnames, name, note, steps: [{ label, kind, ofFirst } & Change], side: [...] }` |
| `funnel --ordered` | `{ period, hostnames, name, ordered: true, windowMinutes, meaning, steps: [{ label, sessions, ofFirst, droppedFromPrevious }] }` |
| `goal` | `{ period, hostnames, goal: { type, value }, meaning, reached: Change, sessions: Change, rate: { current, previous } }` |
| `journeys` | `{ period, hostnames, steps, startStep?, endStep?, meaning, journeys: [{ items, count }], withheld: { journeys, visits: number \| null }, minVisits }` (`visits` is null when the sum is under `minVisits`) |
| `realtime` | `{ hostnames, activeVisitors: { count, window, scope }, last30Minutes: { meaning, totals: { views, visitors, events, countries }, topUrls, topReferrers, topCountries } }` |
| `privacy` | `{ period: { scope, label, current }, hostnames: "all", complete, checks: { identifiedUsers: { count, capped }, sessionProperties, identifierEventProperties, acquisitionEventProperties, recorderEnabled, nonProductionHostnames }, findings }` |
| `attribution` | `{ period, hostnames, conversion: { type, value }, model, meaning, total: { occurrences, visitors, visits }, dimensions: [{ key, label, rows: [{ name, sessions }] }], minCount, privacy }` (a `total` under `minCount` is null; when the merged `(fewer than N each)` row sums under it, the smallest row shown is merged in, or, with none, that row's `sessions` and the totals are null) |
| `doctor` | `{ config, checks: [{ id, status: "pass" \| "info" \| "warn" \| "fail" \| "skip", message, fix?, website? }], summary: { pass, info, warn, fail, skip } }` (`info`: nothing to do, such as a version hidden by telemetry being off) |
| `init` | `{ root, config, detected: [{ kind, value, source }], website: { key, id, name, hostnames, timezone, source }, instance, credential: { variable, source }, run, files: [{ path, action, note? }], warnings, next, doctor }` |
| `install-skill` | `{ root, target, run, file: { path, action } }` |
| `provision agent` / `check` | `{ mode, admin, agent, team, websites, steps: [{ id, status, … }], transfers, shares, key, writes?, readBack? }` (never a password, a token or a whole key: `key.prefix` is Umami's public 14-character prefix) |

`doctor` check ids, in order: `node.version`, `config.found`, `config.valid`, `privacy.profile`,
`credential.present`, `credential.format`, `dotenv.ignored`, `token_cache.location`, `catalogue.readable`,
`instance.tls`, `instance.reachable`, `instance.is_umami`, `instance.version`, `credential.works`, `credential.least_privilege`,
`website.readable`, `website.hostnames`, `data.arriving` (the last three, and `catalogue.readable`, once per
website). A dotenv file doctor may not or cannot read (outside the project, a directory) fails `dotenv.ignored`
with the fix; the other checks still run, with the credentials from the environment.

The `meaning` strings say what each number counts; read them before comparing numbers across commands.
