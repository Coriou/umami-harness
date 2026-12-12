# Umami API: what was verified, and how

This file records what umami-harness relies on in Umami's API, and the evidence for each point: a local Docker lab
(`scripts/lab/compose.yml`, seeded by `scripts/lab/seed.mjs`), Umami's source at the release tag, or Umami's docs.
Labs hold synthetic data only. Re-check every point when a new Umami version is added to `SUPPORTED_UMAMI.tested`.

## Labs recorded

| Umami | Postgres | Recorded | Fixture |
|---|---|---|---|
| 3.4.1 | 15 (alpine) | 2026-12-12 | `test/fixtures/lab-3.4.1.json` |
| 3.5.1 | 15 (alpine) | 2026-12-12 | `test/fixtures/lab-3.5.1.json` |

The integration suite (`test/integration/lab.test.ts`, provisioning included) passed on fresh labs at 3.4.0, 3.4.1 and
3.5.1 on 2026-12-12. The two recorded fixtures above are separate from those live runs. The seed changes the admin
password on every version: leaving `admin/umami` on a reachable lab is never right, and 3.5.x requires the change.

## Endpoints the harness calls

Permission: the function and section the route checks at the 3.5.1 tag (`src/app/api/**/route.ts`). Evidence:
**S** source read at 3.4.0 and 3.5.1, **R** recorded from a lab (3.4.1, 3.5.1), **I** called by the integration suite
(3.4.0, 3.4.1, 3.5.1). The parameters accepted are the allow-list in `src/privacy/profiles.ts`; the fields kept are
the sanitizer's (`src/privacy/guard.ts`).

| Endpoint | Permission (3.5.1) | Fields kept | Evidence |
|---|---|---|---|
| `GET /api/heartbeat` | none | `ok` | S R I |
| `GET /api/scripts/telemetry` | none | the version in the script | S R I |
| `GET /api/config` | none (gone in 3.5.0: an HTML 404) | presence only | S R |
| `GET /api/me` | the caller | user id, username, role | S R I |
| `GET /api/websites?includeTeams=1` | the caller's own and team websites | id, name, domain, team id | S R I |
| `GET /api/websites/:id/stats` | `canViewWebsiteSection` overview, compare | totals only | S R I |
| `GET /api/websites/:id/pageviews` | `canViewWebsiteSection` overview, compare | per-period pageviews and sessions | S R I |
| `GET /api/websites/:id/metrics` | `canViewWebsiteSection` overview, events, sessions, compare, breakdown, utm, attribution | `x`, `y` | S R I |
| `GET /api/websites/:id/metrics/expanded` | `canViewWebsiteSection` overview, compare | name and the counts | S R I |
| `GET /api/websites/:id/segments` | `canViewSharedWebsiteFilters` | id, name, the filter keys | S R |
| `GET /api/websites/:id/event-data/events` | `canViewWebsiteSection` events | event name, property name, data type, total | S R I |
| `GET /api/websites/:id/event-data/values` | `canViewWebsiteSection` events | `value`, `total` | S R I |
| `GET /api/websites/:id/events/series` | `canViewWebsiteSection` events | event name, period, count | S R I |
| `GET /api/websites/:id/session-data/properties` | `canViewWebsiteSection` sessions | property name, total | S R |
| `GET /api/websites/:id/goals/stats` | `canViewWebsiteSection` goals | `num`, `total` | S R I |
| `GET /api/websites/:id/funnels/stats` | `canViewWebsiteSection` funnels | per step: type, value, visitors, dropped | S R I |
| `GET /api/websites/:id/journeys` | `canViewWebsiteSection` journeys | the path items and count | S R I |
| `GET /api/websites/:id/attribution` (attribution profile) | `canViewWebsiteSection` attribution | per dimension: name, value; totals | S R I |
| `GET /api/websites/:id/active` | `canViewWebsiteSection` overview, realtime | `visitors` | S R I |
| `GET /api/websites/:id/daterange` | `canViewSharedWebsite` | the first and last dates | S R |
| `GET /api/realtime/:id` | `canViewWebsiteSection` realtime | counts by country, URL and referrer, series, totals, timestamp | S R I |

## Facts the reports depend on

The integration test compares the 28 whole UTC days before the seed date, restricted to
`www.example.com`. It asserts 289 views, 149 visitors and 155 visits on all three versions.

- The harness reads `/stats` once for each period and computes the change from those two totals.
  `/metrics/expanded` may return `pageviews` as a decimal string on PostgreSQL.
