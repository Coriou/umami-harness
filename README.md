# umami-harness

[![CI](https://github.com/Coriou/umami-harness/actions/workflows/ci.yml/badge.svg)](https://github.com/Coriou/umami-harness/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Coriou/umami-harness)](https://github.com/Coriou/umami-harness/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/Coriou/umami-harness/blob/main/LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js)](https://nodejs.org/)

A CLI and TypeScript library for reading aggregate [Umami](https://umami.is) analytics. Define the sites,
production hostnames and time zones once. Developers, scripts and coding agents can then ask the same questions
with the same privacy rules. Node.js 22+, ESM, zero runtime dependencies.

## Quick start

In a project with a `package.json`, set `UMAMI_API_KEY` in your environment or a Git-ignored `.env`.
Use a [view-only account](#least-privilege-credential) (a self-hosted admin can [create one](#least-privilege-credential)).
Replace the instance URL and production hostname below.

```sh
npm install -D https://github.com/Coriou/umami-harness/releases/download/v0.1.0/umami-harness-0.1.0.tgz
npx umami-harness init --yes --url https://umami.example.com --hostname www.example.com
npm run --silent umami -- traffic --days 7
```

`init` reads the tracker’s `data-website-id` or selects the only website visible to your key. It writes
`umami-harness.config.json`, adds the `umami` script and runs `doctor`. Review the selected site and timezone
before committing the config and package files. Keep credentials out of Git.

- **Missing or ambiguous site** — Add `--website-id UUID` from Umami’s website settings. On 3.4.x a view-only
  team member can read a website even when the listing is empty.
- **Umami Cloud** — Replace `--url …` with `--cloud` and add `--region eu` or `--region us` if needed. Cloud
  is not yet verified live (see [Compatibility](#compatibility)).
- **Interactive setup** — Omit `--yes` for prompts. Add `--skill agents` or `--skill claude` to install agent instructions.
- **Other package managers** — Install the same tarball as a dev dependency and run the local `umami-harness`
  binary. Use `--no-script` to leave the package scripts alone.

Example from the Docker lab on Umami 3.5.1, with the production hostname selected.
The first eight lines of `npm run --silent umami -- traffic --from 2026-11-14 --to 2026-12-11` were

```text
Traffic, 2026-11-14 → 2026-12-11 (UTC) (www.example.com)
             period      previous    change
visitors     149         67          +122.4%
visits       155         67          +131.3%
views        289         142         +103.5%
bounce rate  9.0%        16.4%       -7.4 pt
avg visit    2 min 03 s  2 min 14 s  -8.3%
views/visit  1.86        2.12        -12.3%
```

## Commands

Run `npm run --silent umami --` followed by a command below. Use `help COMMAND` for its options.

| Question | Command |
|---|---|
| Is the configuration working? | `doctor` or `doctor --offline` |
| Which Umami version is running? Is data fresh? | `status` |
| How did traffic change? | `traffic --by day` |
| Where do visits start or end? | `pages --entry` or `pages --exit` |
| What brought visitors here? | `sources --by channel`, `sources --by referrer`, `sources --by utm-campaign` |
| What is the audience using? | `sources --by device`, `browser`, `os`, `language` or `country` |
| Which saved segments can I use? | `segments`, then `traffic --segment NAME` |
| Which events fired? | `events`, `events --by day`, `events --by page` or `events --page /pricing` |
| Which properties accompanied an event? | `events --event signup_done`. Add `--values` for explicitly allowed properties. |
| How many sessions reached a goal? | `goal --path /pricing` or `goal --event signup_done` |
| How many sessions completed these steps in order? | `funnel --ordered --steps path:/,path:/pricing` |
| How do configured aggregate step counts compare? | `funnel --name NAME` |
| Which sequences of hits are common? | `journeys --steps 3` |
| How busy is the site now? | `realtime` |
| Is the tracker sending identifiers or enabling recording? | `privacy --fail-on attention` |

For period reports use `--days N` (rolling, default 28) or `--from YYYY-MM-DD --to YYYY-MM-DD` (inclusive
local dates). `privacy` defaults to the full available history across all hostnames. Use `--website KEY` to
choose a configured site for a read. Set `hostnames` to exclude previews and localhost, or use `--all-hosts`
on a report to include them.

`traffic`, `pages` and `sources` accept `--segment`, `--referrer`, `--utm-source`, `--utm-medium` and
`--utm-campaign`. Direct filters select
matching hits. Multiple comma-separated values within a filter are alternatives. On PostgreSQL, ordered
funnel filters apply to the first step. Check [version differences](docs/umami-api-verified.md) before
comparing funnels, visit durations or bounce rates across upgrades.

**Unreleased changes in this checkout** include direct `--utm-medium` and `--utm-campaign` filters,
JSON help and version discovery, and the [fixes in the changelog](CHANGELOG.md). To try them locally,
run `pnpm install --frozen-lockfile`, `pnpm build`, then `node dist/cli/main.js help traffic --json`.

## For agents and scripts

```sh
npm run --silent umami -- install-skill agents
npm run --silent umami -- traffic --days 7 --json
```

Use `install-skill claude` for Claude Code or `install-skill agents-md` for a managed instructions block.
The silent npm form keeps stdout parseable. Read `ok`, `data`, `privacy` and `warnings` from the
[versioned JSON envelope](docs/json-output.md). On failure, read `error.code` and `error.fix`. Exit 5 is
a privacy refusal. Stop there. Exit 10 can carry a successful report with findings.

## Privacy profiles

**Strict** is the default. It excludes per-visitor reports, raw events, replays, heatmaps and conversion
attribution. Event property values require an explicit list in [configuration](docs/configuration.md).
The client withholds personal-looking labels and rare journeys. The audit checks stored property names,
identified-user counts and recorder settings. A clean audit cannot establish anonymity. Small groups,
unusual labels and overlapping reports can still reveal information.

**Attribution** requires an [acknowledgement in the config](docs/privacy.md#enabling-it). It permits
`attribution --event signup_done` and acquisition filters on selected event reports. Affected reports
use whole past days, suppress small counts and set `privacy.affected`. Treat a withheld count as unknown.
See the [guard rules and limits](docs/privacy.md) before opting in.

## Least-privilege credential

A self-hosted API key inherits its user's permissions. Give the user the global **view-only** role and
**team-view-only** membership of a dedicated team owning just the intended websites. Protect the key even
when the client restricts what it reads.

A self-hosted admin can set this up with `provision agent`, from a project with no key yet:

```sh
npx umami-harness init --yes --url https://umami.example.com --hostname www.example.com --website-id UUID
export UMAMI_ADMIN_PASSWORD_FILE=/path/outside/the/project   # the admin password, mode 0600
npm run --silent umami -- provision agent           # dry run: review it
npm run --silent umami -- provision agent --apply   # creates the user and team, writes the key to .env
npm run --silent umami -- doctor                    # ready
```

Review transfers and who will lose access **for every configured website** before adding `--apply`: it can
change website ownership. `provision check` rechecks access later; it also needs `UMAMI_ADMIN_PASSWORD_FILE`.
A passed check (or `--apply`) is recorded, and `doctor` then reports least privilege as proven.

## Library

```ts
import { connect, HarnessError } from "umami-harness";

try {
  const site = connect();
  const report = await site.traffic({ period: { days: 7 } });
  console.log(report.metrics.views.current);
} catch (error) {
  if (!(error instanceof HarnessError)) throw error;
  console.error(error.code, error.message, error.fix);
}
```

`connect()` uses the project's configuration and credentials. It accepts `cwd`, `website`, `configPath`,
`dotenvPath` and snapshots from `loadConfig()`. The [configuration reference](docs/configuration.md) covers
multiple websites, event catalogues, funnels and credentials.

## Troubleshooting

| Symptom | Next step |
|---|---|
| No config or missing key | Run `doctor` in the project root. Environment variables take precedence over dotenv files. |
| `WEBSITE_NOT_READABLE` | Check the website ID, team ownership and the key user's membership. |
| `REDIRECT_REFUSED` or `UMAMI_NOT_JSON` | Set the instance URL to Umami’s final address, including any base path. |
| `UMAMI_PARTIAL_LISTING` | For segments, use the exact name. For event or source reports, shorten the period. |
| Incomplete privacy audit | Check the server clock and the reported limits. Audit shorter date ranges to locate high-cardinality data. |

## Compatibility

Self-hosted Umami 3.4.0+ with PostgreSQL. The integration suite exercises 3.4.0, 3.4.1 and 3.5.1.
Umami Cloud support is based on the API contract and simulated responses. Live Cloud and ClickHouse
results remain unverified. The harness has its own version and ships as a [GitHub release](https://github.com/Coriou/umami-harness/releases).

### Umami's MCP server

Umami ships its own MCP server (`packages/mcp`). Its tools include sessions, single sessions and raw events, which
this harness refuses. umami-harness is not an MCP server: agents run the CLI or use the library.

[Contributing and Docker labs](CONTRIBUTING.md) · [Report a security issue privately](SECURITY.md) · [MIT license](LICENSE)
