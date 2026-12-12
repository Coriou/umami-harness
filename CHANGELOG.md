# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/):
commands, flags, the JSON envelope `umami-harness.v1`, exit codes and the library's exports are the public contract.

## [0.2.2] - 2026-12-12

Verified against Umami 3.5.1 (tested 3.4.0, 3.4.1, 3.5.1). Needs Node.js 22 or newer.

### Added

- **`--week this` and `--month this`.** The current ISO week or calendar month (in the website's timezone), so
  "this week against last week" needs no ISO week number worked out first. Like `2026-W50`, it runs to now and is
  compared with the same elapsed time.

### Changed

- **`goal` says what "all sessions" counts.** Umami's goal engine divides by the sessions with any event in the
  period, custom events included, so its "all sessions" can be higher than the visitors `traffic` reports for the
  same period (sessions with a pageview). The `meaning` line now says so.

### Fixed

- **`events --values` prints `(empty)` for an empty-string value** instead of a row with a blank label. The JSON
  keeps `"value": ""`.
- **`funnel` (aggregate) is titled `Funnel <label> (aggregate), …`**, like `Ordered funnel <label>, …`. It was
  `<label> path, …`, which read oddly for any label that is not one word.
- **`doctor`'s passing least-privilege check no longer cites `provision check`**, which read as a step still to do
  (and needs the admin password the setup has just told you to remove). It says why the key's own listing is proof.
- **A JSON event catalogue can be an object of strings**, nested up to 3 levels (events grouped by feature), as
  docs/configuration.md already said. Only `["a"]` and `{ "events": ["a"] }` were read; anything else was
  `CATALOGUE_UNREADABLE`.
- **`init`'s first line is `umami-harness: setting up <root>`.** Run through npx in a project without the script
  yet, it printed `npm run --silent umami -- init in <root>`: the script it had just added, not the command you ran.

### Documentation

- **README: `init --npx` for projects whose build installs devDependencies** (Docker, CI running `npm ci`), so the
  build never downloads the harness.

## [0.2.1] - 2026-12-12

Verified against Umami 3.5.1 (tested 3.4.0, 3.4.1, 3.5.1). Needs Node.js 22 or newer.

### Fixed

- **Paths: `*` as the whole first or last segment.** 0.2.0 took `*` only as the whole last segment, so
  `*/pricing` (one goal or funnel step for every locale) was refused. Goal, ordered funnel (`--steps` and config
  funnels), journey and attribution steps now take `*` as the whole first and/or last segment: `*/watches/x`,
  `/blog/*`, `*/pricing/*`. Each literal segment must then match a whole segment of the path, so the count cannot be
  used to reconstruct a withheld value character by character, and every literal segment is still checked for
  personal values. A `*` inside a segment (`/acc*`) or in a middle segment (`/fr/*/pricing`: Umami 3.4 would match
  it literally and answer 0) is a usage error that names the allowed forms, on every Umami version. A path with a
  `*` takes no `_` and no `%XX` (Umami 3.4 turns a leading or trailing `*` into an unescaped SQL `LIKE`, where `_`
  matches any one character); a path without a `*` is matched exactly and takes both. A leading `*` counts exactly
  what 0.1.0 counted.
- **dotenv in a worktree.** A config's `dotenv` (or the file its symlink points to) inside any checkout of the
  project's Git repository, the main checkout or a worktree, counts as inside the project: a worktree's `.env`
  linked to the main checkout's works without `--dotenv`. A file outside every checkout is still
  `DOTENV_OUTSIDE_PROJECT`.
- **`doctor` never aborts on a dotenv problem.** A dotenv file it may not or cannot read (outside the project, a
  directory) fails the `dotenv.ignored` check with the fix, and the other checks run with the credentials from the
  environment (0.2.0 exited 3 with the config error).
- **An unreadable dotenv is a config error.** A `dotenv` (or `--dotenv`) that is a directory or cannot be read is
  `DOTENV_UNREADABLE` (exit 3, with a fix) in every command, instead of exit 1 "internal error".

## [0.2.0] - 2026-12-12

Verified against Umami 3.5.1 (tested 3.4.0, 3.4.1, 3.5.1). Needs Node.js 22 or newer.

### Upgrading from 0.1.0

Install the new tarball (the `v0.2.0` URL in the [README](README.md#quick-start)), then check these breaking changes:

- **Config.** Credential variable names must match `^[A-Z][A-Z0-9_]*$` and contain `UMAMI` (`CONFIG_INVALID`), a
  `dotenv` path must resolve inside the project (`DOTENV_OUTSIDE_PROJECT`; `--dotenv PATH` may still point anywhere),
  and `privacy.policyRef` is an `https://` URL or a relative path. Rename the variable or move the file.
- **Paths.** Goal, funnel, journey and attribution steps take `*` only as a whole last segment (`/blog/*`); `/acc*`
  is a usage error. A saved segment with a partial match (`contains`, `regex` and their negations) on `path` or
  `title` is refused (`SEGMENT_REFUSED`, exit 5). `events --page` takes one exact path (a `*` matched nothing).
- **Attribution profile.** Answers joined to acquisition refuse value lists, `any`-match segments and operators
  other than equals (`FILTER_LIST_REFUSED`, exit 5): filter on one value at a time. The attribution report may merge
  its smallest shown channel into the withheld row, and an event series' `total` is `null` when it would give back a
  withheld day, week or month (text: the sum shown, `7+`).
- **JSON.** `bounceRate`, `avgVisitSeconds` and `viewsPerVisit` are `null` (text `-`) for a period without visits.
  Change `delta` and `pct` are no longer rounded, and `bounceRate.pct` is always `null` (a relative change of a rate
  misleads: read `delta`, in points of the 0..1 rate). `traffic --by day` lists every day of the period (zeros
  included). The text of `events --by day` over more than 14 days is headed "Events per day (7-day columns)".
  `segments` lists saved segments by name, then id (Umami lists them in no defined order; 0.1.0 kept its order).
- **Library types.** Counts an answer may withhold (event reports under attribution) are `number | null`, and so are
  a rate's `current` and `previous`.
- **Library config.** `connect({ config })` takes the object `loadConfig()` returned, unmodified: a copy
  (`structuredClone`, a spread) is `CONFIG_INVALID`. Pass the snapshot itself, or use `configPath`.
- **Setup.** `init` and `provision --apply` refuse to write a key to a dotenv file whose Git status they cannot
  verify; `--config`, `--website` and `--dotenv` are refused where they would be ignored (`OPTION_NOT_APPLICABLE`).

### Added

- Page-scoped reads: `traffic --page PATH` and `sources --page PATH` (library: `page`). The filter is the one a saved
  path segment sends; a personal-looking page is refused (exit 5).
- Calendar periods on every period command: `--week last|YYYY-Www` (ISO, Monday to Sunday) and
  `--month last|YYYY-MM`; the current week or month runs to now. `--compare year` compares with the same days a year
  earlier (52 weeks for a week) on `traffic`, `sources`, `events`, `goal` and `funnel`; JSON `period.compare` is
  `"year"` then. Library: `period: { week | month | days | from/to, compare }`.
- `traffic --by week|month` (one `/stats` per bucket, so visitors are distinct over the bucket) and
  `events --by week|month`. Series carry `unit`; traffic's week and month points carry `days`, `visits` and
  `partial`, and an event series lists its partial weeks or months in `partialBuckets`.
- Direct `--utm-medium` and `--utm-campaign` filters.
- `--timeout SECONDS` (default 30, retries included; exit 7 `TIMEOUT`), and the `timeoutMs`, `maxTries` and `signal`
  library options (`ABORTED`).
- The detected Umami version in every read answer (`umami.version`); library: `Harness.umamiVersion()`.
- `help COMMAND --json` and `--version --json`; `help` lists only the options the config's profile accepts.
- `doctor` reports least privilege as proven after a passed `provision check` or `--apply`.

### Changed

- Daily series flag partial first and last days; rolling periods name their end and the website's timezone.
- Hints print in the install mode in use (npm script, npx or bare); messages link to this release's docs.
- An unknown Umami version (telemetry off) is information in `doctor`, not a warning.

### Fixed

- Privacy: e-mail detection covers Unicode and IDN addresses, `(at)`/`[dot]` spellings and regex-escaped forms; nested
  identifier names (`order:user_id`, `tracking.gclid`) are caught; personal values are checked at the request
  boundary; extra fields in aggregate answers are dropped; a library caller cannot slip a profile in through a
  hand-made config or extra fields in a resolved period.
- Correctness: malformed aggregate answers are refused; capped property and event lists are neither double counted
  nor read as zero; source comparisons fetch a missing previous row instead of reporting it as new; whole local
  days survive clock changes; the 24-hour views in `status` no longer depend on `staleHours`.
- Credentials: a symlinked or hard-linked token cache is replaced atomically; `init` checks the file it just wrote.
- The CLI exits as soon as its answer is written (an unreachable host: exit 7 at the timeout, not later).
- Re-recording a lab fixture reproduces it byte for byte, checked in CI.

### Not in this release

- A multi-website rollup (`--website all`) and an MCP adapter.

## [0.1.0] - 2026-12-12

Verified against Umami 3.5.1 (tested 3.4.0, 3.4.1, 3.5.1). Needs Node.js 22 or newer.

### Added

- A zero-dependency CLI and TypeScript library that reads a project's Umami statistics, anonymous and aggregate
  only: `status`, `segments`, `traffic`, `pages`, `sources`, `events` (list, `--by day`, `--by page`, `--event`,
  `--values`), `funnel` (aggregate and `--ordered`, including ad-hoc `--steps`), `goal`, `journeys`, `realtime`,
  `privacy`.
- The `strict` privacy profile (default): a request guard as data (23 rules, each with refused reproductions and a
  mutation test), a response sanitizer, value and journey withholding, segments applied only on allowed fields.
- One personal-value rule on every label the harness prints (paths, titles, referrers, UTM and event values,
  journey steps, attribution channels, segment values; event, property and host names by its name form): e-mail
  addresses and phone numbers, plain or percent-encoded, and long opaque ids (UUIDs, hashes, long numbers, random
  tokens such as cuids, ULIDs and nanoids) become `(withheld)`, their counts kept, and are refused as flag values.
  Ordinary slugs, dates, versions, IP addresses, preview hostnames, and product or campaign ids named as such pass.
  docs/privacy.md lists the rule, its measured rates and its known casualties.
- The opt-in `attribution` profile: Umami's attribution report (`attribution`), referrer and UTM filters on event
  answers, small-count suppression (`privacy.minCount`), enabled only in the config with an exact acknowledgement
  sentence and flagged in every output.
- A per-project config (`umami-harness.config.json`, JSON Schema in `schema/`): several websites, production
  hostnames, timezone, an event catalogue (a JSON file, or a TS/JS object read statically: a config never runs
  project code), declared known and legacy events, value
  properties, funnels, dated caveats, fix hints.
- Onboarding: `init` (detects the tracker tag, writes the config, stores a key in `.env` (`--key-env NAME` keeps it
  off the command line), adds umami-harness as a devDependency on the release tarball with an npm script, `--npx` for
  the no-install form, offers to install the agent skill), `doctor` (18 checks with fixes), `install-skill` (Claude Code, `.agents/skills`, an
  AGENTS.md block).
- `provision agent | check`: a least-privilege agent credential on a self-hosted instance (a view-only user in a
  team that owns only the configured websites, its API key written to `.env`, optionally the recorder off), with a
  dry run by default, an idempotent apply and a read-back.
- The JSON envelope `umami-harness.v1`, typed errors, exit codes 0 to 7 and 10. Every privacy refusal is
  `privacy_guard`, exit 5: guard rules, per-visitor commands (`sessions`, `visitors`, …), too-fine breakdowns
  (`sources --by city`) and flag values that read as one person's data.
- A library: `connect()` is the only way in (no way to hand the guard a profile, rules or name families), returns
  the `data` of the matching `--json` command, and the package root's exports are pinned by a test.
- Supply chain: release actions pinned to commit SHAs, the build, the provenance attestation and the publish in
  separate jobs (`gh attestation verify`).
- Umami Cloud reads (API key, region): supported, unverified (built from Umami's docs and API client, no live test).
- CI: lint, typecheck, unit and golden tests on recorded lab answers (3.4.1, 3.5.1), coverage, the generic-content
  guard, a pack-and-install job; an integration suite on fresh labs (3.4.0, 3.4.1, 3.5.1) and a weekly canary on the
  newest Umami.

### Not in this release

- An MCP adapter (the library makes one easy to write).
- `retention`, `performance`, `utm/metrics`, `breakdown` and revenue reads.
- Any write to Umami except `provision`.
- Per-visitor reads, under any profile.
- A catalogue loaded by importing a project module (it would run project code with the credential in the
  process): use a JSON file or a statically read TS/JS object.
- Umami older than 3.4.0.
- ClickHouse-specific behaviour (same API, untested).

[0.2.2]: https://github.com/Coriou/umami-harness/releases/tag/v0.2.2
[0.2.1]: https://github.com/Coriou/umami-harness/releases/tag/v0.2.1
[0.2.0]: https://github.com/Coriou/umami-harness/releases/tag/v0.2.0
[0.1.0]: https://github.com/Coriou/umami-harness/releases/tag/v0.1.0