- With `utmMedium=eq.email` and `utmCampaign=eq.winter`, all three labs returned 14 views.
  On that slice 3.4.0 and 3.4.1 returned zero bounces, 3.5.1 returned 14.
  [3.4.0](https://github.com/umami-software/umami/blob/v3.4.0/src/queries/sql/getWebsiteStats.ts)
  and [3.4.1](https://github.com/umami-software/umami/blob/v3.4.1/src/queries/sql/getWebsiteStats.ts)
  look for a custom event across the visit when an event filter is present. In
  [3.5.1](https://github.com/umami-software/umami/blob/v3.5.1/src/queries/sql/getWebsiteStats.ts)
  only matching hits contribute. A filtered bounce rate can change on upgrade even with identical traffic.
- Ordered funnels apply the hostname and audience filters to the first step. Later steps join on session
  and time. For `path:/,path:/pricing`, the first step counted 99 sessions on both 3.4 versions and 91 on
  3.5.1. The [3.4 query](https://github.com/umami-software/umami/blob/v3.4.0/src/queries/sql/funnels/getFunnel.ts)
  matches any event with that path. The [3.5.1 query](https://github.com/umami-software/umami/blob/v3.5.1/src/queries/sql/funnels/getFunnel.ts)
  requires the step's event type. The harness leaves the new `strict` option unset.
- `/event-data/values` serves the top 100 values per property. `/event-data/events` and
  `/session-data/properties` cap name lists at 500. Only the event property listing is split into
  smaller windows. A full session property list marks the privacy audit incomplete.
- A full 500-row event metrics listing is retried at 10,000 rows. Source comparisons retry the
  previous period only if a current top value is missing from a full listing. A still-ambiguous
  comparison fails with `UMAMI_PARTIAL_LISTING`.
- A page filter (`path=eq./pricing`) selects hits, like the referrer and UTM filters. On the 28-day slice, `/stats`
  answered 56 views, 56 visitors and 56 visits on all three labs, the same as SQL over the hits on `/pricing` and as
  the seeded "Pricing readers" segment. `/metrics?type=referrer` with it counts the distinct sessions of each referrer
  domain carried by those hits (search.example 9, news.example.org 5, social.example 3). `/metrics?type=channel`
  ranks each visit's first non-empty channel among the selected hits only, so a visit that reached the page from
  another page counts as direct ([getChannelMetrics](https://github.com/umami-software/umami/blob/v3.5.1/src/queries/sql/getChannelMetrics.ts)).
- Umami has no week unit (`getAllowedUnits`, `src/lib/date.ts`). `traffic --by week|month` asks `/stats` once per
  bucket; on 3.5.1 the weekly and monthly visitors, visits and views matched SQL grouped by
  `date_trunc('week'|'month', created_at at time zone 'Europe/Paris')` over visits with a pageview.
  `events --by week|month` sums the daily `/events/series` buckets.
- `/attribution` returns the top 20 rows per dimension; the conversion step must match exactly (a path or an event
  name); each value counts distinct converting sessions; `model` is `first-click` or `last-click`.

Each fixture holds the real answers to every request the golden cases (`test/golden/cases.json`) make, recorded
through the built CLI (`scripts/lab/record.mjs`), with `/api/me`'s echoed token replaced by a sentinel.

## Version detection (`status`)

| Request | 3.4.1 | 3.5.1 |
|---|---|---|
| `GET /api/scripts/telemetry` (no auth) | 200 `text/javascript`, contains `v=3.4.1` | 200 `text/javascript`, contains `v=3.5.1` |
| `GET /api/config` (no auth) | 200 JSON | 404, an HTML page (Next.js) |
| `GET /api/websites/:id/journeys`, website not readable | 401 JSON | 401 JSON |
| `GET /api/websites/:id/journeys`, readable | 200 JSON | 200 JSON |

- With `DISABLE_TELEMETRY` set to any non-empty value (`"0"` included), the telemetry script answers
  `/* telemetry disabled */`, so detection falls back to the `/api/config` probe (`3.4.x` or `>=3.5.0`).
- The floor probe (`<3.4.0`: journeys answers a non-JSON 404) is from the route files at the tags; no pre-3.4 lab was
  run. A JSON 404 or a 401 there means "not readable", not "old".

## Behaviour the reports depend on

- **Website listing** (`GET /api/websites?includeTeams=1`): on 3.4.0 and 3.4.1 a `team-view-only` member sees **no** website of
  its team (0 rows); on 3.5.1 it sees them. `status` therefore never claims an exact count ("at least N", or UNKNOWN).
- **Segments** (`GET /api/websites/:id/segments`): `type` is required (400 without it, both versions). The order of the
  listing differs between versions. 3.5.1 serves the first 20 and ignores paging; the harness fails closed on a short
  listing.
- **Visit duration**: the same seeded data gives `totaltime` 11400 on 3.4.1 and 18960 on 3.5.1 (3.5 counts custom
  events in a visit's span). Visits and bounces match on the hostname-only slice.
- **Event-data values** (`/event-data/values`): 3.5.1 adds `grandTotal` to each row; the sanitizer keeps `value` and
  `total` only.
- **API keys** are created by the user itself (`POST /api/me/api-keys` after logging in as that user); an admin cannot
  mint one for another user. The paths an API key may not call match Umami's `src/lib/api-key.ts` at both tags.
- **Ingestion** (`POST /api/send`) honours `payload.timestamp`, takes the visitor address from the leftmost
  `X-Forwarded-For` (not a private address), and the country from `cf-ipcountry`. No cache token is needed between
  calls. Requests with a bot-like User-Agent are dropped, so the seed sends a desktop browser's.
- `POST /api/websites` and `POST /api/users` accept an `id` (the seed uses fixed ids for stable fixtures).

## Umami Cloud (not verified live)

Built from Umami's docs (`content/docs/cloud/api-key.mdx`) and its API client: base `https://api.umami.is/v1`, the
optional region as the first path segment after `v1` (`/v1/eu`, `/v1/us`), paths without the `/api` prefix, the key as
`Authorization: Bearer` and `x-umami-api-key`, 50 calls per 15 s (the harness keeps to 3 per second, 2 in flight). No
password login. Status: **supported, unverified**.
