/**
 * The CLI: parse, connect, run one command, print the answer (text on stdout, or one JSON envelope), map errors to
 * exit codes. In --json mode stdout is exactly one document and stderr stays empty on success: retry notes and
 * warnings become fields. Every line printed is scrubbed of the credential's values.
 */
import { scrub } from "../client/http.js";
import { resolve } from "node:path";
import { baseUrlOf } from "../client/flavor.js";
import { connect, privacyFlagOf, secretsOf } from "../core/harness.js";
import { loadConfig, selectWebsite } from "../config/load.js";
import { isCloud } from "../config/types.js";
import { EXIT_CODES, HarnessError, usageError } from "../errors.js";
/** The command within edit distance 2 of a mistyped one, if exactly one is that close. */
function closest(word, names) {
    const d = (a, b) => {
        const row = Array.from({ length: b.length + 1 }, (_, j) => j);
        for (let i = 1; i <= a.length; i++) {
            let prev = row[0];
            row[0] = i;
            for (let j = 1; j <= b.length; j++) {
                const cur = row[j];
                row[j] = Math.min(cur + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
                prev = cur;
            }
        }
        return row[b.length];
    };
    const hits = names.filter((n) => d(word.toLowerCase(), n) <= 2);
    return hits.length === 1 ? hits[0] : null;
}
/** Commands people (and agents) try for per-visitor questions: refused as privacy (exit 5), not as typos. */
const PER_VISITOR = new Set(["sessions", "session", "visitors", "visitor", "users", "user", "events-raw", "raw-events", "replays", "replay", "recordings", "heatmaps", "heatmap", "ips", "ip", "profiles", "profile", "identify", "who"]);
import { SUPPORTED_UMAMI, versionLine } from "../version.js";
import { globalsFor, parseArgs, sniff } from "./args.js";
import { COMMANDS, EVENT_COMMANDS } from "./commands/index.js";
import { asHarnessError, errorEnvelope, errorText, successEnvelope } from "./envelope.js";
import { commandHelp, generalHelp, visibleOptions } from "./help.js";
import { FILTER_OPTIONS } from "./commands/common.js";
import { withFilterHead } from "./commands/traffic.js";
import { renderFilter } from "../report/render.js";
import { runCommand } from "../onboarding/package-json.js";
const FILTER_FLAGS = FILTER_OPTIONS.map((o) => o.name);
const GLOBAL_VALUES = new Set(["--config", "--website", "--dotenv", "--timeout"]);
/** --timeout SECONDS: the total time one request may take, retries included. */
function timeoutArg(v) {
    const n = Number(v);
    if (!/^\d+(\.\d+)?$/.test(v) || !(n >= 1 && n <= 600))
        throw usageError("BAD_VALUE", `--timeout takes seconds, from 1 to 600 (got "${v}")`);
    return Math.round(n * 1000);
}
/** The command word: the first argument that is neither an option nor a global option's value. */
function commandIndex(argv) {
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (GLOBAL_VALUES.has(a))
            i++;
        else if (!a.startsWith("-"))
            return i;
    }
    return -1;
}
export function commandName(argv) {
    return argv[commandIndex(argv)] ?? null;
}
/** "umami-harness <command>" in a message, but not inside a longer command line (`npx … -- umami-harness doctor`). */
/** The privacy profile of the project's config, for help; null without a readable config. Reads no credential. */
function helpProfile(cwd, env) {
    try {
        return loadConfig({ cwd, env }).config.privacy.profile;
    }
    catch {
        return null;
    }
}
const HINT = new RegExp(`(?<![\\w./-]|-- )umami-harness (?=(?:${[...COMMANDS.map((c) => c.name), "help"].join("|")})\\b)`, "g");
/**
 * How the harness was started: through a package script (npm, pnpm, yarn, bun), through npx (npm exec), or directly
 * (a global install: the bare name is on PATH). Null for the bare name.
 */
