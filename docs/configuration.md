# Configuration

umami-harness reads one file, `umami-harness.config.json`, at the project root. `umami-harness init` writes a minimal
one; this page describes every key. The JSON Schema is
[`schema/config.schema.json`](../schema/config.schema.json) (the `$schema` line gives editors completion), and the
loader validates the whole file at once: every problem is reported with its path, an unknown key is an error with a
suggestion.

## Initial setup

`init` targets the nearest parent (including the current directory) containing `package.json` or `.git`.
For unattended setup with a credential, supply `--url` or `--cloud` explicitly. A tracker script may be proxied.
The initial check reads the file just created. Subsequent reads follow the discovery order below.
`--config`, `--website` and `--dotenv` are read options and do not select an init destination.
`doctor` and `provision` cover all websites in the selected config.

## Where it is found

1. `--config PATH`, else
2. the `UMAMI_HARNESS_CONFIG` environment variable, else
3. the nearest `umami-harness.config.json` walking up from the current directory, stopping at the first directory
   that holds `.git` (inclusive).

The project root is the config file's directory: `dotenv`, catalogue paths and the npm script are relative to it.
A config chosen with `--config` or `UMAMI_HARNESS_CONFIG` whose profile is not strict is named in every output.

## Minimal

```json
{
  "$schema": "https://raw.githubusercontent.com/Coriou/umami-harness/v0.2.2/schema/config.schema.json",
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

## Every key

### Top level

| Key | Default | Meaning |
|---|---|---|
| `$schema` | | The JSON Schema URL (for editors). |
| `version` | required | The config format version: `1`. |
| `instance` | required | `{ "url": "https://umami.example.com" }` for a self-hosted instance: its `http(s)` origin plus an optional base path (no query, no fragment, no credentials). Or `{ "cloud": true, "region": "eu" \| "us" }` for Umami Cloud (`region` optional). |
| `credentials` | `{}` | The **names** of the environment variables holding the credential, never values: `apiKeyEnv` (`UMAMI_API_KEY`), `usernameEnv` (`UMAMI_USERNAME`), `passwordEnv` (`UMAMI_PASSWORD`). A name is upper case and contains `UMAMI` (SECURITY.md, "The config is trusted input"). |
| `dotenv` | `".env"` | The dotenv file credentials may come from, relative to the project root and inside the project or another checkout of its Git repository (a worktree's `.env` linked to the main checkout's), or `false` for the environment only. |
| `defaultWebsite` | the only website | The website key used without `--website`. Required when `websites` has more than one entry. |
| `websites` | required | One or more websites, by a key you choose (lower case letters, digits and `-`, up to 40). |
| `privacy` | `{}` | The privacy profile and narrowing options (below). |
| `provision` | `{}` | Names used by `provision agent` (below). Self-hosted only. |

### `websites.<key>`

| Key | Default | Meaning |
|---|---|---|
| `id` | required | The website id (a UUID): Umami, *Settings → Websites → the website → Website ID*, or `data-website-id` in the tracker tag. |
| `hostnames` | `[]` | The production hostnames whose traffic counts. `[]` means no hostname filter: localhost and preview deployments count too (`doctor` and `status` warn). `--all-hosts` lifts the filter for one command. |
| `timezone` | `"UTC"` | IANA time zone for calendar days, weeks and months (`--from`/`--to`, `--week`, `--month`, `--by`). `init` writes the machine's. |
| `defaultDays` | `28` | The default period, in days (compared with the same number of days before). |
| `staleHours` | `24` | Freshness window for `status` and `doctor`. The 24-hour count in `status` always covers 24 hours. |
| `events.catalogue` | `{ "kind": "none" }` | Where the project's list of events comes from, so `events` can report catalogue events that never fired and events nobody declared. `{ "kind": "json", "path": "events.json" }` (a string array, `{ "events": [ … ] }`, or an object whose leaves are the event names, nested up to 3 levels, for example grouped by feature; with an `events` key that holds an array or an object, only that key is read), or `{ "kind": "ts-object", "path": "src/analytics/events.ts", "export": "EVENTS" }` (also `.tsx`, `.js`, `.mjs`; read statically, never imported: `export const EVENTS = { … }` of string literals, up to 3 levels). Reading a catalogue never runs project code. |
| `events.known` | `[]` | Events sent on purpose but not in the catalogue: `[{ "name": "share_click", "reason": "…" }]`. |
| `events.legacy` | `[]` | Events from older code: `[{ "prefix": "legacy_", "reason": "…" }]` or `[{ "name": "…", "reason": "…" }]`. |
| `events.valueProperties` | `[]` | Event properties whose aggregated **values** may be read (`events --event E --values`). A name that reads as an identifier or as acquisition is never read, whatever this list says. |
| `funnels.<key>` | `{}` | Named funnels. `label`; `aggregate: { pages, steps, side? }` (visitors of the pages, then occurrences of each event: aggregate counts, not a per-visitor funnel); `ordered: { steps: ["path:/pricing", "event:signup"], windowMinutes: 60 }` (Umami's funnel engine). At least one form. |
| `defaultFunnel` | the only one | The funnel used without `--name`; required when there are several. |
| `caveats` | `[]` | Dated notes printed under answers whose period contains `at`: `[{ "at": "2026-11-20T00:00:00Z", "commands": ["pages"], "text": "the URLs changed that day" }]`. |
| `fixHints` | `{}` | Project text appended to fix lines: `tracker`, `events`, `privacy`. |

### `privacy`

| Key | Default | Meaning |
|---|---|---|
| `profile` | `"strict"` | `"strict"` (anonymous aggregates only) or `"attribution"`. See [privacy.md](privacy.md). |
| `acknowledge` | | Required, exactly, when `profile` is not strict: `"I understand that attribution joins conversions to how visitors arrived, and that this may need consent."` |
| `journeyMinVisits` | `5` | Journeys followed by fewer visits are withheld. May only be raised. |
| `minCount` | `5` | Attribution only: counts under it are withheld in affected answers. May only be raised; a config error under strict. |
| `disabledCommands` | `[]` | Read commands this project does not offer (refused with `COMMAND_DISABLED`). |
| `extraIdentifierNames` | `[]` | More property names to treat as identifiers (their values are never read). |
| `extraAcquisitionNames` | `[]` | More property names to treat as acquisition. |
| `policyRef` | | A pointer printed in every `privacy_guard` message (your analytics policy, for example): an `https://` URL or a relative path, never free text, since agents read it. |

