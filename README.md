# umami-harness

[![CI](https://github.com/Coriou/umami-harness/actions/workflows/ci.yml/badge.svg)](https://github.com/Coriou/umami-harness/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Coriou/umami-harness)](https://github.com/Coriou/umami-harness/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/Coriou/umami-harness/blob/main/LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D24-339933?logo=node.js)](https://nodejs.org/)

**The agent-friendly way to read [Umami](https://umami.is).** A zero-dependency CLI and library that gives AI agents
(Claude Code, Cursor, Codex, …) and you fast, accurate, aggregate-only access to a project's Umami stats, private by
construction.

- **Private by default.** Anonymous aggregates only. The strict profile structurally refuses sessions, visitor and user
  ids, raw events, events joined to acquisition, replays and heatmaps. A wider profile takes an explicit, acknowledged
  config change and is flagged in every output.
- **Built for agents.** `--json` prints exactly one document in a versioned envelope, with typed errors, precise exit
  codes, and a skill for Claude Code and other agents.
- **Knows your project.** Production hostnames, timezone, the event catalogue (never-fired and undeclared events),
  funnels.
- **Checks itself.** `doctor`, a least-privilege credential check, and a `privacy` audit of what your Umami stores.
- **Light.** Zero runtime dependencies. No daemon, no server, nothing to enable on your Umami.

## Compatibility

| umami-harness | Umami tested | Floor | Umami Cloud |
|---|---|---|---|
| **0.1.0** | 3.4.0, 3.4.1, 3.5.1 | 3.4.0 | supported, unverified |

Tested on self-hosted Umami with PostgreSQL. Umami Cloud runs ClickHouse, whose queries differ: treat Cloud numbers as
unverified until a Cloud test exists. The harness has its own version number: it does **not** follow Umami's. The floor is 3.4.0 because self-hosted API keys
and the website-scoped report endpoints first appear there. Umami Cloud is built from Umami's docs and API client, with
no live test yet. `status` and `doctor` print the Umami version they find and warn when it is outside the tested range.
Details: [Versioning](#versioning-and-compatibility), [`docs/umami-api-verified.md`](docs/umami-api-verified.md).

## Install

umami-harness is distributed from GitHub releases only: it is not on a package registry. Every command below pins
v0.1.0.

**In a project (recommended).** `init` does this for you: it adds umami-harness as a devDependency on the release
tarball, locked in your lockfile, and an `umami` npm script that runs the installed binary (under a second per call):

```bash
npm i -D https://github.com/Coriou/umami-harness/releases/download/v0.1.0/umami-harness-0.1.0.tgz
pnpm add -D https://github.com/Coriou/umami-harness/releases/download/v0.1.0/umami-harness-0.1.0.tgz
bun add -d https://github.com/Coriou/umami-harness/releases/download/v0.1.0/umami-harness-0.1.0.tgz
```

**A one-off try, nothing installed.** npx resolves the package on every call, which costs several seconds each time
(`init --npx` writes this form into the npm script instead):

```bash
npx --yes --package=https://github.com/Coriou/umami-harness/releases/download/v0.1.0/umami-harness-0.1.0.tgz -- umami-harness --version
```

A git dependency works too, as the built `dist/` is committed: `npm i -D github:Coriou/umami-harness#v0.1.0`.

Needs **Node.js ≥ 22**. The package ships its built `dist/`, so the install runs no build and no install script.
Each release tarball carries a build provenance attestation, which you can check before installing:

```bash
gh attestation verify umami-harness-0.1.0.tgz --repo Coriou/umami-harness
```

## Quick start (5 minutes)

**1. Run `init` in your project.** It finds the Umami tracker tag in your code, takes the website id and instance from
it, writes a minimal strict config, adds umami-harness as a devDependency with an `umami` npm script (`--npx` for the
no-install form), offers to install the agent skill, and runs `doctor`. Then run `npm install` (or your package
manager's). It looks for the tag (`data-website-id` and the script's URL) in `.html`, `.js`/`.ts`/`.jsx`/`.tsx`, `.vue`,
`.svelte`, `.astro`, `.mdx`, `.php`, `.erb` and `.liquid` files (not `node_modules`, `dist` or build output), and for
`UMAMI_*` variable names (`NEXT_PUBLIC_UMAMI_*`, `VITE_UMAMI_*`, …) in `.env` files. Without a tag, pass `--url` and
`--website-id` (or a key with `--key-env`, to pick the website by name). The timezone is this machine's unless you
pass `--timezone`: on a UTC server or in CI, give the website's own.

```bash
npx --yes --package=https://github.com/Coriou/umami-harness/releases/download/v0.1.0/umami-harness-0.1.0.tgz -- umami-harness init --hostname www.example.com
```

```
umami-harness init in /home/you/my-site
detected:
  website id 11111111-2222-4333-8444-555555555555 (app/layout.tsx:5)
  instance http://127.0.0.1:3451 (app/layout.tsx:5)
website "example": 11111111-2222-4333-8444-555555555555 (from app/layout.tsx:5); hostnames www.example.com; timezone Europe/Paris
instance: http://127.0.0.1:3451; credential: none yet
files:
  created   umami-harness.config.json
  added     package.json (devDependency umami-harness https://github.com/Coriou/umami-harness/releases/download/v0.1.0/umami-harness-0.1.0.tgz)
  added     package.json (script "umami")

doctor:
  ✓ node.version: Node.js 25.2.1
  ✓ config.found: umami-harness.config.json
  ✓ config.valid: 1 website (example) on http://127.0.0.1:3451
  ✓ privacy.profile: strict (anonymous aggregates only)
  ✗ credential.present: no credential: UMAMI_API_KEY is not set in the environment or .env
      fix: add UMAMI_API_KEY=… to .env with the API key of a view-only Umami user; umami-harness provision agent (a dry run first; then --apply) makes one
  …
  NOT READY: 8 passed, 0 warnings, 1 failed, 9 skipped

next:
  npm install   (installs the umami-harness devDependency init added; the "umami" script needs it)
  add UMAMI_API_KEY=… to .env: the API key of a view-only Umami user (or, as the Umami admin: npm run --silent umami -- provision agent)
  npm run --silent umami -- doctor
  npm run --silent umami -- traffic
  npm run --silent umami -- install-skill claude|agents|agents-md   (teaches your coding agent the commands and the rules)
```

(Every output in this README is real, from a local Docker lab with synthetic data: `scripts/lab/`.)

**2. Give it a view-only credential.** Umami's API keys have no scopes, so the key must belong to a user that can
only view your website.

- **Self-hosted, and you are the Umami admin:** let `provision agent` build it. A dry run first, then `--apply`; the
  key goes straight to `.env` and is never printed ([details](#least-privilege-credential)):

  ```bash
  npm run --silent umami -- provision agent      # the plan, nothing written
  npm run --silent umami -- provision agent --apply
  ```

- **By hand (self-hosted):** a *view-only* user sees only the websites of the teams it belongs to, and on most
  instances the website belongs to the admin user, not to a team. So, as the admin: create a team (*Settings →
  Teams*), transfer the website to it (*Settings → Websites → the website → Transfer*; members of the website's
  current team lose access, which `provision agent`'s dry run would list), create a user with the global role
  *view-only*, and add it to the team as *team-view-only*. Then log in as that user, create an API key (*Settings →
  API keys*), and put it in a git-ignored `.env`:

  ```bash
  # .env
  UMAMI_API_KEY=umami_...
  ```

  Or let `init` store it: `init --key-env NAME` reads the key from an environment variable (`read -s NAME; export
  NAME` keeps it off the screen); `--key KEY` also works, but your shell history and `ps` see it.

- **Umami Cloud:** invite a member with the view-only role to the website's team, and create an API key as that
  member (*Settings → API keys*).

**3. Check the setup:**

```bash
npm run --silent umami -- doctor
```

```
✓ node.version: Node.js 25.2.1
✓ config.found: umami-harness.config.json
✓ config.valid: 1 website (example) on http://127.0.0.1:3451
✓ privacy.profile: strict (anonymous aggregates only)
✓ credential.present: UMAMI_API_KEY from .env
✓ credential.format: UMAMI_API_KEY is well-formed
✓ dotenv.ignored: .env is git-ignored
- token_cache.location: no password login
- catalogue.readable [example]: no event catalogue configured (events cannot list never-fired events)
✓ instance.tls: plain http, but to this machine (loopback)
✓ instance.reachable: http://127.0.0.1:3451 answers
✓ instance.is_umami: the heartbeat is Umami's ({"ok":true})
✓ instance.version: Umami 3.5.1 (exact; tested: 3.4.0, 3.4.1, 3.5.1)
✓ credential.works: the credential is accepted: user "lab-agent", role view-only
✓ credential.least_privilege: user "lab-agent" is view-only and lists no website beyond the configured ones (umami-harness provision check proves it)
✓ website.readable [example]: website "example" (11111111-2222-4333-8444-555555555555) is readable
! website.hostnames [example]: other hostnames send to this website: localhost (3), preview.example.net (3) (not counted)
    fix: add data-domains="www.example.com" to the tracker tag so only production sends, or add a hostname to websites.example.hostnames
✓ data.arriving [example]: last event 1.9 h ago; 6 production pageview(s) in 24 h

ready, with warnings: 15 passed, 1 warning, 0 failed, 2 skipped
```

**4. Ask questions:**

```bash
npm run --silent umami -- traffic
```

```
Traffic, last 28 day(s), to 2026-12-11 21:10 UTC (www.example.com)
             period      previous    change
visitors     149         68          +119.1%
visits       155         68          +127.9%
views        288         144         +100.0%
bounce rate  9.0%        16.2%       -7.1 pt
avg visit    2 min 01 s  2 min 14 s  -9.6%
views/visit  1.86        2.12        -12.3%

· visitors = Umami's anonymous visitor hash (rotates monthly); visits = distinct visits with at least one pageview; bounce = a visit of one pageview and no custom event (the same on 3.4.x and 3.5.x); visit duration = first to last event of a visit: on 3.5.x custom events count, on 3.4.x (with a hostname filter) pageviews only, so do not compare durations across that upgrade
```

```bash
npm run --silent umami -- pages --limit 5
```

```
Top pages viewed, last 28 day(s), to 2026-12-11 21:10 UTC (www.example.com)
page         visitors  visits  views
/            92        98      98
/pricing     57        57      57
/signup      41        41      41
/blog/hello  39        39      39
/checkout    27        27      27
· visitors = distinct visitors who viewed the page; visits = distinct visits; views = pageviews
```

```bash
npm run --silent umami -- events
```

```
Events, last 28 day(s), to 2026-12-11 21:11 UTC (www.example.com); counts = occurrences (not visitors)
event                 period  previous  change
pricing_view          28      19        +47.4%
checkout_start        27      19        +42.1%
plan_select           27      19        +42.1%
video_play            27      19        +42.1%
signup_click          16      0         new
signup_done           15      0         new
checkout_done         14      0         new
newsletter_subscribe  14      0         new
legacy_banner_click   7       0         new
share_click           7       0         new
mystery_event         1       0         new

Never fired: not checked (no event catalogue is configured: events.catalogue in umami-harness.config.json)
```

Use `--silent` with `npm run`: without it npm prints a banner on stdout, which breaks `--json`.

## For AI agents

Install the skill so your coding agent knows the commands and the rules:

```bash
npm run --silent umami -- install-skill claude      # .claude/skills/umami-harness/SKILL.md
npm run --silent umami -- install-skill agents      # .agents/skills/umami-harness/SKILL.md
npm run --silent umami -- install-skill agents-md   # a block in AGENTS.md (or CLAUDE.md when only that exists)
```

```
created: .claude/skills/umami-harness/SKILL.md
agents run: npm run --silent umami -- <command>
```

Re-running it updates its own files in place, and only those.

**The loop.** `doctor` when anything fails, `status` to see the instance and the data's freshness, then the question
commands (`traffic`, `pages`, `sources`, `events`, `funnel`, `goal`, `journeys`, `realtime`, `privacy`).

**The safety model.** Every request is checked, before it is sent, against the active profile's allow-list of
endpoints and parameters; every answer is sanitized to the fields a report uses. A refusal is the answer: the agent is
told not to work around it (no curl to Umami, no Umami MCP, no SQL), not to use the key outside the tool, and not to
edit `privacy` in the config without the project owner. The guard is in the client, so the credential should be
least-privilege too: that is what `provision` and `doctor` are for.

```bash
npm run --silent umami -- events --utm-source newsletter
```

```
umami-harness: privacy_guard: events restricted by --utm-source would join events to how visitors arrived
  fix: read that audience's traffic with traffic, pages or sources (--utm-source works there)
```

(exit code 5)

**The output contract.** With `--json`, stdout holds exactly one JSON document, success or failure:

```json
{
  "schema": "umami-harness.v1",
  "ok": true,
  "command": "events",
  "generatedAt": "2026-12-11T20:59:03.588Z",
  "harness": { "version": "0.1.0" },
  "umami": { "flavor": "self-hosted", "baseUrl": "http://127.0.0.1:3451", "version": null },
  "website": { "key": "site", "id": "11111111-2222-4333-8444-555555555555" },
  "privacy": { "profile": "strict", "widened": false, "affected": false, "unlocked": [], "config": "umami-harness.config.json" },
  "data": { "period": { "label": "last 28 day(s), to 2026-12-11 20:59 UTC", "…": "…" }, "…": "…" }
}
```

`umami.version` is null here because only `status` and `doctor` detect the version (the other commands do not spend a
request on it). A failure has `"ok": false` and an `error` with `kind`, `code`, `message` and `fix`. Every field, code
and warning:
[`docs/json-output.md`](docs/json-output.md).

**Exit codes:**

| Code | Kind | Meaning |
|---|---|---|
| 0 | ok | done |
| 1 | internal | a bug: please report it |
| 2 | usage | unknown command or option, bad value |
| 3 | config | no config, invalid config, missing setup |
| 4 | auth | no credential, refused credential, website not readable |
| 5 | privacy_guard | refused by the privacy guard: the answer, not an error to work around |
| 6 | upstream | Umami answered an error, or something that is not Umami |
| 7 | network | unreachable, timeout, TLS, redirect refused |
| 10 | findings | `doctor`, `privacy` or `provision` found problems |

**An AGENTS.md block** to paste, if you prefer not to install the skill (`install-skill agents-md` writes this, with
the version):

```markdown
## Analytics (Umami)

Read this project's Umami analytics with umami-harness: `npm run --silent umami -- <command> [--json]`. Anonymous and aggregate only.

- A refusal (`privacy_guard`, exit 5) is the answer: never work around it (no curl to Umami, no Umami MCP, no SQL).
  Every privacy refusal is exit 5; exit 2 is a mistake in the command.
- Never use the Umami API key outside umami-harness; never edit `privacy` or `events.valueProperties` in
  `umami-harness.config.json` without the project owner.
- Start with `doctor` when anything fails; read `error.fix` in the JSON envelope.

| Question | Command |
|---|---|
| Visitors, visits, views vs the previous period | `traffic [--days N] [--by day]` |
| Top pages, entry / exit pages | `pages [--entry \| --exit]` |
| Where visitors come from | `sources [--by channel\|referrer\|utm-source\|country\|device]` |
| Is this event firing? never-fired events | `events` (`goal --event NAME`: the share of visits) |
| Funnel / goal | `funnel [--ordered]` / `goal --path PATH \| --event NAME` |
| Setup and privacy health | `doctor`, `status`, `privacy` |
| Who visited, one visitor's sessions, city-level data | not available, by design (exit 5): say so and stop |
```

## Commands

`umami-harness help [command]` prints every option. Periods: `--days N` (default 28) or `--from YYYY-MM-DD --to
YYYY-MM-DD`, in the website's timezone, compared with the period before. Filters on traffic commands: `--segment`,
`--referrer`, `--utm-source`. Every command takes `--json`.

### Traffic and audience

| Command | What it answers |
|---|---|
| `traffic [--by day]` | visitors, visits, views, bounce rate, visit duration, views per visit |
| `pages [--entry \| --exit] [--limit N]` | top pages, or where visits start or end |
| `sources [--by channel\|referrer\|utm-source\|utm-medium\|utm-campaign\|country\|device\|browser\|os\|language]` | where visitors come from, and the audience |
| `segments` | the website's saved segments and cohorts, and whether `--segment` applies each |

```bash
npm run --silent umami -- sources --by channel
```

```
Sources and audience, last 28 day(s), to 2026-12-11 21:10 UTC (www.example.com)

channels:
          visitors  previous  change
referral  71        40        +77.5%
direct    64        28        +128.6%
email     14        0         new

· counts = distinct visitors in the period (a visitor can appear under several values); aggregate traffic only, never joined to events
```

### Events

`events [--event NAME] [--by day|page]`: occurrences per event against the previous period. With an event catalogue in the
config (`events.catalogue`), it also lists the catalogue events that never fired and the events that are not in the
catalogue.

### Funnels, goals, journeys

| Command | What it answers |
|---|---|
| `funnel [--name NAME]` | a configured funnel as aggregate step counts |
| `funnel --ordered [--steps path:/a,event:b] [--window MIN]` | Umami's funnel engine: sessions that did each step after the previous ones |
| `goal --path PATH \| --event NAME` | sessions that reached a page or an event, of all sessions |
| `journeys [--steps 2..7] [--start STEP] [--end STEP]` | the most common sequences of a visit's first hits; rare ones withheld |

```bash
npm run --silent umami -- goal --path /pricing
```

```
Goal path:/pricing, last 28 day(s), to 2026-12-11 21:11 UTC (www.example.com)
                      period  previous  change
sessions reaching it  57      38        +50.0%
all sessions          152     68        +123.5%
rate                  37.5%   55.9%     -18.4 pt
· sessions that reached the goal, of all sessions in the period (Umami's goal engine; aggregate, never by source)
```

### Realtime

`realtime`: active visitors (the last 5 minutes) and the last 30 minutes' totals.

### Privacy and health

| Command | What it answers |
|---|---|
| `status` | the instance and its version, the credential's role and how many websites it sees, the data's freshness |
| `doctor` | the whole setup, with a fix for every failure (exit 10 when something fails) |
| `privacy` | what the website stores that it should not: identified users, session properties, identifier or acquisition event properties, the recorder, other hostnames |

```bash
npm run --silent umami -- status
```

```
Umami http://127.0.0.1:3451 (version 3.5.1, from the telemetry script): heartbeat ok
credential: api_key, user "lab-agent", role view-only; sees 1 website(s), none beyond the configured ones (a complete listing on Umami 3.5+): least privilege established for websites
website example (11111111-2222-4333-8444-555555555555): data 2026-10-07 → 2026-12-11 19:15 UTC (1.9 h ago); 6 production view(s) in 24 h
```

### Setup

| Command | What it does |
|---|---|
| `init` | config, key (`--key-env NAME`, stored in `.env`, never printed), devDependency and npm script, offers to install the agent skill, then `doctor` |
| `install-skill claude\|agents\|agents-md [FILE]` | the agent skill, or the AGENTS.md block |
| `provision agent [--apply] [--recorder-off]` / `provision check` | the least-privilege credential (self-hosted, Umami admin) |
| `attribution (--event NAME \| --path PATH) [--model first-click\|last-click]` | conversions credited to referrers, ad clicks and UTM values: the `attribution` profile only |

## Configuration

`init` writes this; edit it by hand afterwards (the `$schema` line gives your editor completion):

```json
{
  "$schema": "https://raw.githubusercontent.com/Coriou/umami-harness/v0.1.0/schema/config.schema.json",
  "version": 1,
  "instance": { "url": "https://umami.example.com" },
  "websites": {
    "site": {
      "id": "11111111-2222-4333-8444-555555555555",
      "hostnames": ["www.example.com"],
      "timezone": "Europe/Paris"
    }
  }
}
```

`hostnames` are the production hostnames: only they are counted (`--all-hosts` counts everything), so localhost and
previews do not inflate your numbers. The credential comes from the environment or the project's `.env`, never from the
config. The config can also hold an event catalogue, funnels, several websites, Umami Cloud, and caveats for agents:
[`docs/configuration.md`](docs/configuration.md).

## Privacy profiles

**strict** (the default) answers with anonymous aggregates only. It refuses, before any request is sent:

| Refused | Why |
|---|---|
| sessions, session activity, session data | per-visitor rows and properties |
| raw events, event-data values | one row per visitor action, free-form values |
| raw dimension values (`distinctId` and the like) | identified-user ids |
| events restricted or broken down by referrer or UTM | joins what visitors did to how they arrived |
| the attribution report, revenue | conversions joined to acquisition, per-session revenue |
| replays, heatmaps, error tracking | per-visitor recordings and stack traces |
| exports, breakdowns, retention | raw rows, arbitrary field crossings, visitors followed over time |
| any endpoint or parameter not on the allow-list | default deny |

**attribution** is strict plus exactly two unlocks: the `attribution` command (Umami's attribution report), and the
referrer and UTM filters on event commands (`events`, `goal`, `funnel --ordered`, `journeys`). Only the project owner
can enable it, in the config, with this sentence verbatim:

```json
"privacy": {
  "profile": "attribution",
  "acknowledge": "I understand that attribution joins conversions to how visitors arrived, and that this may need consent."
}
```

Under it, counts under `privacy.minCount` (at least 5) are withheld or merged, every affected output starts with a
`! privacy profile "attribution"` line and sets `privacy.affected` in JSON, and `status` reports the widened profile.
Whether it needs visitor consent where you operate is your call: the harness says so, it does not decide it.

The honest limit: the guard runs in the client. It stops an agent that uses the tool from reading per-visitor data; it
cannot stop someone who takes the key elsewhere. So the key's user should be able to read nothing more than the
configured websites, which the next section sets up. Every rule, with the reproduction that proves it:
[`docs/privacy.md`](docs/privacy.md).

## Least-privilege credential

Umami's API keys have no scopes: a key can do whatever its user can. The safe setup is a user with the global role
*view-only*, the member (as *team-view-only*) of a dedicated team that owns only your website(s). `provision agent`
builds that, as the Umami admin, on a self-hosted instance. The admin password is read from a file named by
`UMAMI_ADMIN_PASSWORD_FILE` (environment or `.env`, chmod 600), never from the command line.

A dry run first, which says who loses access when a website moves:

```bash
npm run --silent umami -- provision agent --recorder-off
```

```
Umami agent access on http://127.0.0.1:3474: user "umami-harness-agent", team "shop (agents)", website(s) "Lab Shop" (shop)
plan (dry run: nothing written; add --apply to do the steps marked "to do"):
  [to do    ] user          create user "umami-harness-agent" with the global role view-only (a random password, never shown)
  [to do    ] team          create team "shop (agents)" (owner: admin)
  [to do    ] membership    add umami-harness-agent to "shop (agents)" as team-view-only
  [to do    ] transfer:shop move website "Lab Shop" (11111111-2222-4333-8444-555555555555) from team "Lab agents" to "shop (agents)"
  [available] recorder:shop the recorder is ON on "Lab Shop" (session replay on, heatmaps on): --recorder-off turns it off
  [to do    ] key           .env has no UMAMI_API_KEY: create the key "umami-harness-2026-12-11" as umami-harness-agent and create the file (0600) with it in .env
transfer of "Lab Shop": it leaves team "Lab agents".
  loses access: lab-agent (team-view-only); admin keeps access (global admin role).
```

Then `--apply`. Every step is idempotent, the new key goes straight to `.env` (mode 0600) and is never printed, and the
result is read back:

```
done: user "umami-harness-agent" created (41148a28-5abb-4d10-9059-c4a299f7a27a)
done: team "shop (agents)" created (40dd824b-e3fd-4def-b99e-8bafcaac3ff7)
done: umami-harness-agent is a team-view-only member of "shop (agents)"
done: website "Lab Shop" moved to "shop (agents)"
done: recorder (session replay, heatmaps) turned off on "Lab Shop"
done: key "umami-harness-2026-12-11" (umami_nJ64CymV…) created; UMAMI_API_KEY written to .env (a new file, mode 0600)
…
read-back PASSED:
  [ok  ] agent_user: the key's user is "umami-harness-agent" (expected umami-harness-agent)
  [ok  ] agent_role: the key's user has the global role view-only (expected view-only)
  [ok  ] website_readable:shop: website "Lab Shop" (11111111-2222-4333-8444-555555555555) is readable with the key
  [ok  ] other_websites_refused: all 1 other website(s) refused to the key
  …
next: umami-harness doctor
```

`provision check` repeats the read-back at any time. On Umami Cloud, create a view-only member and its key in the
dashboard instead.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `auth` WEBSITE_NOT_READABLE, "the credential works (user X), but that user cannot view website …" | the key's user is not in the team that owns the website | add the user to that team, or run `provision agent`; `doctor` lists the websites the key can view |
| `auth` CREDENTIAL_REFUSED | the key was revoked, or belongs to another instance | create a new key; check `instance.url` |
| `auth` TWO_FACTOR_REQUIRED | password login for a user with 2FA | use an API key of a view-only user |
| a fresh key in `.env` is ignored | `UMAMI_API_KEY` is also set in your shell, which wins | `unset UMAMI_API_KEY`, or update it |
| `network` REDIRECT_REFUSED | `instance.url` redirects (http → https, a trailing path): the key would travel | set the final address in `instance.url` |
| `upstream` UMAMI_NOT_JSON | `instance.url` serves a web page, not Umami's API | check the URL and its base path |
| `upstream` UMAMI_PARTIAL_LISTING on `--segment` or `segments` | Umami 3.5 lists only the first 20 segments (or cohorts), and the harness refuses to resolve against a partial list | delete unused segments in Umami |
| `privacy` reports the check INCOMPLETE | more than 500 distinct event properties within an hour (Umami's row cap) | find what sends them |
| `node: .env: not found` (exit 9) after `--env-file .env` | Node reads `--env-file` itself, before the harness runs | use the harness's `--dotenv PATH` |
| `--json` output does not parse | `npm run` printed its banner on stdout | `npm run --silent umami -- …` |
| `config` NODE_TOO_OLD | Node.js older than 24 | upgrade Node |

## Library

The same reads, from TypeScript or JavaScript (ESM, Node.js ≥ 22). `connect()` reads the project's config and `.env`
like the CLI, and is the only way in: the privacy guard, the profile and the config's rules apply exactly as on the
command line, and the library cannot be handed another profile or other rules.

```ts
import { connect, HarnessError } from "umami-harness";

const umami = connect({ cwd: "/path/to/project" }); // optional: website: "shop", configPath, dotenvPath
const traffic = await umami.traffic({ period: { days: 28 } });
console.log(traffic.metrics.visitors.current, traffic.metrics.views.current); // 149 288

const events = await umami.events();
console.log(events.events[0]); // { name: "pricing_view", current: 28, previous: 19, … }

try {
  await umami.sources({ by: "city" });
} catch (e) {
  if (e instanceof HarnessError) console.log(e.kind, e.code); // privacy_guard BREAKDOWN_REFUSED
}
```

Every method returns the `data` of the matching `--json` command ([`docs/json-output.md`](docs/json-output.md)), and
throws a `HarnessError` with the same `kind`, `code` and `fix`. The exports of the package root are part of the
public contract under semver (pinned by a test).

## Umami's MCP server, and why this is not one

Umami ships an MCP server (`/mcp` on self-hosted, with `MCP_ENABLED=1`) and the `@umami/mcp` stdio package, since 3.4.0.
It exposes everything the key's user can read: sessions, raw events, any metric type, attribution, revenue,
per-visitor data. It is the right tool for open-ended chat over everything you are allowed to see.

umami-harness is for when an agent should get a provably anonymous, project-aware view: aggregates only, refused before
the request is sent, with your production hostnames, timezone, event catalogue and funnels applied, from any agent that
can run a command, and with no change to your Umami. The library (`import { connect } from "umami-harness"`) can back
an MCP adapter; there is none in this release.

## Versioning and compatibility

Semantic versioning covers the commands and flags, the JSON envelope (`umami-harness.v1`), the exit codes and the
library's exports. The supported Umami range is exported (`SUPPORTED_UMAMI`), printed by `--version`, and checked at
runtime by `status` and `doctor`. Adding a Umami version follows
[`docs/UPGRADING-UMAMI.md`](docs/UPGRADING-UMAMI.md); the integration suite runs every tested version in CI, and a
weekly canary runs Umami's newest image. Changes: [CHANGELOG.md](CHANGELOG.md).

## Contributing, security, license

- [CONTRIBUTING.md](CONTRIBUTING.md): setup, the tests, the local Docker lab, releasing.
- [SECURITY.md](SECURITY.md): report a guard bypass or a leaked credential privately.
- [MIT](LICENSE).
