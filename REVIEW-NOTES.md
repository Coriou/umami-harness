# Review notes

Temporary handoff for `t3/review-umami-harness`, based on `42ca400`. Remove before merging.
The package is still 0.1.0. The released tarball predates the changes below. Build commits are
`93002a1` and `6298900`. All reproductions used synthetic data, injected transports or disposable
local PostgreSQL labs.

## Findings and changes

Severity describes the original problem. Each row points to the fixing commit and evidence.

| Severity | Location and evidence | Change |
|---|---|---|
| blocker | `src/core/period.ts` spread extra fields from caller-supplied resolved ranges into queries. The library test put a UTM source in the current range and a referrer in the previous one, outside the declared filter. | `70f4850` copies validated epoch bounds only. Non-finite, inverted, future and excessive ranges fail. |
| blocker | `src/config/load.ts`, `src/core/harness.ts`. A fabricated config object could select the wider policy with an acknowledgement. JavaScript could pass an event dimension to the page reader. Nested exported breakdown definitions were mutable. | `c36f6ca` accepts original frozen loader snapshots, validates page kinds at runtime and freezes the nested definitions. See `test/core/harness.test.ts` and `test/exports.test.ts`. |
| blocker | `src/core/harness.ts`, `src/privacy/suppress.ts`. Clearing a filter while a goal read was pending disabled suppression. Two rare journeys of three visits exposed six visits under a raised floor. A zero goal rate survived a withheld denominator. | `c36f6ca` and `3510d87` snapshot the filter, use the applied scope and suppress visit totals and derived rates. |
| blocker | `src/privacy/rules.ts`, `src/core/segments.ts`, `src/privacy/personal.ts`. Email labels and personal paths could reach library requests, CLI event selection and wildcard journey steps. A malformed UTF-8 byte could hide adjacent percent escapes. | `e975090` checks inputs and the shared request boundary. Reproductions in `test/guard/reproductions.ts`, `test/cli/personal-values.test.ts` and `test/core/harness.test.ts` cover refusal before transmission or echo. |
| blocker | `src/privacy/names.ts`. Nested names such as `order:user_id`, `lastUtmMedium` and `tracking.gclid` escaped the property checks. | `e975090` and `91e0227` extend the shared name families and keep `api_phone` covered. |
| blocker | `src/onboarding/init.ts`, `doctor.ts`, `src/cli/commands/provision.ts`. A symlink or compressed index hid a tracked credential destination. An unreadable index let forced provisioning proceed. Unattended setup also trusted a detected script URL with an ambient key. | `53cf6bc` and `bfc06b9` check the target and tracking status before writes and admin calls. An indeterminate index blocks storage. Unattended credential use needs an explicit destination. Tests cover links, index v4, a broken index and zero requests. |
| blocker | `src/config/load.ts`, `src/client/auth.ts`. A dangling cache symlink pointed to a missing checkout file. Updating a hard-linked cache replaced the contents of its tracked sibling. | `df7b6aa` resolves the target and atomically replaces a mode-0600 file. Both filesystem cases are in `test/config/load.test.ts`. |
| blocker | `src/client/http.ts`, `src/privacy/guard.ts`. HTTP 200 error objects yielded clean checks or zero traffic. Extra fields such as session IDs survived aggregate sanitization. | `374630d` validates required aggregate fields, projects replies and refuses incomplete funnel shapes. Poisoned responses, including nested fields and segment names, are in `test/privacy/guard.test.ts` and `test/cli/run.test.ts`. |
| blocker | `scripts/lab/seed.mjs` accepted arbitrary hosts and followed redirects during a write-heavy setup. | `a351b6d` restricts the seed to loopback HTTP origins, refuses redirects, protects the output file and adds a no-network subprocess test. |
| should-fix | `scripts/lab/compose.yml`. A cold start raced the temporary PostgreSQL socket server. The first 3.5.1 startup failed while the database was initializing. | `a351b6d` probes TCP readiness. Subsequent cold starts and seeds succeeded. |
| should-fix | `src/core/readers.ts`, `src/report/build.ts`. Two property occurrences became six when a full parent slice was added to child slices. Event detail missed late names. Lower-ranked events and sources appeared absent. Repeated withheld event labels overwrote one another. | `4bcf63a` and `e03dd45` count a parent row once, split within the hostname scope, sum occurrences and retry full metrics listings only where needed. A still-ambiguous comparison fails. Regression tests cover 500 and 10,000 rows. |
| should-fix | `src/core/readers.ts`. Full session property, hostname and identified-user lists still yielded `complete: true`. All three upstream session-property queries cap at 500. | `e03dd45` reports incomplete coverage and a finding at the caps. An exactly full list is conservatively considered potentially truncated. |
| should-fix | `src/core/period.ts`. A window from 23:45 to 00:05 lost its second day. A rolling day near either Paris clock change could snap to the wrong number of days. | `70f4850` includes the final instant and uses the requested number of calendar days for attribution. Tests cover both 2026 transitions. |
| should-fix | `src/core/readers.ts`, `src/report/build.ts`. With a six-hour freshness interval, zero recent views replaced the actual 24-hour count of six. | `cd788dd` separates the windows and shares the query for the default interval. |
| should-fix | `src/cli/run.ts`, `args.ts`. Scrubbing serialized JSON could replace booleans, numbers and schema keys. Help printed text in JSON mode. Empty selectors silently defaulted, and `provision --website` still acted on every configured site. | `da64f3d` redacts string values, adds structured help and version envelopes, preserves the command position and rejects empty or inapplicable options. See `test/cli/run.test.ts`. |
| should-fix | `src/cli/commands/init.ts`, `src/onboarding/init.ts`. The post-init check could read a different config via the environment. An invalid skill target could fail after writes. | `53cf6bc` validates the target early, checks the file just created and prints one usable skill command. |
| should-fix | `src/core/segments.ts`, `src/cli/commands/common.ts`. Medium and campaign were available as breakdowns but awkward to use as direct filters. | `0baf7f6` adds CLI and library filters, with strict refusals and opt-in count suppression. All three live labs returned 14 views for email and winter together. |
| should-fix | `src/report/build.ts`. Public types advertised numbers where the library returned null and omitted filter and suppression metadata. | `3510d87` corrects the types. Compile-time assertions in `test/exports.test.ts` also keep traffic totals numeric. Callers must handle null on event reports. |
| should-fix | `src/report/build.ts`, `docs/umami-api-verified.md`. The ordered path funnel counted 99 first-step sessions on 3.4.x and 91 on 3.5.1. The filtered 14-view campaign had zero versus 14 bounces. | `0baf7f6`, `8ee0f71` and `38b98a7` assert real counts and explain the SQL differences and first-step filter scope. Reviewed regenerated golden text and JSON. |
| should-fix | `package.json`, `.github/workflows/{ci,release}.yml`. A plain Git diff missed new untracked outputs. Release validation omitted schema regeneration. | `7302dbd` checks untracked outputs and schema freshness. A temporary source file produced two untracked outputs and made the actual dist check fail. Removing it restored a clean build. |
| should-fix | `README.md`, `docs/`, `assets/`, `CONTRIBUTING.md`. Conflicting Node floors, misleading anonymity and raw-response claims, missing cleanup guidance, stale setup output, a non-compiling library example and an incorrect CI schedule. | `38b98a7` reduces the README from 589 to 157 lines, separates released and unreleased behavior, uses actual lab output and aligns the agent instructions, docs and changelog. |
| nit | `src/privacy/names.ts`, `personal.ts`. Device names and explicit version paths could be withheld. | `e975090` and `91e0227` allow narrow device and version patterns. Contact names remain covered. |
| nit | `src/report/format.ts`. 119.9 seconds displayed as “1 min 60 s”. | `8ee0f71` rounds once before splitting minutes and seconds. |