Nothing in this section can widen what strict allows except `profile` with its sentence.

### `provision` (self-hosted)

| Key | Default | Meaning |
|---|---|---|
| `agentUsername` | `"umami-harness-agent"` | The view-only user `provision agent` creates. |
| `teamName` | `"<first website key> (agents)"` | The team that will own the configured websites. |
| `keyNamePrefix` | `"umami-harness-"` | The API key is named `<prefix><YYYY-MM-DD>`. |
| `adminUsername` | `"admin"` | The admin account `provision` logs in as. |
| `adminPasswordFileEnv` | `"UMAMI_ADMIN_PASSWORD_FILE"` | The variable naming a file (mode 0600) that holds the admin password. The password itself is never in an argument or a variable. |

## Credentials

- An **API key** (`UMAMI_API_KEY`) is the normal credential: `umami_` and 32 letters or digits on a self-hosted
  instance (Umami's key list shows only its 14-character prefix: that is not the key), `api_…` on Umami Cloud.
- On a self-hosted instance, a **username and password** work too (`UMAMI_USERNAME`, `UMAMI_PASSWORD`). The login
  token is cached outside the project (`~/.cache/umami-harness/tokens.json`, or `UMAMI_HARNESS_TOKEN_CACHE`); a cache
  path inside the project is refused. A user with two-factor authentication cannot log in through the API: use a key.
- The process environment wins over the dotenv file. Only the variables the config names are read from the file,
  and nothing is put into `process.env`.
- With `UMAMI_API_KEY` in the environment, `init` uses it without persisting it. To save a key, use
  `--key-env NAME` with an exported variable. Passing a literal key in an argument may expose it in history.
- `init` writes to `.env` only if the destination is outside Git or ignored and untracked, even with `--force`.
  `provision agent --apply` uses the selected dotenv file. Its `--force` permits an unignored file but never
  a tracked one. Both resolve symlinks before checking and replace the target atomically with mode 0600.
  Install Git for full index and ignore handling. The fallback handles common local patterns and index formats.
- Use a [least-privilege credential](../README.md#least-privilege-credential): Umami keys have no scopes, so the
  user's rights are the key's rights.

## More examples

Several websites, one selected with `--website blog`:

```json
{
  "version": 1,
  "instance": { "url": "https://stats.example.com/umami" },
  "defaultWebsite": "shop",
  "websites": {
    "shop": { "id": "11111111-2222-4333-8444-555555555555", "hostnames": ["www.example.com", "example.com"], "timezone": "Europe/Paris" },
    "blog": { "id": "22222222-3333-4444-8555-666666666666", "hostnames": ["blog.example.com"], "timezone": "UTC" }
  }
}
```

Umami Cloud (EU region), credential from the environment only:

```json
{
  "version": 1,
  "instance": { "cloud": true, "region": "eu" },
  "dotenv": false,
  "websites": { "site": { "id": "11111111-2222-4333-8444-555555555555", "hostnames": ["www.example.com"] } }
}
```

A project with a catalogue, a funnel and a caveat:

```json
{
  "version": 1,
  "instance": { "url": "https://umami.example.com" },
  "websites": {
    "shop": {
      "id": "11111111-2222-4333-8444-555555555555",
      "hostnames": ["www.example.com"],
      "timezone": "Europe/Paris",
      "events": {
        "catalogue": { "kind": "ts-object", "path": "src/lib/analytics-events.ts", "export": "ANALYTICS_EVENTS" },
        "known": [{ "name": "share_click", "reason": "the share button's own tracking" }],
        "valueProperties": ["plan", "size"]
      },
      "funnels": {
        "signup": {
          "label": "Signup",
          "aggregate": { "pages": ["/pricing"], "steps": ["plan_select", "signup_done"] },
          "ordered": { "steps": ["path:/pricing", "event:plan_select", "event:signup_done"], "windowMinutes": 60 }
        }
      },
      "caveats": [{ "at": "2026-11-20T00:00:00Z", "commands": ["pages", "events"], "text": "the site's URLs changed that day" }]
    }
  },
  "privacy": { "policyRef": "docs/analytics-policy.md" }
}
```

A local lab (`scripts/lab`), as the tests use it: `{ "instance": { "url": "http://127.0.0.1:3451" }, "dotenv": false, … }`
with `UMAMI_API_KEY` from the seed output.
