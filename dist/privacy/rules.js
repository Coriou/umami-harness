/**
 * The request guard as data: an ordered list of rules, each with a stable id. `checkRequest` (guard.ts) runs the
 * rules of the active profile in order; the first that throws refuses the request. Every rule has reproductions in
 * test/guard/reproductions.ts, and a mutation test proves each rule is load-bearing: with the rule removed, at
 * least one of its reproductions gets through. A rule with a `backstop` is defense in depth (it exists for a
 * clearer refusal): its reproductions get through only when the backstop rules are removed too, and the test
 * proves exactly that.
 *
 * Pure functions, no I/O. Ported from the guard of the project this harness was extracted from, rule for rule.
 */
import { HarnessError } from "../errors.js";
import { docsUrl } from "../version.js";
import { looksPersonal, nameLooksPersonal } from "./personal.js";
import { EVENT_ACQUISITION_FILTERS } from "./profiles.js";
export const baseOf = (k) => k.replace(/\d+$/, "");
/** A refusal. Never retried, never worked around. */
export function refusal(rule, code, req, message, profile, fix) {
    const path = req.path.replace(/[?#].*$/, ""); // a message never carries a query string
    return new HarnessError({
        kind: "privacy_guard",
        code,
        rule,
        path,
        message: `${req.method} ${path}: ${message} (refused by the privacy guard, ${profile} profile)`,
        fix: fix ?? `a refusal is the answer: do not work around it; read what the harness offers instead (${docsUrl("docs/privacy.md", "guard-rules")})`,
    });
}
const ALL = Object.freeze(["strict", "attribution"]);
/** Umami's event-name column is varchar(50). */
export const EVENT_NAME_MAX = 50;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/**
 * An event name as Umami stores it: 1 to 50 characters, spaces, letter case and punctuation included
 * ("Signup button", "signup-click"). Refused: control characters, leading or trailing spaces, a comma (Umami reads
 * `a,b` in a filter as two values, and --steps separates steps with it), `?` or `#` (a query or a fragment), a URL,
 * a leading `/` (that reads as a path), and an e-mail address. Digits, dates and long names pass: the site chose them.
 */
export function isEventName(v) {
    return v.length >= 1 && v.length <= EVENT_NAME_MAX && v.trim() === v && !v.startsWith("/") && !CONTROL.test(v) && !/[,?#]/.test(v) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !nameLooksPersonal(v);
}
/** The characters of a literal site path: RFC 3986 path characters (unreserved, `%XX` except `%2A`, sub-delims except the comma and `*`, `:` and `@`). */
const LITERAL_PATH = /^\/(?:[A-Za-z0-9\-._~!$&'()+;=:@/]|%(?!2a)[0-9A-Fa-f]{2}){0,200}$/i;
/**
 * A site path as a step or a filter: `/`, then RFC 3986 path characters, at most 200. Never a query string, a
 * fragment or a comma. Umami's `*` wildcard is allowed ONLY as the whole first and/or last segment: `/blog/*`,
 * `/*`, a leading `*` segment (`*` + `/watches/x` matches every locale's page), or both. Umami 3.5 matches a `*`
 * anywhere (SQL LIKE), so a `*` inside a segment (`/account/jane.doe@example.c*`, `/account/*@example.com`) would
 * turn a goal or a funnel count into a character-by-character oracle on a value the personal-value rule withholds;
 * a whole-segment `*` cannot, as every literal segment is bounded by `/` or by the end of the value and is checked
 * like any other path. A middle `*` (`/fr/*` + `/pricing`) is refused on every version: Umami 3.4 honours `*` only
 * at the start or the end and would match it literally (a silent zero). Umami 3.4 also turns a leading or trailing
 * `*` into LIKE without escaping `_` and `%`, so a path with a `*` takes neither (a `_` would match any one
 * character). A path without a `*` is matched exactly and takes both.
 */
export const PATH_STEP = Object.freeze({
    test(v) {
        if (typeof v !== "string")
            return false;
        if (!v.includes("*"))
            return LITERAL_PATH.test(v);
        if (/[_%]/.test(v))
            return false;
        const segments = v.split("/");
        if (segments.length < 2 || (segments[0] !== "" && segments[0] !== "*"))
            return false;
        const last = segments.length - 1;
        if (segments.some((s, i) => s.includes("*") && (s !== "*" || (i !== 0 && i !== last))))
            return false;
        // The literal reading: the leading `*` stands for an empty first segment, the trailing one for one character.
        return LITERAL_PATH.test(segments.map((s, i) => (s === "*" ? (i === 0 ? "" : "x") : s)).join("/"));
    },
});
/** A path as Umami answers it (a journey step): a literal `*` is a character there, not a wildcard. */
const ANSWERED_PATH = /^\/(?:[A-Za-z0-9\-._~!$&'()*+;=:@/]|%[0-9A-Fa-f]{2}){0,200}$/;
/** A step: a site path or a custom event name. Never a query string, never a URL. */
export const STEP = Object.freeze({ path: PATH_STEP, event: { test: isEventName } });
export const isStep = (v) => STEP.path.test(v) || STEP.event.test(v);
/** A journey step as Umami answers it: a literal path or an event name. */
export const isAnsweredStep = (v) => ANSWERED_PATH.test(v) || STEP.event.test(v);
const FUNNEL_OPERATORS = Object.freeze(["eq", "neq", "c", "dnc"]);
const is = (re) => (req) => re.test(req.path);
const isMetrics = is(/\/metrics(\/expanded)?$/);
const isSegments = is(/\/websites\/[^/]+\/segments$/);
const isGoal = is(/\/goals\/stats$/);
const isFunnel = is(/\/funnels\/stats$/);
const isJourney = is(/\/journeys$/);
const isEventValues = is(/\/event-data\/values$/);
const isEventDataEvents = is(/\/event-data\/events$/);
const isAttribution = is(/^\/api\/websites\/[^/]+\/attribution$/);
const parseSteps = (q) => {
    try {
        return JSON.parse(String(q.steps ?? ""));
    }
    catch {
        return undefined;
    }
};
export const RULES = Object.freeze([
    {
        id: "plain-path",
        profiles: ALL,
        refuses: "anything but a plain /api/ path (query strings, fragments, `//`, dot segments, encoded dots or slashes)",
        backstop: ["endpoint-allowlist"],
        check(req, ctx) {
            if (!req.path.startsWith("/api/") || /[?#]|\/\/|\/\.\.?(\/|$)|%2e|%2f/i.test(req.path)) {
                throw refusal("plain-path", "ENDPOINT_REFUSED", req, "not a plain API path", ctx.profile.name);
            }
        },
    },
    {
        id: "refused-surface",
        profiles: ALL,
        refuses: "per-visitor and identifying surfaces (sessions, raw events, event and session data rows, replays, heatmaps, revenue, exports…), with the reason",
        backstop: ["endpoint-allowlist"],
        check(req, ctx) {
            for (const r of ctx.profile.refused) {
                if (r.pattern.test(req.path))
                    throw refusal("refused-surface", "ENDPOINT_REFUSED", req, `${r.reason}: never read by this tool`, ctx.profile.name);
            }
        },
    },
    {
        id: "endpoint-allowlist",
        profiles: ALL,
        refuses: "any method and path not on the profile's allow-list (default deny; every write)",
        check(req, ctx) {
            if (req.endpoint)
                return;
            throw refusal("endpoint-allowlist", "ENDPOINT_REFUSED", req, req.method === "GET" ? "not on the allow-list of aggregate endpoints" : "this tool is read-only (the login POST is the only write-shaped call)", ctx.profile.name);
        },
    },
    {
        id: "website-binding",
        profiles: ALL,
        refuses: "a website other than the selected one",
        check(req, ctx) {
            if (req.pathWebsiteId && req.pathWebsiteId.toLowerCase() !== ctx.websiteId.toLowerCase()) {
                throw refusal("website-binding", "ENDPOINT_REFUSED", req, `only the selected website (${ctx.websiteId}) may be read`, ctx.profile.name, "select another website with --website KEY (it must be in the config)");
            }
        },
    },
    {
        id: "scalar-params",
        profiles: ALL,
        refuses: "a query parameter whose value is not a string, number or boolean",
        check(req, ctx) {
            for (const [k, v] of Object.entries(req.query)) {
                if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") {
                    throw refusal("scalar-params", "PARAM_REFUSED", req, `query parameter "${k}" must be a scalar`, ctx.profile.name);
                }
            }
        },
    },
    {
        id: "personal-filter",
        profiles: ALL,
        refuses: "personal-looking page paths, acquisition and audience filters, goal and attribution conversions, funnel and journey steps",
        check(req, ctx) {
            const check = (v, name = false, context) => {
                if (name ? nameLooksPersonal(v) : looksPersonal(v, context)) {
                    throw refusal("personal-filter", "PERSONAL_VALUE", req, "the filter looks like personal data", ctx.profile.name);
                }
            };
            for (const [k, raw] of Object.entries(req.query)) {
                const base = baseOf(k);
                if (!ctx.profile.filterNames.includes(base))
                    continue;
                const value = String(raw).replace(/^(?:eq|neq|c|dnc|re|nre)\./, "");
                for (const part of value.split(","))
                    check(part, base === "hostname", base);
            }
            if (isGoal(req))
                check(req.query.value, req.query.type === "event");
            if (isAttribution(req))
                check(req.query.step, req.query.type === "event");
            if (isJourney(req)) {
                for (const v of [req.query.startStep, req.query.endStep])
                    check(v, !PATH_STEP.test(String(v)));
            }
            if (isFunnel(req)) {
                const steps = parseSteps(req.query);
                if (Array.isArray(steps))
                    for (const step of steps)
                        check(step?.value, step?.type === "event");
            }
        },
    },
    {
        id: "acquisition-on-events",
        profiles: ALL,
        refuses: "an acquisition key (referrer, channel, UTM…) on an event-scoped endpoint, or with type=event / an event filter (conversion attribution)",
        check(req, ctx) {
            const e = req.endpoint;
            if (!e)
                return;
            const acquisition = ctx.profile.acquisitionKeys.filter((k) => req.bases.has(k) || req.query.type === k);
            if (!acquisition.length)
                return;
            // attribution: the event-scoped endpoints it lists take referrer and the UTM source, medium and campaign only.
            if (ctx.profile.eventAcquisitionEndpoints.includes(e.path) && acquisition.every((k) => EVENT_ACQUISITION_FILTERS.includes(k) && req.query.type !== k))
                return;
            const eventScoped = req.bases.has("event") || req.query.type === "event";
            if (!e.acquisition || eventScoped) {
                const what = e.acquisition ? "events" : `${e.path.replace(":id", "<website>")} (its answer is about events or what identify() stored)`;
                throw refusal("acquisition-on-events", "EVENTS_WITH_ACQUISITION", req, `${what} combined with ${acquisition.join(", ")} is conversion attribution (an event joined to how visitors arrived)`, ctx.profile.name, "read that audience's traffic with traffic, pages or sources (acquisition filters work there)");
            }
        },
    },
    {
        id: "event-values-one-event",
        profiles: ALL,
        refuses: "event property values that are not for ONE named event",
        check(req, ctx) {
            if (!isEventValues(req))
                return;
            if (!req.query.eventName || !isEventName(String(req.query.eventName))) {
                throw refusal("event-values-one-event", "VALUES_NOT_ALLOWED", req, "property values are read for ONE named event only (eventName)", ctx.profile.name);
            }
        },
    },
    {
        id: "event-values-name-families",
        profiles: ALL,
        refuses: "the values of a property whose name reads as an identifier or as how the visitor arrived, whatever the config says",
        check(req, ctx) {
            if (!isEventValues(req))
                return;
            const prop = String(req.query.propertyName ?? "");
            if (ctx.names.isIdentifierLike(prop) || ctx.names.isAcquisitionLike(prop)) {
                throw refusal("event-values-name-families", "IDENTIFIER_NAME", req, `the values of "${prop}" are never read: the name reads as an identifier or as how the visitor arrived`, ctx.profile.name);
            }
        },
    },
    {
        id: "event-values-project-allowlist",
        profiles: ALL,
        refuses: "the values of a property that is not on the project's events.valueProperties",
        check(req, ctx) {
            if (!isEventValues(req))
                return;
            const prop = String(req.query.propertyName ?? "");
            if (!ctx.valueProperties.includes(prop)) {
                throw refusal("event-values-project-allowlist", "VALUES_NOT_ALLOWED", req, `the values of property "${prop}" are not on the project's allow-list (events.valueProperties)`, ctx.profile.name, "only the project owner may add a property to events.valueProperties in the config");
            }
        },
    },
    {
        id: "event-data-no-event",
        profiles: ALL,
        refuses: "event-data names asked for one event (with `event`, Umami answers property VALUES)",
        backstop: ["param-allowlist"],
        check(req, ctx) {
            if (isEventDataEvents(req) && "event" in req.query) {
                throw refusal("event-data-no-event", "PARAM_REFUSED", req, 'with an "event" parameter Umami answers property VALUES; property names are read unfiltered and narrowed locally', ctx.profile.name);
            }
        },
    },
    {
        id: "param-allowlist",
        profiles: ALL,
        refuses: "a query parameter the endpoint does not take (event, distinctId, city, region, segment, cohort… are never sent)",
        check(req, ctx) {
            const e = req.endpoint;
            if (!e)
                return;
            for (const k of Object.keys(req.query)) {
                if (k === "type" || baseOf(k) !== k)
                    continue; // `type`: type-scope; repeats: suffix-repeat
                if (!e.params.includes(k)) {
                    throw refusal("param-allowlist", "PARAM_REFUSED", req, `query parameter "${k}" is not allowed on this endpoint (allowed: ${e.params.join(", ") || "none"}); event, distinctId, city, region, segment and cohort filters are never sent`, ctx.profile.name);
                }
            }
        },
    },
    {
        id: "suffix-repeat",
        profiles: ALL,
        refuses: "a suffixed parameter (name1…name99) that is not a repeat of a filter the endpoint takes",
        check(req, ctx) {
            const e = req.endpoint;
            if (!e)
                return;
            for (const k of Object.keys(req.query)) {
                const base = baseOf(k);
                if (base === k)
                    continue;
                if (!(ctx.profile.filterNames.includes(base) && e.params.includes(base) && /^[A-Za-z]+[1-9]\d?$/.test(k))) {
                    throw refusal("suffix-repeat", "PARAM_REFUSED", req, `query parameter "${k}" is not allowed on this endpoint (a repeat is a filter name with 1 to 99)`, ctx.profile.name);
                }
            }
        },
    },
    {
        id: "match-enum",
        profiles: ALL,
        refuses: "match other than all or any",
        check(req, ctx) {
            if ("match" in req.query && !["all", "any"].includes(String(req.query.match))) {
                throw refusal("match-enum", "PARAM_REFUSED", req, "match must be all or any", ctx.profile.name);
            }
        },
    },
    {
        id: "segments-type",
        profiles: ALL,
        refuses: "a segments listing without type=segment or type=cohort",
        check(req, ctx) {
            if (isSegments(req) && !["segment", "cohort"].includes(String(req.query.type))) {
                throw refusal("segments-type", "PARAM_REFUSED", req, "the segments listing needs type=segment or type=cohort", ctx.profile.name);
            }
        },
    },
    {
        id: "type-scope",
        profiles: ALL,
        refuses: "`type` on an endpoint that does not take it",
        check(req, ctx) {
            if ("type" in req.query && req.endpoint && !req.endpoint.params.includes("type")) {
                throw refusal("type-scope", "PARAM_REFUSED", req, '"type" applies to the metrics, segments and goal endpoints only', ctx.profile.name);
            }
        },
    },
    {
        id: "goal-shape",
        profiles: ALL,
        refuses: "a goal that is not one site path (`*` only as the whole first or last segment: `*/pricing`, `/blog/*`) or one event name",
        check(req, ctx) {
            if (!isGoal(req))
                return;
            const t = String(req.query.type);
            if (t !== "path" && t !== "event")
                throw refusal("goal-shape", "PARAM_REFUSED", req, "a goal is a path or an event (type=path|event)", ctx.profile.name);
            if (!STEP[t].test(String(req.query.value ?? "")))
                throw refusal("goal-shape", "PARAM_REFUSED", req, "a goal's value is a site path or an event name, nothing else", ctx.profile.name);
        },
    },
    {
        id: "funnel-shape",
        profiles: ALL,
        refuses: "a funnel that is not 2 to 8 path or event steps within a 1 to 10080 minute window",
        check(req, ctx) {
            if (!isFunnel(req))
                return;
            const r = (m) => refusal("funnel-shape", "PARAM_REFUSED", req, m, ctx.profile.name);
            const steps = parseSteps(req.query);
            if (steps === undefined)
                throw r("funnel steps must be a JSON array");
            if (!Array.isArray(steps) || steps.length < 2 || steps.length > 8)
                throw r("a funnel has 2 to 8 steps");
            for (const s of steps) {
                if (!s || typeof s !== "object" || Object.keys(s).some((k) => !["type", "value", "filters"].includes(k)))
                    throw r("a funnel step is { type, value, filters? }");
                const step = s;
                if ((step.type !== "path" && step.type !== "event") || !STEP[step.type].test(String(step.value ?? "")))
                    throw r("a funnel step is a site path or an event name");
            }
            const w = Number(req.query.window);
            if (!Number.isInteger(w) || w < 1 || w > 10080)
                throw r("the funnel window is 1 to 10080 minutes");
        },
    },
    {
        id: "funnel-filter-properties",
        profiles: ALL,
        refuses: "funnel property filters other than up to 3 short, non-personal values of allowed, non-identifying properties on event steps",
        check(req, ctx) {
            if (!isFunnel(req))
                return;
            const steps = parseSteps(req.query);
            if (!Array.isArray(steps))
                return;
            const r = (m, code = "PARAM_REFUSED") => refusal("funnel-filter-properties", code, req, m, ctx.profile.name);
            for (const s of steps) {
                if (!s || typeof s !== "object" || s.filters === undefined)
                    continue;
                if (s.type !== "event" || !Array.isArray(s.filters) || s.filters.length > 3)
                    throw r("property filters go on an event step only, at most 3");
                for (const f of s.filters) {
                    if (!f || typeof f !== "object" || Object.keys(f).some((k) => !["property", "operator", "value"].includes(k)))
                        throw r("a property filter is { property, operator, value }");
                    const { property, operator, value } = f;
                    const prop = String(property ?? "");
                    if (ctx.names.isIdentifierLike(prop) || ctx.names.isAcquisitionLike(prop))
                        throw r(`"${prop}" reads as an identifier or as how the visitor arrived; never a funnel filter`, "IDENTIFIER_NAME");
                    if (!ctx.valueProperties.includes(prop))
                        throw r(`property "${prop}" is not on the project's allow-list (events.valueProperties)`, "VALUES_NOT_ALLOWED");
                    if (!FUNNEL_OPERATORS.includes(String(operator)))
                        throw r(`operator ${String(operator)} is not one of ${FUNNEL_OPERATORS.join(", ")}`);
                    if (typeof value !== "string" || value.length > 100 || looksPersonal(value))
                        throw r("a property filter's value is a short UI value, never personal-looking");
                }
            }
        },
    },
    {
        id: "journey-shape",
        profiles: ALL,
        refuses: "journeys of other than 2 to 7 steps, or a start/end that is not a site path or an event name",
        check(req, ctx) {
            if (!isJourney(req))
                return;
            const n = Number(req.query.steps);
            if (!Number.isInteger(n) || n < 2 || n > 7)
                throw refusal("journey-shape", "PARAM_REFUSED", req, "a journey has 2 to 7 steps", ctx.profile.name);
            for (const k of ["startStep", "endStep"]) {
                if (k in req.query && !isStep(String(req.query[k])))
                    throw refusal("journey-shape", "PARAM_REFUSED", req, `${k} is a site path or an event name`, ctx.profile.name);
            }
        },
    },
    {
        id: "metric-type",
        profiles: ALL,
        refuses: "a metrics request without a type, or with a type that is not an offered breakdown (city, region, query, fullPath, screen, tag, title…)",
        check(req, ctx) {
            if (!isMetrics(req))
                return;
            const t = req.query.type;
            if (!t)
                throw refusal("metric-type", "PARAM_REFUSED", req, "a metrics request needs a type", ctx.profile.name);
            if (t === "distinctId")
                return; // distinct-id-count-only
            if (!ctx.profile.metricTypes.includes(String(t))) {
                throw refusal("metric-type", "PARAM_REFUSED", req, `type=${String(t)} is not an offered breakdown (offered: ${ctx.profile.metricTypes.join(", ")}); city, region and distinctId never are`, ctx.profile.name);
            }
        },
    },
    {
        id: "distinct-id-count-only",
        profiles: ALL,
        refuses: "identified-user ids (type=distinctId) listed or broken down: only the privacy check counts them",
        check(req, ctx) {
            if (!isMetrics(req) || req.query.type !== "distinctId")
                return;
            const extra = Object.keys(req.query).filter((k) => !["type", "startAt", "endAt", "limit"].includes(k));
            if (!ctx.countIdentified || /expanded$/.test(req.path) || extra.length) {
                throw refusal("distinct-id-count-only", "PARAM_REFUSED", req, "type=distinctId (identified-user ids) may only be COUNTED, by the privacy check, never listed or broken down", ctx.profile.name);
            }
        },
    },
    {
        id: "count-identified-scope",
        profiles: ALL,
        refuses: "the identified-session count capability on any request but metrics type=distinctId",
        check(req, ctx) {
            if (ctx.countIdentified && !(isMetrics(req) && req.query.type === "distinctId")) {
                throw refusal("count-identified-scope", "PARAM_REFUSED", req, "the identified-session count is a metrics type=distinctId request only", ctx.profile.name);
            }
        },
    },
    {
        id: "attribution-shape",
        profiles: Object.freeze(["attribution"]),
        refuses: "an attribution report that is not one conversion (a site path or an event name) under the first-click or last-click model",
        check(req, ctx) {
            if (!isAttribution(req))
                return;
            const r = (m) => refusal("attribution-shape", "PARAM_REFUSED", req, m, ctx.profile.name);
            if (!["first-click", "last-click"].includes(String(req.query.model)))
                throw r("the attribution model is first-click or last-click");
            const t = String(req.query.type);
            if (t !== "path" && t !== "event")
                throw r("an attribution conversion is a path or an event (type=path|event)");
            if (!STEP[t].test(String(req.query.step ?? "")))
                throw r("an attribution conversion (step) is a site path or an event name, nothing else");
        },
    },
]);
