# Contributing

Thanks for helping. umami-harness is small on purpose: zero runtime dependencies, one request function, a guard
as data. Changes that keep it that way are the easiest to accept.

## Setup

Node.js 22 or newer and pnpm (the version is pinned in `package.json`; `corepack enable` provides it).

```bash
pnpm install
pnpm check        # lint, typecheck, unit + golden tests, the generic-content guard
pnpm build        # dist/ (committed)
```

The unit and golden tests never touch the network: the goldens replay real answers recorded from local labs
(`test/fixtures/lab-*.json`).

### A local Umami lab

Synthetic data only, on your machine:

```bash
UMAMI_VERSION=3.5.1 UMAMI_LAB_PORT=3451 docker compose -p umami-lab-351 -f scripts/lab/compose.yml up -d --wait
node scripts/lab/seed.mjs --url http://127.0.0.1:3451 --out /tmp/lab-351.json   # keep it outside the repo
pnpm build && UMAMI_LAB_FILE=/tmp/lab-351.json pnpm test:integration          # the integration suite (it provisions)
docker compose -p umami-lab-351 -f scripts/lab/compose.yml down -v
```

The integration suite moves the lab's website to a new team: run it on a fresh lab, not the one you record from.

To re-record fixtures, start a separate fresh lab as above. Seed it at the fixed time below, then record before running any provisioning tests.

```bash
pnpm build
node scripts/lab/seed.mjs --url http://127.0.0.1:3451 --out /tmp/lab-351.json --now 2026-12-11T18:00:00Z
node scripts/lab/record.mjs --lab /tmp/lab-351.json --now 2026-12-11T19:30:00Z
UPDATE_GOLDEN=1 pnpm vitest run test/golden.test.ts
```

A fresh lab of the same version reproduces the committed fixture byte for byte; the Integration workflow checks this
for 3.4.1 and 3.5.1 (`git diff --exit-code test/fixtures`). So any fixture diff comes from a change in the seed, the
recorder, the CLI or Umami. Review every golden diff: it is a change to what users see.

## Rules

- **Tests first.** A bug fix comes with the test that failed before it.
- **`dist/` is committed.** Rebuild it and commit it separately: `build: rebuild dist`. CI fails when it is stale
  (`pnpm check:dist`).
- **The envelope `umami-harness.v1` is a contract.** Add fields; never rename, remove or retype one within v1.
- **Any guard change** (`src/privacy/rules.ts`, `profiles.ts`, the sanitizer) needs a refused reproduction in
  `test/guard/reproductions.ts`, and the mutation test must pass: with the rule removed, a reproduction gets through.
  Prove a new guard fails before trusting it.
- **No live writes in tests.** Tests use the in-memory fakes or the recorded labs; only the integration suite talks
  to a (local) Umami.
- **Fixtures only from the synthetic lab.** Never record from a real instance; `record.mjs` refuses any host but
  localhost.
- **Generic content.** Nothing about a particular site, company or person: `pnpm check:generic` checks for it. Its
  denylist is stored as salted SHA-256 digests, never as text; to add a term, run
  `node scripts/check-generic.mjs --hash "the term"` locally and paste the printed entry (never the term).
- **Docs generated from code stay generated.** `docs/privacy.md`'s tables come from the rules (`UPDATE_DOCS=1 pnpm
  vitest run test/docs.test.ts`).
- **Conventional commits** (`feat:`, `fix:`, `docs:`, `ci:`, `build:`, `test:`, `refactor:`), and no AI attribution
  lines in commits or pull requests.

## When Umami releases a version

Follow [docs/UPGRADING-UMAMI.md](docs/UPGRADING-UMAMI.md). The weekly canary (`integration.yml`) opens an issue
when the newest Umami breaks the integration suite.

## Releasing (maintainers)

1. Bump `package.json` and `src/version.ts` (`HARNESS_VERSION`), the README's pinned URLs, and add the CHANGELOG
   section `## [X.Y.Z] - YYYY-MM-DD` (a test keeps them in step).
2. `pnpm check && pnpm build`, commit, push, and wait for CI and Integration to pass.
3. `git tag vX.Y.Z && git push origin vX.Y.Z`. `release.yml` checks everything again, packs, compares the tarball's
   `dist/` with git's (a read-only job), attests the tarball's build provenance, and publishes the GitHub release with
   the tarball and `SHA256SUMS` (a job that installs and runs nothing). Actions are pinned to commit SHAs: update a
   pin with its version comment. Attestations need the repository to be public (or GitHub Enterprise Cloud).

There is no registry publish: the release tarball is the distribution.