export function hintPrefix(env, root) {
    const script = env.npm_lifecycle_event;
    if (script && /(^|[\s/])umami-harness(\s|$)/.test(env.npm_lifecycle_script ?? ""))
        return runCommand(root, script);
    if (env.npm_command === "exec")
        return runCommand(root);
    return null;
}
export async function runCli(argv, deps = {}) {
    const out = deps.stdout ?? ((s) => void process.stdout.write(`${s}\n`));
    const err = deps.stderr ?? ((s) => void process.stderr.write(`${s}\n`));
    const env = deps.env ?? {};
    const now = (deps.now ?? Date.now)();
    const commands = [...COMMANDS, ...(deps.commands ?? [])];
    const pre = sniff(argv);
    const warnings = [];
    let harness = null;
    let configShown = null;
    const secrets = [];
    // Hints name the harness the way it was started here, so every fix and next line runs as printed.
    let prefix;
    const hint = (s) => {
        if (prefix === undefined)
            prefix = hintPrefix(env, configShown?.root ?? resolve(deps.cwd ?? process.cwd()));
        return prefix ? s.replace(HINT, `${prefix} `) : s;
    };
    const clean = (s) => hint(scrub(s, secrets));
    // Scrub before serialisation. A password such as "true" must not rewrite JSON tokens or field names.
    const json = (value) => out(JSON.stringify(value, (_key, v) => typeof v === "string" ? clean(v) : v, 2));
    const head = { command: null, generatedAt: new Date(now).toISOString(), umami: null, website: null, privacy: null };
    try {
        const at = commandIndex(argv);
        const name = argv[at];
        if (pre.version && !pre.help) {
            if (argv.length !== (pre.json ? 2 : 1))
                throw usageError("UNKNOWN_OPTION", "--version only combines with --json");
            if (pre.json)
                json(successEnvelope({ ...head, command: "version" }, { text: versionLine(), supportedUmami: SUPPORTED_UMAMI }, []));
            else
                out(versionLine());
            return 0;
        }
        if (name === "help" || pre.help) {
            const topic = name === "help" ? commandName(argv.slice(at + 1)) : name;
            const c = topic ? commands.find((x) => x.name === topic) : undefined;
            if (topic && !c)
                throw usageError("UNKNOWN_COMMAND", `no command "${topic}"`, "umami-harness help lists them");
            const profile = c ? helpProfile(resolve(deps.cwd ?? process.cwd()), env) : null;
            const text = c ? commandHelp(c, profile) : generalHelp(commands);
            if (pre.json) {
                const data = c
                    ? { text, topic: c.name, synopsis: c.synopsis, profile, options: [...globalsFor(c.name), ...visibleOptions(c, profile)] }
                    : { text, topic: null, commands: commands.map(({ name, summary }) => ({ name, summary })) };
                json(successEnvelope({ ...head, command: "help" }, data, []));
            }
            else
                out(hint(text));
            return 0;
        }
        if (!name)
            throw usageError("UNKNOWN_COMMAND", "no command given", "umami-harness help lists them");
        const command = commands.find((c) => c.name === name);
        if (!command && PER_VISITOR.has(name.toLowerCase())) {
            throw new HarnessError({
                kind: "privacy_guard", code: "PER_VISITOR_REFUSED",
                message: `"${name}" is not offered, by design: umami-harness reads anonymous aggregates only (no sessions, visitors, users, raw events, replays or heatmaps)`,
                fix: "this is the answer, not a syntax error: traffic counts visitors and visits; pages, sources and events answer the aggregate questions",
            });
        }
        if (!command) {
            const near = closest(name, commands.map((c) => c.name));
            throw usageError("UNKNOWN_COMMAND", `unknown command "${name}"${near ? `; did you mean "${near}"?` : ""}`, "umami-harness help lists them");
        }
        head.command = command.name;
        const args = parseArgs([...argv.slice(0, at), ...argv.slice(at + 1)], command.name, command.options);
        if (args.positional.length > (command.maxPositionals ?? 0)) {
            throw usageError("UNKNOWN_OPTION", `unexpected argument "${args.positional[command.maxPositionals ?? 0]}" for ${command.name}`, `umami-harness help ${command.name}`);
        }
        const log = (line) => {
            if (pre.json)
                warnings.push({ code: line.startsWith("retry") ? "retry" : "note", message: clean(line) });
            else
                err(clean(line));
        };
        const cwd = resolve(deps.cwd ?? process.cwd());
        const timeoutMs = args.opts.timeout === undefined ? undefined : timeoutArg(args.opts.timeout);
        const base = {
            args, now, env, cwd, json: pre.json, fetch: deps.fetch, sleep: deps.sleep, log, commands, ...(timeoutMs !== undefined ? { timeoutMs } : {}),
            addSecrets: (...values) => void secrets.push(...values.filter((v) => typeof v === "string" && v.length > 0)),
            prompt: pre.json || args.flags.yes ? undefined : deps.prompt,
        };
        let result;
        if (command.needs === "none") {
            result = await command.run(base);
            if (result.head)
                Object.assign(head, result.head);
        }
        else if (command.needs === "config") {
            const loaded = loadConfig({ cwd, ...(args.opts.config ? { configPath: args.opts.config } : {}), env });
            configShown = loaded;
            const key = selectWebsite(loaded.config, args.opts.website);
            const w = loaded.config.websites[key];
            head.umami = { flavor: isCloud(loaded.config.instance) ? "cloud" : "self-hosted", baseUrl: baseUrlOf(loaded.config.instance), version: null };
            head.website = w ? { key, id: w.id } : null;
            head.privacy = privacyFlagOf(loaded, false);
            result = await command.run({ ...base, loaded });
        }
        else {
            harness = connect({
                env, log, cwd,
                ...(args.opts.config ? { configPath: args.opts.config } : {}), ...(args.opts.website ? { website: args.opts.website } : {}),
                ...(args.opts.dotenv ? { dotenvPath: args.opts.dotenv } : {}), ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(deps.now ? { now: deps.now } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}),
                ...(base.timeoutMs !== undefined ? { timeoutMs: base.timeoutMs } : {}),
            });
            configShown = harness.config;
            secrets.push(...secretsOf(harness));
            head.umami = { flavor: harness.instance.flavor, baseUrl: harness.instance.baseUrl, version: null };
            head.website = { key: harness.website.key, id: harness.website.id };
            head.privacy = harness.privacyFlag(false);
            if (harness.config.discovered === false && harness.profile !== "strict") {
                warnings.push({ code: "profile_from_explicit_config", message: `the privacy profile "${harness.profile}" comes from ${harness.config.display}, not the discovered config` });
            }
            // Before any request: an answer about events restricted to how visitors arrived joins events to acquisition.
            const filterGiven = FILTER_FLAGS.filter((f) => f in args.opts);
            if (filterGiven.length && EVENT_COMMANDS.includes(command.name) && (harness.profile === "strict" || command.name === "realtime")) {
                const opts = filterGiven.map((f) => `--${f}`).join(", ");
                throw new HarnessError({ kind: "privacy_guard", code: "EVENTS_WITH_ACQUISITION", message: `${command.name} restricted by ${opts} would join events to how visitors arrived`, fix: `read that audience's traffic with traffic, pages or sources (${opts} works there)` });
            }
            result = await command.run({ ...base, harness });
            // The version an answer came from, detected once it succeeded (status reports its own; a refusal sends nothing):
            // an agent comparing answers across an Umami upgrade can tell them apart. Never fails the command.
            if (result.version === undefined) {
                const v = await harness.umamiVersion();
                result = { ...result, version: v.source === "unknown" ? null : v };
            }
            secrets.push(...secretsOf(harness)); // a login may have added a token
        }
        if (head.umami && result.version !== undefined)
            head.umami = { ...head.umami, version: result.version ?? null };
        // An event command restricted by how visitors arrived (only a wider profile lets it through) used the unlock.
        const usedUnlock = EVENT_COMMANDS.includes(command.name) && FILTER_FLAGS.some((f) => f in args.opts);
        if (usedUnlock && result.affected === undefined) {
            const d = result.data;
            result = {
                ...result,
                affected: true,
                text: withFilterHead(renderFilter(d?.filter), result.text),
                warnings: [...(result.warnings ?? []), ...(d?.suppressed?.withheld ? [{ code: "small_counts_withheld", message: `${d.suppressed.withheld} count(s) withheld: ${d.suppressed.note}` }] : [])],
            };
        }
        if (harness)
            head.privacy = harness.privacyFlag(result.affected ?? false);
        const allWarnings = [...warnings, ...(result.warnings ?? [])];
        if (pre.json) {
            json(successEnvelope(head, result.data, allWarnings));
        }
        else {
            const lines = [result.text, ...(result.warnings ?? []).map((w) => `· ${w.message}`)];
            const profile = configShown?.config.privacy.profile ?? "strict";
            if (profile !== "strict" && configShown && command.needs !== "none") {
                lines.unshift(result.affected
                    ? `! privacy profile "${profile}" (${configShown.display}): this answer joins events to how visitors arrived`
                    : `· privacy profile "${profile}" is active (${configShown.display}); this answer does not use it`);
            }
            out(clean(lines.join("\n")));
            for (const w of warnings)
                if (w.code === "profile_from_explicit_config")
                    err(clean(`warning: ${w.message}`));
        }
        return result.exitCode ?? 0;
    }
    catch (e) {
        if (harness)
            secrets.push(...secretsOf(harness));
        let h = asHarnessError(e);
        if (harness && h.code === "WEBSITE_NOT_READABLE" && h.status === 401)
            h = await disambiguate401(harness, h);
        const policyRef = configShown?.config.privacy.policyRef;
        if (h.kind === "usage" && !h.fix)
            h.fix = head.command ? `umami-harness help ${head.command}` : "umami-harness help";
        if (pre.json)
            json(errorEnvelope(head, h, warnings, h.kind === "privacy_guard" ? policyRef : undefined));
        else
            err(clean(errorText(h, { policyRef, debug: env.UMAMI_HARNESS_DEBUG === "1" })));
        return EXIT_CODES[h.kind];
    }
}
/**
 * Umami answers 401 both for a refused credential and for a user who cannot view the website. One GET /api/me
 * tells which, so the error says what is actually wrong.
 */
async function disambiguate401(harness, h) {
    const site = `website "${harness.website.key}" (${harness.website.id})`;
    try {
        const me = await harness.whoami();
        return new HarnessError({
            kind: "auth", code: "WEBSITE_NOT_READABLE", status: 401,
            message: `${h.message}: the credential works (user "${me.username ?? "?"}"), but that user cannot view ${site}`,
            fix: `make the user a member of the team that owns the website (as the Umami admin: umami-harness provision agent), or check websites.${harness.website.key}.id in ${harness.config.display}`,
        });
    }
    catch (e) {
        if (!(e instanceof HarnessError) || e.code !== "CREDENTIAL_REFUSED")
            return h;
        return new HarnessError({
            kind: "auth", code: "CREDENTIAL_REFUSED", status: 401,
            message: `the credential is refused by ${harness.instance.baseUrl} (${h.message}, and GET /api/me → HTTP 401)`,
            fix: harness.credentialKind === "password"
                ? "the username or password is wrong, or the user was removed: check the variables the config names (credentials.usernameEnv / passwordEnv)"
                : `the key was revoked, mistyped, or belongs to another instance: put a working key in ${harness.config.config.credentials.apiKeyEnv} (environment or .env); umami-harness doctor checks it`,
        });
    }
}
