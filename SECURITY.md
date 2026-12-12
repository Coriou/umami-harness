# Security policy

## Reporting a vulnerability

Report it privately through a [GitHub security advisory](https://github.com/Coriou/umami-harness/security/advisories/new).
Please do not open a public issue for a vulnerability.

Include:

- the umami-harness version (`umami-harness --version`) and the Umami version;
- a reproduction against **synthetic data**: a local lab (`scripts/lab/compose.yml` and `scripts/lab/seed.mjs`) is
  ideal;
- never a real key or password. If one was exposed, rotate it first (in Umami: the user's *API keys*, or its
  password), then report.

You will get an answer within a week. A fix for a confirmed issue ships as a patch release, with credit if you want
it.

## In scope

- **A guard bypass**: any request outside the active profile's allow-list that reaches Umami; any per-visitor data
  (session rows, raw events, identified-user ids, replays, heatmaps) in an answer; under the strict profile, events
  joined to how visitors arrived; a wider profile active without its exact acknowledgement in the config; a profile
  selected by anything but the config file.
- **A credential exposed**: an API key, a password, a session token or the admin password in any output, error,
  log, fixture, or in a file inside the project other than the dotenv file it was meant for (the token cache lives
  outside the project).
- **A credential sent elsewhere**: to any host but the configured instance (redirects are refused).
- **provision** doing anything beyond its plan: a write outside its own allow-list, a website other than the
  configured ones, a role wider than view-only.

## The config is trusted input

`umami-harness.config.json` is trusted like a `package.json` script: it chooses the instance URL your credentials
are sent to. Read it before running the harness in a repository you did not write. Two limits keep a hostile config
from reaching other secrets: the variables it names must contain `UMAMI` (never `AWS_SECRET_ACCESS_KEY`,
`GITHUB_TOKEN` or `USER`), and its `dotenv` file must resolve inside the project (`--dotenv PATH` on your own
command line may point anywhere). The Umami credentials themselves still go wherever `instance.url` says.

## Out of scope

- What the key itself can do outside this tool. The guard lives in the client; the protection against misuse of the
  key elsewhere is a least-privilege key (`umami-harness provision agent`, then `doctor` and `provision check`).
- Re-identification from aggregates by someone with outside knowledge (see `docs/privacy.md`, "What strict
  guarantees, and what it does not").
- Vulnerabilities in Umami itself: report those to the Umami project.

## Supported versions

The latest release. Fixes are not backported.
