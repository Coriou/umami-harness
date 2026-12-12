# Maintenance recipes

Repeatable runbooks for judgment work CI cannot do. CI answers "did anything break?"; these answer "what are we
missing?". Pure instructions: any executor, top to bottom, read-only on the code. Fixes happen afterwards in normal
pull requests. Each run ends with `VERDICT: PASS|FAIL — <one-line reason>`.

| Concern | Always runs (CI) | On demand (these recipes) |
|---|---|---|
| Regressions | `ci.yml`: lint, typecheck, unit and golden tests, coverage, `check:dist`, `check:generic`, pack-and-install | |
| Umami drift | `integration.yml`: 3.4.0, 3.4.1, 3.5.1 on main pushes, pull requests and manual runs, plus a weekly canary on the newest image | [UPGRADING-UMAMI.md](UPGRADING-UMAMI.md) |
| Guard soundness | the mutation test (every rule load-bearing) | Recipe 1 |
| Upstream landscape | | Recipe 2 |

## Recipe 1: pre-release audit

Run before tagging a release.

1. **Guard rules against their reproductions.** For each id in `src/privacy/rules.ts`, read its `check` and its
   reproductions in `test/guard/reproductions.ts`. Ask: is there a request the rule should refuse that no
   reproduction covers? Write each such request down and run it through `checkRequest` (a throwaway script or test).
   Every request that gets through and should not is a finding.
2. **Every endpoint on the allow-lists.** For each entry of `STRICT_ENDPOINTS` and of the attribution deltas, check
   in Umami's source at the newest tested tag what the answer can contain, and that the sanitizer keeps nothing
   per-visitor.
3. **Secrets scan.** No credential, token or password in the goldens, fixtures, docs or dist:

   ```bash
   grep -rnE 'umami_[A-Za-z0-9]{32}|api_[A-Za-z0-9]{20,}|Bearer [A-Za-z0-9._-]{20,}' --exclude-dir=node_modules --exclude-dir=.git .
   ```

   (The test suite's sentinel keys are expected hits; anything else is a finding.)
4. **Generic content.** `pnpm check:generic` passes, and a manual read of the README, docs and assets finds nothing
   about one particular site, company or person.
5. **Docs in step.** `pnpm vitest run test/docs.test.ts` passes (README and CHANGELOG versions, the generated
   privacy tables, every code in `docs/json-output.md`); every command in the README still prints what the README
   shows (run them against a lab).
6. **Fresh-project dogfood.** `pnpm pack`, then in an empty project with a tracker tag:
   `npx --yes --package=file:<tgz> -- umami-harness init`, then `doctor`, then `traffic`, `events`. Any rough edge is a
   finding.

VERDICT: FAIL while any finding from steps 1 to 4 is open.

## Recipe 2: monthly upstream sweep

1. **Umami releases**: `gh api repos/umami-software/umami/releases --jq '.[0:5][] | .tag_name + " " + .published_at'`.
   A release newer than `SUPPORTED_UMAMI.tested`: run [UPGRADING-UMAMI.md](UPGRADING-UMAMI.md).
2. **Umami's MCP server**: list the tools in `packages/mcp/src` at the newest tag. If the README's "Umami's MCP
   server" paragraph no longer describes them accurately, that is a finding.
3. **Node.js**: the current LTS and the `engines` floor (`>=22`, tested on 22, 24 and 26 in CI). A floor that has reached end of life is a finding (Node.js 22 reaches it in April 2027: raise the floor to 24 then).
4. **GitHub Actions**: the action versions in `.github/workflows/*.yml` against their latest majors.

VERDICT: PASS when nothing needs a pull request; FAIL with the list otherwise.
