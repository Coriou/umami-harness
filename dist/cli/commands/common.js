/** Options and checks shared by the read commands. */
import { HarnessError, usageError } from "../../errors.js";
import { looksPersonal, nameLooksPersonal } from "../../privacy/personal.js";
import { resolvePeriod } from "../../core/period.js";
import { MAX_DAYS } from "../../privacy/profiles.js";
import { STEP } from "../../privacy/rules.js";
import { caveatsFor } from "../../core/harness.js";
import { intOpt } from "../args.js";
export const PERIOD_OPTIONS = Object.freeze([
    { name: "days", kind: "value", value: "N", help: `the last N days to now, compared with the N days before (default: the website's defaultDays; max ${MAX_DAYS})` },
    { name: "from", kind: "value", value: "YYYY-MM-DD", help: "first calendar day (website timezone), with --to" },
    { name: "to", kind: "value", value: "YYYY-MM-DD", help: "last calendar day, inclusive, at most today" },
]);
export const FILTER_OPTIONS = Object.freeze([
    { name: "segment", kind: "value", value: "NAME|ID", help: "a segment saved in the Umami UI (umami-harness segments lists them)" },
    { name: "referrer", kind: "value", value: "DOMAIN[,DOMAIN]", help: "only visitors from these referrer domains" },
    { name: "utm-source", kind: "value", value: "VALUE[,VALUE]", help: "only visitors with these UTM sources" },
]);
export const ALL_HOSTS = { name: "all-hosts", kind: "boolean", help: "count every hostname, not only the configured ones" };
/** The period of a command's arguments, or the website default. */
export function periodArg(args, h, now, defaultDays) {
    const days = args.opts.days === undefined ? null : intOpt(args.opts, "days", defaultDays, { max: MAX_DAYS });
    return resolvePeriod({ days, from: args.opts.from ?? null, to: args.opts.to ?? null, now, tz: h.website.timezone, defaultDays });
}
export const explicitPeriod = (args) => ["days", "from", "to"].some((k) => k in args.opts);
export const hostsArg = (args) => (args.flags["all-hosts"] ? "all" : "production");
export function filterArg(args) {
    // A referrer or UTM value sent to one recipient selects that visitor: refused on every command, like a page or a step.
    for (const k of ["referrer", "utm-source"])
        for (const v of (args.opts[k] ?? "").split(","))
            refusePersonal(`--${k}`, v);
    const f = {
        ...(args.opts.segment !== undefined ? { segment: args.opts.segment } : {}),
        ...(args.opts.referrer !== undefined ? { referrer: args.opts.referrer } : {}),
        ...(args.opts["utm-source"] !== undefined ? { utmSource: args.opts["utm-source"] } : {}),
    };
    return Object.keys(f).length ? f : undefined;
}
export const isAnyStep = (v) => STEP.path.test(v) || STEP.event.test(v);
export const isPathStep = (v) => STEP.path.test(v);
export const isEventStep = (v) => STEP.event.test(v);
/** Warnings every period answer may carry: the website's dated caveats, and no hostname filter. */
export function standardWarnings(h, command, data, o = {}) {
    const out = [];
    const d = data;
    const w = h.config.config.websites[h.website.key];
    if (d?.period?.current?.end && d.period.previous?.start) {
        out.push(...caveatsFor(w, command, { current: { startAt: 0, endAt: Date.parse(d.period.current.end) }, previous: { startAt: Date.parse(d.period.previous.start) } }));
    }
    if (!o.allHosts && !h.website.hostnames.length && d?.hostnames === "all") {
        out.push({ code: "no_hostname_filter", message: `no hostnames are configured for website "${h.website.key}", so every hostname counts (localhost and previews too): set websites.${h.website.key}.hostnames` });
    }
    return out;
}
/**
 * A flag value that reads as one person's data (an e-mail address, a phone number, a long id) is a privacy refusal,
 * exit 5, like every other one; the value is not echoed. `name`: an event name, which the site chose, so only an
 * e-mail address or a phone number is refused (a digit, a date, a long number or a long name is ordinary naming).
 */
export function refusePersonal(flag, value, kind = "value") {
    if (value === undefined || !(kind === "name" ? nameLooksPersonal : looksPersonal)(value))
        return;
    throw new HarnessError({
        kind: "privacy_guard", code: "PERSONAL_VALUE",
        message: `${flag} looks like personal data (an e-mail address, a phone number or a long identifier): umami-harness never asks Umami about one person`,
        fix: "this is the answer, not a syntax error: ask about a page or an event name instead",
    });
}
export const exclusive = (args, a, b) => {
    if ((a in args.opts || args.flags[a]) && (b in args.opts || args.flags[b]))
        throw usageError("CONFLICTING_OPTIONS", `--${a} and --${b} are exclusive`);
};
