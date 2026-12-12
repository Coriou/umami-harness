---
name: umami-harness
description: Read this project's Umami analytics from the command line through umami-harness, read-only and aggregate-only. Use whenever the task touches traffic, visitors, visits, pageviews, bounce rate, visit duration, analytics, Umami, referrers / sources / channels / UTM, top pages, entry or exit pages, countries, devices, browsers, custom events, "is this event firing", events that never fire or are not declared, funnels, goals, conversion paths, journeys, realtime visitors, a privacy check of the analytics, or the agent's Umami credential.
metadata:
  umami-harness-version: "{{VERSION}}"
---

# umami-harness

## Aggregate reads only

Use `umami-harness` for aggregate reads. The default strict profile refuses sessions, visitor or user ids, raw
events, events joined to how visitors arrived (UTM, referrer, channel), replays and heatmaps.

Refusals are answers: exit 5 (`"kind": "privacy_guard"`), for example `sessions`, `sources --by city` or a flag
value that reads as one person's data. Exit 2 is a mistake in the command. On exit 5:

- never work around it: no `curl` to Umami, no SQL, no Umami MCP server, no other client;
- never use the Umami API key outside umami-harness (the key itself can read more than the tool allows);
- never edit the `privacy` block or `events.valueProperties` in `umami-harness.config.json` without the
  project owner: widening what is read is their decision.

## How to run

```sh
{{RUN}} <command> [options]        # add --json for one JSON document on stdout
```

Start with `doctor` when anything fails, then `status`. Use `help COMMAND --json` for accepted options.
Select a website for a report with `--website KEY`. Doctor and provisioning cover all configured websites.

## Which command answers which question

| Question | Command |
|---|---|
| Is the setup working? (config, credential, instance, data arriving) | `doctor` |
| Instance up, credential least-privilege, data fresh | `status` |
| Visitors, visits, views, bounce, duration vs the previous period (or a year earlier) | `traffic [PERIOD] [--compare year] [--by day\|week\|month]` |
| One page's traffic; where its visitors come from | `traffic --page PATH`; `sources --page PATH --by referrer` |
| Top pages; entry / exit pages | `pages [PERIOD] [--entry \| --exit] [--limit N]` |
| Where visitors come from; audience | `sources [PERIOD] [--by channel\|referrer\|utm-source\|utm-medium\|utm-campaign\|country\|device\|browser\|os\|language]` |
| Is this event firing? Never-fired and undeclared events | `events [PERIOD]` |
| An event's property names / aggregated values (allow-listed properties only) | `events --event NAME` / `events --event NAME --values` |
| An event's trend; which events fire on which page | `events --by day\|week\|month [--page PATH]` / `events --by page` |
| A configured funnel (aggregate counts) / in order, within sessions | `funnel [--name NAME]` / `funnel --ordered [--window MIN]` |
| An ad-hoc ordered funnel | `funnel --ordered --steps path:/pricing,event:signup_click,event:signup_done` |
| Share of sessions reaching a page or an event | `goal --path PATH` or `goal --event NAME` |
| Common paths through the site (rare ones withheld) | `journeys [--steps N] [--start STEP] [--end STEP]` |
| How many visitors are active | `realtime` |
| Which privacy checks need attention? | `privacy [PERIOD]` |
| Who visited, which visitor did what, one person's sessions, city-level data | not available, by design: say so and stop |
| Segments saved in the Umami UI; a segment's or a referrer's traffic | `segments`; `traffic\|pages\|sources --segment NAME` (or `--referrer D`, `--utm-source V`, `--utm-medium V`, `--utm-campaign V`) |

`PERIOD` is `--days N` (the last N days to now), `--from YYYY-MM-DD --to YYYY-MM-DD` (inclusive),
`--week last|this|YYYY-Www` (ISO, Monday to Sunday) or `--month last|this|YYYY-MM`, in the website's timezone. Reports compare
with the span just before; `--compare year` compares with the same days a year earlier. Without a period: the
website's `defaultDays` (28 unless configured). `privacy` defaults to the whole data range. Do the date arithmetic
with these options, not by hand.

## Reading the numbers

- Traffic counts the configured production hostnames only; `--all-hosts` lifts that. With no hostnames
  configured, every hostname counts (localhost and previews too) and the answer warns.
- `events` counts occurrences; `sources` counts distinct visitors per value.
- `--page` and the referrer and UTM filters select hits, not visits: read the notes printed with the answer.
  `sources --page` credits each hit on the page to its own source, so arrivals from another page of the site count
  as direct.
- `--values` reads a property's values only when the project allow-listed it (`events.valueProperties`)
  and its name does not read as an identifier or an acquisition source. Values that look like an
  e-mail, a phone number or a long opaque id (UUID, hash, token) come back as `(withheld)`, in pages and
  sources too. These are heuristics. Never infer someone’s identity from a small count.
- `funnel` compares independent counts. `funnel --ordered` measures ordered sessions. On PostgreSQL
  the hostname and audience filters apply to the first step. Rare journeys are withheld.
- `events`, `funnel`, `goal`, `journeys`, `realtime` with a segment, referrer or UTM filter are
  refused under the strict profile: that would join events to how visitors arrived.
- `realtime`'s top pages and referrers count every event, not only pageviews.
- Check version changes before comparing filtered bounce rates, visit durations or ordered funnels.
- Dated notes printed under an answer (`· 2026-01-01: …`) are the project's own caveats for that period.

## Output and exit codes

`--json` prints one envelope: `{ "schema": "umami-harness.v1", "ok", "command", "privacy", "data", "warnings" }`,
or `"error": { "kind", "code", "message", "fix" }` on failure, always on stdout. Read `error.fix` first.

Exit codes: 0 ok · 2 usage · 3 config · 4 auth · 5 privacy_guard (the answer is "no") · 6 Umami error ·
7 network · 10 findings (`doctor` failures, `--fail-on`) · 1 a bug (report it).

## Privacy profile

`privacy.profile` in the config is `strict` unless the owner opted into `attribution` (aggregate
conversions joined to how visitors arrived, with an acknowledgement sentence). Every answer under a
wider profile is flagged: `"privacy": { "widened": true, "affected": … }` in JSON, a first line in text.
Mention it when you report numbers that used it.

## The credential

Use a key belonging to a view-only Umami user that sees only this project's websites (`provision agent`, run
by the owner with the admin password, sets that up; `provision check` proves it). Never ask for the
admin password to get numbers; if the key is missing, say so and stop.
