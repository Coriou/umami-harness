# Umami API: what was verified, and how

This file records what umami-harness relies on in Umami's API, and the evidence for each point: a local Docker lab
(`scripts/lab/compose.yml`, seeded by `scripts/lab/seed.mjs`), Umami's source at the release tag, or Umami's docs.
Labs hold synthetic data only. Re-check every point when a new Umami version is added to `SUPPORTED_UMAMI.tested`.

## Labs recorded

| Umami | Postgres | Recorded | Fixture |
|---|---|---|---|
| 3.4.1 | 15 (alpine) | 2026-12-11 | `test/fixtures/lab-3.4.1.json` |
| 3.5.1 | 15 (alpine) | 2026-12-11 | `test/fixtures/lab-3.5.1.json` |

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

- **Website listing** (`GET /api/websites?includeTeams=1`): on 3.4.1 a `team-view-only` member sees **no** website of
  its team (0 rows); on 3.5.1 it sees them. `status` therefore never claims an exact count ("at least N", or UNKNOWN).
- **Segments** (`GET /api/websites/:id/segments`): `type` is required (400 without it, both versions). The order of the
  listing differs between versions. 3.5.1 serves the first 20 and ignores paging; the harness fails closed on a short
  listing.
- **Visit duration**: the same seeded data gives `totaltime` 11400 on 3.4.1 and 18960 on 3.5.1 (3.5 counts custom
  events in a visit's span). Visits and bounces match. The traffic meaning line says so.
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

## Deviations from the design, found while building

- The seed changes the admin password on every version (not only 3.5.x): leaving `admin/umami` on a reachable lab is
  never right, and 3.5.x requires it.
- `/api/config` is never asked when the telemetry script carries the version (labs run with telemetry on); the record
  script asks it once so the fixture holds its answer for each version.
