# Upgrading to a new Umami version

A runbook for adding a Umami release to the versions umami-harness is verified against. Pure instructions: any
executor (a maintainer, or an agent with a shell, git, Docker and Node.js 22 or newer) can run it top to bottom. It changes code
only in its last steps, in a normal pull request.

## Trigger

- The weekly canary (`integration.yml`, job `canary`) opened an issue "Canary: the integration suite fails on Umami
  …", or
- the monthly check finds a release newer than the newest in `SUPPORTED_UMAMI.tested` (`src/version.ts`):

  ```bash
  gh api repos/umami-software/umami/releases --jq '.[0].tag_name'
  ```

Below, `OLD` is the newest tested version and `NEW` the release being added (for example `v3.5.1` and `v3.6.0`).

## Steps

1. **Read the release notes.** List every line that touches the API, permissions, the tracker, sessions, events,
   reports, the MCP server or API keys. Keep the list for the pull request.

2. **Diff the source.**

   ```bash
   git clone --depth 1 --branch OLD https://github.com/umami-software/umami.git /tmp/umami-old
   git clone --depth 1 --branch NEW https://github.com/umami-software/umami.git /tmp/umami-new
   diff -ru /tmp/umami-old/src/app/api /tmp/umami-new/src/app/api | grep -E '^(\+\+\+|---|Only in)'
   for f in lib/schema.ts lib/analytics-schema.ts lib/request.ts lib/api-key.ts lib/auth.ts lib/date.ts; do diff -u /tmp/umami-old/src/$f /tmp/umami-new/src/$f; done
   diff -ru /tmp/umami-old/src/permissions /tmp/umami-new/src/permissions
   diff -ru /tmp/umami-old/packages/mcp/src /tmp/umami-new/packages/mcp/src   # for the README's "Umami's MCP server" paragraph
   ```

   In `lib/date.ts`, check the unit rules (`getMinimumUnit`, `getAllowedUnits`): today a range over 7 calendar months
   turns day buckets into month buckets, which is why the harness reads long `--by day` series in 90-day windows
   (`DAY_SERIES_WINDOW_DAYS`, `src/core/period.ts`). A changed threshold changes that constant.

   For every **new route**, decide and record (in the pull request and in `docs/umami-api-verified.md`):
   a `refused` surface with its reason (`STRICT_REFUSED` in `src/privacy/profiles.ts`), an allow-list entry (only for
   an aggregate read, with a refused reproduction for what it must not do), or nothing (default deny already refuses
   it). For every **changed route the harness calls** (the table in `docs/umami-api-verified.md`), check its
   parameters, its permission function and section, and its answer's fields.

3. **Diff the API description**, if the release ships one (an OpenAPI document or a generated route list): compare
   its `paths` with the previous release's, the endpoints listed in `docs/umami-api-verified.md` first. When it ships
   none, step 2's route diff is the whole check.

4. **Run the lab at NEW and re-record.**

   ```bash
   UMAMI_VERSION=X.Y.Z UMAMI_LAB_PORT=3499 docker compose -p umami-lab-new -f scripts/lab/compose.yml up -d --wait
   node scripts/lab/seed.mjs --url http://127.0.0.1:3499 --out /tmp/lab-new.json --now 2026-12-11T18:00:00Z
   pnpm build && node scripts/lab/record.mjs --lab /tmp/lab-new.json --now 2026-12-11T19:30:00Z
   ```

   Keep both `--now` values exactly as written: the seed's data sits at fixed offsets from its `--now`, the recording
   stores its own `--now`, and the goldens print dates derived from both, so the fixtures of every version stay
   comparable only while these two instants are the ones the existing fixtures used (`now` in
   `test/fixtures/lab-*.json`). Generated ids, timestamps and the order of tied rows are normalised, so a second
   fresh lab of NEW must reproduce the fixture byte for byte; if it does not, fix the recorder before reading diffs.
   Add NEW to the re-record step's condition in `.github/workflows/integration.yml`.

   Diff `test/fixtures/lab-X.Y.Z.json` against the previous version's fixture: every difference in an answer the
   reports read is a finding. Add `X.Y.Z` to `VERSIONS` in `test/golden.test.ts`, run
   `UPDATE_GOLDEN=1 pnpm vitest run test/golden.test.ts`, and review every golden diff as a contract change (a number
   that changes meaning is a `meaning` text to update, and a CHANGELOG line).

5. **Run the integration suite** on a fresh lab at NEW (it provisions, so not the recording lab):

   ```bash
   UMAMI_VERSION=X.Y.Z UMAMI_LAB_PORT=3498 docker compose -p umami-it-new -f scripts/lab/compose.yml up -d --wait
   node scripts/lab/seed.mjs --url http://127.0.0.1:3498 --out /tmp/it-new.json
   UMAMI_LAB_FILE=/tmp/it-new.json pnpm test:integration
   ```

6. **Re-check version detection**, on the recording lab of step 4, with telemetry on and then off (the
   `/api/config` probe). A scratch project from the seed output (it holds the lab's agent key: keep it in /tmp):

   ```bash
   mkdir -p /tmp/uh-detect && cd /tmp/uh-detect
   jq '{version: 1, instance: {url: .url}, websites: {shop: {id: .websites.shop, hostnames: ["www.example.com"], timezone: "UTC"}}}' \
     /tmp/lab-new.json > umami-harness.config.json
   jq -r '"UMAMI_API_KEY=" + .agentKey' /tmp/lab-new.json > .env && chmod 600 .env
   node "$OLDPWD/dist/cli/main.js" status --json | jq '.umami.version, .data.instance.version'   # telemetry on: exact
   cd "$OLDPWD"
   # The variable applies only to a re-created container:
   UMAMI_DISABLE_TELEMETRY=1 UMAMI_VERSION=X.Y.Z UMAMI_LAB_PORT=3499 docker compose -p umami-lab-new -f scripts/lab/compose.yml up -d --force-recreate --wait
   (cd /tmp/uh-detect && node "$OLDPWD/dist/cli/main.js" status --json | jq '.umami.version, .data.instance.version')   # probed
   ```

   Update `src/client/detect.ts` and its tests if the probes changed. Remove `/tmp/uh-detect` afterwards.

7. **Record it.** Add NEW to `SUPPORTED_UMAMI.tested` (`src/version.ts`), to the matrix in
   `.github/workflows/integration.yml`, to the README's Compatibility section, to the rows and facts of
   `docs/umami-api-verified.md` (dated), and a CHANGELOG line "Verified against Umami X.Y.Z". A test keeps the README
   and the integration matrix in step with `SUPPORTED_UMAMI.tested`.

8. **Release** a patch (nothing changed for users) or a minor (a change users see), following CONTRIBUTING.md.

Tear the labs down: `docker compose -p <project> -f scripts/lab/compose.yml down -v`.

## Report

End the pull request description (or the run's notes) with one line:

```
VERDICT: PASS|FAIL — <one-line reason>
```

PASS when the integration suite passes on NEW, every golden diff is explained, and every new route has a recorded
decision. FAIL otherwise, with what blocks.
