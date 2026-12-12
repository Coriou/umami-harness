# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/):
commands, flags, the JSON envelope `umami-harness.v1`, exit codes and the library's exports are the public contract.

## Unreleased

- Filter by UTM medium and campaign. Discover commands, options and supported versions with JSON help and version output.
- Enforce file-backed policy and check filter values and period bounds before sending analytics requests.
  Report withheld counts as nullable in TypeScript.
- Reject malformed aggregate responses. Avoid double counting capped property lists and false zeroes in event and source comparisons.
- Check credential destinations before setup. Keep token files private and verify the config just written.
- Preserve whole local days across clock changes and separate 24-hour views from configurable freshness checks.
- **Breaking:** a config may only name credential variables matching `^[A-Z][A-Z0-9_]*$` that contain `UMAMI`,
  and its `dotenv` must resolve inside the project (`DOTENV_OUTSIDE_PROJECT`); `--dotenv` may point anywhere.
- **Breaking:** goal and step paths take `*` only as a whole last segment (`/blog/*`); partial-match operators on
  path and title are refused in segments.
- **Breaking:** answers joined to acquisition refuse value lists, `any`-match segments and non-`eq` operators
  (`FILTER_LIST_REFUSED`); attribution merges a lone small channel with the next smallest, so no count is recovered
  by subtraction.
- **Breaking:** bounce rate, average visit and views per visit are `null` for a period without visits; JSON deltas
  are no longer rounded.
- E-mail detection covers Unicode and IDN addresses, `(at)`/`[dot]` spellings and regex-escaped forms.
- `--timeout SECONDS` (default 30, retries included; exit 7 `TIMEOUT`), and the `timeoutMs`, `maxTries` and `signal`
  library options (`ABORTED`).
- Read answers carry the detected Umami version in `umami.version`.
- Daily series are zero-filled and flag partial first and last days; rolling periods name their end and timezone.
- `doctor` reports least privilege as proven after a passed `provision check` or `--apply`; an unknown version
  (telemetry off) is information, not a warning.
- Hints print in the install mode in use; messages link to this release's docs; `help` lists only the options the
  config's profile accepts.
- Re-recording a lab fixture reproduces it byte for byte, checked in CI.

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

[0.1.0]: https://github.com/Coriou/umami-harness/releases/tag/v0.1.0
