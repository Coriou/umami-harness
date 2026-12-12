# Privacy: what umami-harness reads, and what it refuses

The CLI and library expose aggregate reports. The request guard limits which endpoints and filters they
can use. The response sanitizer restricts which fields reach reports. Neither can guarantee anonymity
for a small group or prevent someone from using an API key in another client.

## Threat model

Umami credentials can allow access to session histories, identified visitors and recordings. This project
addresses three risks when agents and scripts use the harness.

1. **An agent asks for what it should not see.** It cannot: every request goes through one function
   (`src/client/http.ts`), which checks it against the active profile's allow-list **before** anything is sent.
   Anything not on the list is refused (default deny), with a reason.
2. **An answer carries more than was asked.** Every answer goes through a sanitizer before anything else sees it:
   realtime's per-visitor event list, `/api/me`'s echoed token, share ids, owner ids and rare journeys are dropped;
   personal-looking values (an e-mail, a phone number or a token in a path, a referrer, an event value or a segment
   filter) are withheld; identified-user ids are reduced to a count.
3. **Someone widens the view by accident.** The `attribution` profile needs an exact acknowledgement
   in a config file. Anyone able to change or select that file can change policy. Review config changes,
   `--config` paths and `UMAMI_HARNESS_CONFIG` before using a credential in an unfamiliar checkout.