## Verification

- All five required pnpm checks passed, as did schema regeneration and the packed-file comparison.
  Local Node 22.17.1, 24.24.0 and 26.15.0 each passed lint, type checking, 1,122 tests
  and the generic-content guard. Line coverage was 98.79% on each. All 11 integration tests passed on
  each of the three Umami versions, 33 total. GitHub Actions was not started.

- Reviewed upstream tags [v3.4.0](https://github.com/umami-software/umami/tree/v3.4.0),
  [v3.4.1](https://github.com/umami-software/umami/tree/v3.4.1) and
  [v3.5.1](https://github.com/umami-software/umami/tree/v3.5.1). The route and query evidence is in
  [the API verification record](docs/umami-api-verified.md).
- Used fresh loopback Docker labs with 745 synthetic hits each and PostgreSQL 15. The built CLI exercised
  authentication, reports, guard refusals, provisioning, recorder changes and access verification.
- Installed the published GitHub tarball and a local pack in separate new Git projects. Tracker detection,
  ignored dotenv credentials, the generated npm script, skill installation and doctor worked. The seeded
  localhost and preview hosts caused one expected warning. CLI and library returned 289 production views
  for November 14 through December 11 UTC. Compared packed dist, schema and assets against the checkout.
- The guard suite checks all 24 rules. Each denied reproduction must name its intended rule. For overlapping
  rules the suite also removes the documented backstop to demonstrate what the pair prevents.

## Decisions and follow-up

- Keep this handoff private until the owner has reviewed the credential and policy fixes. No public issue,
  release, version change, production access or hosted Cloud test. Run hosted Linux CI when publishing.
- Live Cloud, ClickHouse and untested Umami releases remain unverified. Keep the existing support floor and
  test the alternate database before claiming identical filter semantics. No new runtime dependencies.
- Keep the strict aggregate scope. No per-visitor drilldowns, arbitrary API proxy, extra report writes or
  automatic cleanup. A person controlling the filesystem, credentials or injected transport can bypass a
  client-side policy. Narrow groups, repeated queries and unusual labels can still identify people.
- Consider a future explicit completeness field for top-100 event values. Umami 3.4 lacks the 3.5.1
  grand total. Do not invent a denominator or sum distinct visitors across labels.
- Recheck Windows Git handling and unusual filesystems on native runners. The fallback can refuse writes
  when Git cannot validate an index. Environment-only credentials remain available.
