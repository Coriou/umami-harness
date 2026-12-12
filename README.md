# umami-harness

[![CI](https://github.com/Coriou/umami-harness/actions/workflows/ci.yml/badge.svg)](https://github.com/Coriou/umami-harness/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Coriou/umami-harness)](https://github.com/Coriou/umami-harness/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/Coriou/umami-harness/blob/main/LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js)](https://nodejs.org/)

A CLI and TypeScript library that reads aggregate [Umami](https://umami.is) analytics for developers, scripts and
coding agents. It refuses per-visitor reads (sessions, raw events, replays, identified users) before any request is
sent, and withholds personal-looking labels. Node.js 22+, ESM, zero runtime dependencies.

- **One config per project**: the websites, their production hostnames and timezone, an event catalogue, funnels.
- **Answers, not endpoints**: traffic against the previous period or a year earlier, pages, sources, events that
  never fired or were never declared, goals, ordered funnels, journeys, a privacy audit of what Umami stores.
- **Built for agents**: one JSON envelope, typed error codes with a fix, exit 5 for every privacy refusal, an agent
  skill that `init` installs.
- **Least privilege**: `provision agent` creates a view-only user that sees only the configured websites.

## Quick start

In a project with a `package.json`, with an API key of a [view-only user](#least-privilege-credential) in
`UMAMI_API_KEY` (exported, or in a Git-ignored `.env`). Replace the instance URL and the production hostname.

```sh
npm install -D https://github.com/Coriou/umami-harness/releases/download/v0.2.1/umami-harness-0.2.1.tgz
npx umami-harness init --yes --url https://umami.example.com --hostname www.example.com
npm run --silent umami -- traffic --week last
```

`init` reads the tracker's `data-website-id`, or picks the only website the key can see, then writes
`umami-harness.config.json`, adds the `umami` npm script and runs `doctor`. Commit the config; keep the key out of Git.

- **A self-hosted admin without a key**: follow [Least-privilege credential](#least-privilege-credential).
- **Several websites, or none visible** (always the case for a least-privilege key on Umami 3.4.x): add
  `--website-id UUID` (Umami: website settings → Website ID).
- **Umami Cloud**: `--cloud` (and `--region eu|us`) instead of `--url`.
- **A build that installs devDependencies** (a Dockerfile or CI running `npm ci`): run the same `init` with
  `npx --yes --package=<the tarball URL> -- umami-harness init --npx …` instead of `npm install -D`. The script then
  runs the pinned release through npx (a few seconds per call), and the build never downloads the harness.
- **Prompts instead of flags**: omit `--yes`. `--skill claude` or `--skill agents` installs the agent skill.
- **Other package managers**: install the same tarball, run the `umami-harness` binary; `--no-script` leaves
  `package.json` scripts alone.

Upgrading from 0.1.0: install the v0.2.1 tarball and read the 0.2.0
[breaking changes](CHANGELOG.md#upgrading-from-010).

## Commands

`npm run --silent umami -- COMMAND`, or `umami-harness help COMMAND` for its options.

| Question | Command |
|---|---|
| Is the setup working? | `doctor` (`--offline`: no network) |
| Umami version, credential, data freshness | `status` |
| How did traffic change? | `traffic`, `traffic --by day\|week\|month` |
| How did one page do? | `traffic --page /pricing` |
| Where do visits start or end? | `pages --entry`, `pages --exit` |
| Where do visitors come from? | `sources --by channel\|referrer\|utm-source\|utm-medium\|utm-campaign` |
| Where do a page's visitors come from? | `sources --page /pricing --by referrer` |
| Which audience? | `sources --by country\|device\|browser\|os\|language` |
| Which events fired, never fired, or are undeclared? | `events`, `events --by day\|week\|month\|page`, `events --page /pricing` |
| Which properties came with an event? | `events --event signup_done` (`--values`: allow-listed properties only) |
| What share of sessions reached a page or an event? | `goal --path /pricing`, `goal --event signup_done` |
| How many sessions did these steps in order? | `funnel --ordered --steps path:/,path:/pricing,event:signup_done` |
| A configured funnel | `funnel --name NAME` |
| Common paths through the site | `journeys --steps 3` |
| Saved segments | `segments`, then `traffic --segment NAME` |
| Right now | `realtime` |
| Is the tracker sending identifiers or recording sessions? | `privacy --fail-on attention` |

**Paths in steps** (goal, funnel, journeys, attribution): a `*` only as the whole first or last segment (`*/pricing`, `/blog/*`, `*/pricing/*`); a path with a `*` takes no `_` or `%XX`, a path without one takes both.

**Periods.** `--days N` (rolling, default 28), `--from YYYY-MM-DD --to YYYY-MM-DD`, `--week last|this|2026-W49` (ISO,
Monday to Sunday) or `--month last|this|2026-11`, in the website's timezone. Reports compare with the span just before;
`--compare year` compares with the same days a year earlier (52 weeks for a week). A period that includes today
runs to now and is compared with the same elapsed time.

**Filters.** `traffic`, `pages` and `sources` take `--segment`, `--referrer`, `--utm-source`, `--utm-medium` and
`--utm-campaign` (comma-separated values are alternatives). Umami matches them per hit, and `--page` too: the
answer's notes say what that means for each number. `--all-hosts` counts every hostname, not only the production
ones. `--website KEY` picks a configured website.

Example, on a [Docker lab](CONTRIBUTING.md#a-local-umami-lab) running Umami 3.5.1 (synthetic data):

```text
$ npm run --silent umami -- traffic --month 2026-11 --by week
Traffic, month 2026-11, 2026-11-01 → 2026-11-30 (Europe/Paris) (www.example.com)
             period      previous    change
visitors     117         45          +160.0%
visits       120         45          +166.7%
views        232         95          +144.2%
bounce rate  12.5%       11.1%       +1.4 pt
avg visit    2 min 07 s  2 min 01 s  +4.3%
views/visit  1.93        2.11        -8.5%

By ISO week (from Monday) (Europe/Paris):
week                  days  visitors  visits  views
2026-10-26 (partial)  1     3         3       6
2026-11-02            7     17        17      35
2026-11-09            7     22        22      44
2026-11-16            7     33        33      63
2026-11-23            7     41        41      75
2026-11-30 (partial)  1     4         4       9
· (partial): the period covers only part of that week (days: its days in the period)

· Visitors count distinct Umami sessions. Visits require a pageview. A bounce is a one-pageview visit without a qualifying custom event. Average visit duration counts custom events from Umami 3.5.0 (3.4.x: pageviews only), so the same visits last longer on 3.5.x; with filters, 3.4.x and 3.5.x can also count different bounces.
```

## For agents and scripts

```sh
npm run --silent umami -- install-skill claude      # .claude/skills/; or: agents (.agents/skills/), agents-md (AGENTS.md)
npm run --silent umami -- traffic --week last --json
```

`--json` prints one [`umami-harness.v1` envelope](docs/json-output.md) on stdout, failures included: read `ok`,
`data`, `privacy` and `warnings`, or `error.code` and `error.fix`. Exit 5 is a privacy refusal: it is the answer, do
not work around it. Exit 10 is an answer with findings. `help COMMAND --json` lists the options the project accepts.

## Privacy profiles

**Strict** (the default) reads aggregates only. It refuses per-visitor reads, raw events, replays, heatmaps, city and
region, and events joined to how visitors arrived. Event property values need an explicit list in the
[config](docs/configuration.md). Personal-looking labels (e-mail addresses, phone numbers, long opaque ids) come back
as `(withheld)`, and journeys under 5 visits are withheld. A clean audit cannot establish anonymity.

**Attribution** is opt-in, with an [acknowledgement sentence in the config](docs/privacy.md#enabling-it). It adds the
`attribution` command and referrer and UTM filters on event reports. Those answers cover whole past days, withhold
counts under 5 and are flagged in `privacy.affected`.

[docs/privacy.md](docs/privacy.md) lists every guard rule and what the guard cannot promise.

## Least-privilege credential

An Umami API key has its user's rights. Use a user with the global **view-only** role, member (**team-view-only**) of
a team that owns only this project's websites. A self-hosted admin can create that user, the team and the key:

```sh
npx umami-harness init --yes --url https://umami.example.com --hostname www.example.com --website-id UUID
export UMAMI_ADMIN_PASSWORD_FILE=/path/outside/the/project    # holds the admin password, mode 0600
echo .env >> .gitignore                             # --apply writes the key only to a git-ignored file
npm run --silent umami -- provision agent           # dry run: review the plan
npm run --silent umami -- provision agent --apply   # writes UMAMI_API_KEY to .env
npm run --silent umami -- doctor
```

The dry run lists, for each configured website, the transfer to the new team and who loses access: `--apply` can
change website ownership. `provision check` re-verifies access later (it also needs `UMAMI_ADMIN_PASSWORD_FILE`);
`doctor` then reports least privilege as proven.

## Library

```ts
import { connect, HarnessError } from "umami-harness";

try {
  const site = connect(); // the project's config and credentials; options: cwd, website, configPath, dotenvPath
  const report = await site.traffic({ period: { week: "last" }, page: "/pricing" });
  console.log(report.metrics.views.current);
} catch (error) {
  if (!(error instanceof HarnessError)) throw error;
  console.error(error.code, error.message, error.fix);
}
```

Each method returns the `data` of the matching `--json` command:

| CLI | Library |
|---|---|
| `status`, `segments`, `realtime`, `privacy` | `status()`, `segments()`, `realtime()`, `privacy()` |
| `traffic [--by U] [--page P]` | `traffic({ by, page })` |
| `pages [--entry\|--exit]` | `pages({ kind: "entry" \| "exit" })` |
| `sources [--by B] [--page P]` | `sources({ by, page })` |
| `events [--page P]` / `--by day\|week\|month` / `--by page` | `events({ page })` / `eventSeries({ unit })` / `eventsByPage()` |
| `events --event E` / `--values` | `eventProperties({ event })` / `eventValues({ event })` |
| `funnel` / `funnel --ordered` | `funnel({ name })` / `orderedFunnel({ name, steps, windowMinutes })` |
| `goal --path P` | `goal({ goal: { type: "path", value } })` |
| `journeys`, `attribution` | `journeys({ steps })`, `attribution({ conversion })` |

Every read takes `period` (`{ days }`, `{ from, to }`, `{ week }` or `{ month }`, each with an optional
`compare: "year"`), `hosts: "all"` and, where the CLI has them, `filter` (`segment`, `referrer`, `utmSource`,
`utmMedium`, `utmCampaign`). `connect()` also takes `timeoutMs`, `maxTries` and `signal`.

## Troubleshooting

| Symptom | Next step |
|---|---|
| Anything | `doctor` in the project root. The environment wins over the dotenv file. |
| `WEBSITE_NOT_READABLE` | The key's user cannot view the website: check its team membership and the website id. |
| `REDIRECT_REFUSED`, `UMAMI_NOT_JSON` | Set `instance.url` to Umami's final address, base path included. |
| `UMAMI_PARTIAL_LISTING` | Segments: give the exact name. Events or sources: shorten the period. |
| `TIMEOUT` (exit 7) | The instance is slow or unreachable: `--timeout 60`, or check the URL. |
| Incomplete `privacy` audit | Audit a shorter range to find the high-cardinality data. |

## Compatibility

Self-hosted Umami 3.4.0 or newer on PostgreSQL; the integration suite runs 3.4.0, 3.4.1 and 3.5.1. Umami Cloud and
ClickHouse are supported but unverified. Some numbers differ between Umami versions on the same data
([details](docs/umami-api-verified.md)): check them before comparing across an upgrade.

**Not an MCP server.** Umami 3.5 ships one (`packages/mcp`); its tools include sessions and raw events, which this
harness refuses. Agents run the CLI or use the library.

[Contributing and Docker labs](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