The guard is in the **client**. It does not stop someone from using the same key with another tool. That is why the
credential should be [least-privilege](../README.md#least-privilege-credential).

## The strict profile (the default)

The strict profile allows the following aggregate reads.

| Offered | Refused, and why |
|---|---|
| Traffic totals and series by day, week or month (visitors, visits, views, bounce, duration), for the site or one page | Session rows, session activity, session properties: per-visitor data |
| Top pages, entry and exit pages | Raw event rows: one row per visitor action |
| Sources and audience (channel, referrer, UTM, country, device, browser, OS, language) | Event-data rows and values beyond one allow-listed property of one event |
| Event counts, per day, per page; event property NAMES; the aggregated VALUES of properties the project allow-lists | Identified-user ids (`distinctId`): only the privacy check COUNTS them |
| Umami's goal, funnel and journey engines (aggregate answers; journeys under 5 visits withheld) | Replays, heatmaps, exports, revenue, retention, breakdowns, error tracking |
| Saved segments applied as filters (when every filter is on an allowed field) | City and region (too fine), URL query strings (can carry anything) |
| Realtime: active visitors and the last 30 minutes' totals | Events joined to how visitors arrived (conversion attribution) |
| A privacy audit of what the Umami instance stores | Any write (the login POST aside) |

Events and acquisition are kept apart: `--referrer`, `--utm-source`, `--utm-medium`, `--utm-campaign` and
`--segment` work on `traffic`, `pages` and `sources`, and are refused on `events`, `funnel`, `goal`, `journeys` and
`realtime` (`EVENTS_WITH_ACQUISITION`) before any request. `--page` (one exact path, the filter a saved path segment
sends) works on `traffic`, `sources` and `events`.

## The attribution profile (opt-in)

Aggregate conversions joined to acquisition. Nothing per visitor. It is `strict` plus the deltas below, and nothing
else (a test compares the two profiles).

<!-- generated:attribution-deltas:begin -->
| Unlock | Precisely |
|---|---|
| `attribution-report` | `GET /api/websites/:id/attribution` with `startAt, endAt, model, type, step, hostname` only: one conversion (a site path or an event name, rule `attribution-shape`), `first-click` or `last-click`. Never `currency`, never another filter. |
| `acquisition-on-events` | `referrer, utmSource, utmMedium, utmCampaign` (with digit-suffixed repeats and `match`) on `/api/websites/:id/metrics`, `/api/websites/:id/metrics/expanded`, `/api/websites/:id/events/series`, `/api/websites/:id/goals/stats`, `/api/websites/:id/funnels/stats`, `/api/websites/:id/journeys`. Still refused on event-data, session-data, realtime and active. |
| Refused surfaces | The same as strict, except the attribution report itself; the saved-report form (`/reports/attribution`) stays refused. |
<!-- generated:attribution-deltas:end -->

What it changes in the commands:

- New command `attribution`: `(--event NAME | --path PATH) [--model first-click|last-click]`. Under strict it is
  refused (`PROFILE_REQUIRED`) and its fix quotes the sentence below.
- `--segment`, `--referrer`, `--utm-source`, `--utm-medium` and `--utm-campaign` are accepted on `events` (the list and `--by day`; not `--event`,
  `--values`, `--by page` or `--page`), `funnel` (both forms), `goal` and `journeys`. `realtime` still refuses them.
- **Small-count suppression.** In any answer that used the unlock, every count of event occurrences, sessions or
  visitors from 1 to `minCount - 1` (default 5; `privacy.minCount` may only raise it) becomes `null`, with
  `"withheld": "<N"`, and what derives from it (a change, a share of step 1, a rate, a drop-off) goes with it. Zero is
  kept. A series total that would give a withheld cell back (one withheld day, week or month, or withheld cells
  summing to under `minCount`) is withheld too. In the attribution report, every channel under `minCount` is merged into one row
  `(fewer than N each)`. When that sum is under `minCount`, the smallest row shown joins it
  (`(fewer than N each, with the next smallest)`) so the total cannot give it back, or, with no row to join, it is
  `null` and the totals are withheld. A personal-looking channel name is withheld, and a total under `minCount` too.
  Joined answers take one equals value per filter: a list or a negation (`FILTER_LIST_REFUSED`) is refused.
- **Whole past days.** Every answer that used the unlock covers whole local days up to yesterday: `--days 7` reads
  the 7 whole days to yesterday, `--to` today stops at yesterday, and a library period is snapped the same way. Two
  runs a few minutes apart therefore read the same period, so the conversions in between cannot be isolated by
  subtracting one answer from the other.

### Enabling it

Only in the config file, with the sentence, character for character:

```json
{
  "privacy": {
    "profile": "attribution",
    "acknowledge": "I understand that attribution joins conversions to how visitors arrived, and that this may need consent."
  }
}
```

Any other value is `config/CONFIG_PROFILE_NOT_ACKNOWLEDGED`, and the message quotes the sentence. A config chosen
with `--config` or `UMAMI_HARNESS_CONFIG` still needs both keys, and the output then names the file.

### How outputs flag it

- JSON: `"privacy": { "profile": "attribution", "widened": true, "affected": true|false, "unlocked": [...], "config": "<path>" }`.
  `affected` is true only when the answer used the unlock. The same object is in `data.privacy` of an affected answer.
- Text: one first line.
  - Affected: `! privacy profile "attribution" (umami-harness.config.json): this answer joins events to how visitors arrived`
  - Not affected: `· privacy profile "attribution" is active (umami-harness.config.json); this answer does not use it`
- `status` reports a `privacy_profile_widened` finding; `doctor` warns on `privacy.profile`.

## Guard rules

`src/privacy/rules.ts` holds the request guard as data: an ordered list of rules, each with a stable id. Every rule
has refused reproductions (`test/guard/reproductions.ts`), and a mutation test removes each rule in turn and proves
one of its reproductions then gets through. The table is generated from the rules (a test keeps it in sync).

Path steps (goal, funnel, journey, attribution) take a `*` only as the whole first or last segment; a path with a `*` also refuses `_` and `%XX` (LIKE wildcards on Umami 3.4), a path without one is matched exactly and takes both.

<!-- generated:rules:begin -->
| Rule | Profiles | Refuses |
|---|---|---|
| `plain-path` | strict, attribution | anything but a plain /api/ path (query strings, fragments, `//`, dot segments, encoded dots or slashes) |
| `refused-surface` | strict, attribution | per-visitor and identifying surfaces (sessions, raw events, event and session data rows, replays, heatmaps, revenue, exports…), with the reason |
| `endpoint-allowlist` | strict, attribution | any method and path not on the profile's allow-list (default deny; every write) |
| `website-binding` | strict, attribution | a website other than the selected one |
| `scalar-params` | strict, attribution | a query parameter whose value is not a string, number or boolean |
| `personal-filter` | strict, attribution | personal-looking page paths, acquisition and audience filters, goal and attribution conversions, funnel and journey steps |
| `acquisition-on-events` | strict, attribution | an acquisition key (referrer, channel, UTM…) on an event-scoped endpoint, or with type=event / an event filter (conversion attribution) |
| `event-values-one-event` | strict, attribution | event property values that are not for ONE named event |
| `event-values-name-families` | strict, attribution | the values of a property whose name reads as an identifier or as how the visitor arrived, whatever the config says |
| `event-values-project-allowlist` | strict, attribution | the values of a property that is not on the project's events.valueProperties |
| `event-data-no-event` | strict, attribution | event-data names asked for one event (with `event`, Umami answers property VALUES) |
| `param-allowlist` | strict, attribution | a query parameter the endpoint does not take (event, distinctId, city, region, segment, cohort… are never sent) |
| `suffix-repeat` | strict, attribution | a suffixed parameter (name1…name99) that is not a repeat of a filter the endpoint takes |
| `match-enum` | strict, attribution | match other than all or any |
| `segments-type` | strict, attribution | a segments listing without type=segment or type=cohort |
| `type-scope` | strict, attribution | `type` on an endpoint that does not take it |
| `goal-shape` | strict, attribution | a goal that is not one site path (`*` only as the whole first or last segment: `*/pricing`, `/blog/*`) or one event name |
| `funnel-shape` | strict, attribution | a funnel that is not 2 to 8 path or event steps within a 1 to 10080 minute window |
| `funnel-filter-properties` | strict, attribution | funnel property filters other than up to 3 short, non-personal values of allowed, non-identifying properties on event steps |
| `journey-shape` | strict, attribution | journeys of other than 2 to 7 steps, or a start/end that is not a site path or an event name |
| `metric-type` | strict, attribution | a metrics request without a type, or with a type that is not an offered breakdown (city, region, query, fullPath, screen, tag, title…) |
| `distinct-id-count-only` | strict, attribution | identified-user ids (type=distinctId) listed or broken down: only the privacy check counts them |
| `count-identified-scope` | strict, attribution | the identified-session count capability on any request but metrics type=distinctId |
| `attribution-shape` | attribution | an attribution report that is not one conversion (a site path or an event name) under the first-click or last-click model |
<!-- generated:rules:end -->

Beyond the request guard:

- **The sanitizer** (`sanitizeResponse`) keeps only the fields the reports use, per endpoint.
- **Value withholding** (below): a label that could identify a person becomes `(withheld)`, its counts kept.
- **Name families**: a property whose name reads as an identifier (`userId`, `email`, `phone`…) or as acquisition
  (`utm_*`, `referrer`, `gclid`…) never has its values read, whatever the config says. `privacy.extraIdentifierNames`
  and `extraAcquisitionNames` add names; nothing removes one.
- **Journeys** followed by fewer than 5 visits (`privacy.journeyMinVisits` may only raise it) are summed, never shown;
  a sum under the minimum is withheld too.
- **Segments** are applied by translating their filters into the allowed filter parameters; a segment with a
  `distinctId`, `city`, `region`, `query`, event or session-property filter is refused, and cohorts are never applied.

### Value withholding

One rule (`src/privacy/personal.ts`) decides, for every label an answer prints and every flag value a command
sends. A value is percent-decoded (twice at most) and stripped of regex escapes, then withheld when it holds an
e-mail address (Unicode and IDN included, or spelled `jane(at)example.com`), a phone number (`+` and 8 to 15 digits,
or 9 to 15 digits in groups), or a long opaque id (a UUID, a hash, a number of 10 or more digits, a random token of 16
or more characters). A flag value that matches is refused (`PERSONAL_VALUE`, exit 5, never echoed).

What passes: dates, times, versions, IP addresses, ISBNs with a valid check digit, slugs (`/blog/2026-12-11-hello`), SKUs and ids under 16
characters. A long number passes where a product or a campaign names it: after a path segment or query key `p`,
`dp`, `product`, `item`, `variant`, `sku`, `gtin`, `ean`, `upc`, `barcode`, `campaign`, `adgroup`, `adset`, `ad`,
`creative`, `listing`, `offer` or `collection` (singular or plural, with or without `_id`), in a UTM campaign, or in
an event property named after one of them. A national phone number (`0` and 9 digits) is withheld even there.

Event, property and host names (which the site chose) are withheld only for an e-mail address or a phone number, so
`checkout_step_2_payment_complete` and preview hostnames show. A catalogue may not list such a name. A value longer
than 2,048 characters is withheld unread. `test/privacy/every-label.test.ts` poisons every label field of every
allow-listed endpoint and runs every command.

The token rule is a heuristic, measured on 2,000 seeded random ids per family (`test/privacy/personal.test.ts` holds
the floors): at least 95% of cuids, cuid2s, ULIDs, nanoids, PHP session ids and base62/base64url tokens of 16 or more
characters are withheld, and at least 90% of 16-character lower-case base36 ids. Not detected: names
(`/team/jane-doe`), postal addresses, IBANs, card numbers written in groups.

Known legitimate values that are withheld (the cost of the rule, never a wrong count):

- content hashes and git SHAs in paths (`/static/js/main.3f9a2c1b4d5e6f708192.js`, `/commit/<sha>`), and
  Notion-style pages ending in a 32-hex id;
- long numbers with no product or campaign key: a bare GTIN, a Unix timestamp, an order number (on purpose);
- dashed or dotted numbers that read as phones: `/p/SKU-12345-678-90`, `/download/10.0.19045.3803`,
  `/history/1990-2000-2010`, and a business's own phone number in a page title;
- a long single-case run alternating letters and digits (`/sku/ss2026blk42mmnoir`) or a mixed-case run switching on
  most characters (`/products/MacBookPro16M3Max`).

## What strict guarantees, and what it does not

Analytics reads use the active request allow-list. The HTTP client refuses redirects. The strict profile
blocks event reports filtered by acquisition. The admin-only `provision` command has a separate allow-list.

Two aggregate APIs return extra data to the client. Umami sends recent events with realtime statistics
and distinct identifier labels with `/metrics?type=distinctId` during the privacy audit. The sanitizer
drops the event list and reduces the identifier rows to a count before reports see either. A custom
`fetch` implementation, network recorder or proxy can see those raw replies and the credential.
Use trusted transport and avoid logging bodies and headers.

The guard cannot guarantee the following.

- what the key itself can do elsewhere. Use a least-privilege key (`provision agent`, then `doctor`).
- that aggregates cannot be combined into something finer by someone with outside knowledge. Very small websites
  should keep journeys' threshold and, under attribution, `minCount` high.
- that small counts cannot be recovered by **differencing**. Any suppression of small counts over windows the
  caller chooses can be undone by subtracting two answers whose windows differ a little. Under attribution the
  finest difference is one day (whole past days, above), so two answers for overlapping day ranges can still
  isolate the conversions of one day; a site with few conversions a day should raise `minCount` or stay strict.
  Filters are differenced too: joined answers take one equals value per filter (no lists, no negations), and an
  attribution dimension merges its smallest shown row into a withheld one, but a filtered answer can still be
  subtracted from the unfiltered one, which isolates the visitors without that value. Within one answer, a
  complement is not withheld: the drop-off between two funnel steps, or the sessions that did not reach a goal, is
  the difference of two counts shown at or over the floor, and it can be small.
- that a **narrow segment** stays anonymous under strict. Aggregate traffic by acquisition is part of the strict
  contract, and `traffic`, `pages` and `sources` restricted by a segment, a filter or a page show small counts as
  they are.
  A segment narrow enough to select one visitor (a rare combination of country, device, browser and language, or a
  UTM value sent to one recipient) therefore reads that visitor's pages and days. A segment whose filter value
  looks personal (an e-mail, a phone number, a token) is refused; other narrow segments are not detected.
- that **realtime** is coarse on a quiet site. With one visitor online, realtime's countries, URLs and referrers
  describe that visitor. Small sites can turn it off: `"privacy": { "disabledCommands": ["realtime"] }`.
- that your Umami instance collects only what you meant. The `privacy` command audits that: identified sessions,
  session properties, identifier-like and acquisition-like event properties, the recorder, non-production hostnames.
- legal compliance. Whether your analytics need consent is a question for your own counsel; the tool reports only the checks described here.

## Cleaning up stored data

The harness has no delete operation, and stored values stay until the instance owner removes them. Stop the
tracker or integration sending the unwanted fields first, then run `privacy` for a recent, explicit date range
to verify the source change.

Umami's options, for the instance owner:

- **Reset the website** (website settings → Data → Reset). It deletes every event and session of that website.
- **Self-hosted, by SQL.** Umami has no per-property delete. Event properties live in `event_data`, session
  properties in `session_data`, both keyed by `website_id` and `data_key`; identified users are `distinct_id` in
  `session`, `session_data` and `session_link`. Clearing the values in place (for example `string_value` to NULL for one
  `data_key`) keeps the counts; deleting rows changes them. Back up first; backups keep the old values.

Rerun the whole-history audit after cleanup. If `complete` is false, use the finding to narrow the time
range or investigate a row limit. A clean recent interval says nothing about older records.
