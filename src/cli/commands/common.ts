/** Options and checks shared by the read commands. */

import { usageError } from "../../errors.js";
import { refusePersonal } from "../../privacy/personal.js";
export { refusePersonal };
import { resolvePeriod, type Compare, type ResolvedPeriod } from "../../core/period.js";
import type { Filter, Harness, HostChoice } from "../../core/harness.js";
import { MAX_DAYS } from "../../privacy/profiles.js";
import { STEP } from "../../privacy/rules.js";
import { caveatsFor } from "../../core/harness.js";
import { intOpt, type OptionSpec, type ParsedArgs } from "../args.js";
import type { Warning } from "../envelope.js";
import type { WebsiteConfig } from "../../config/types.js";

export const PERIOD_OPTIONS: readonly OptionSpec[] = Object.freeze([
  { name: "days", kind: "value", value: "N", help: `the last N days to now, compared with the N days before (default: the website's defaultDays; max ${MAX_DAYS})` },
  { name: "from", kind: "value", value: "YYYY-MM-DD", help: "first calendar day (website timezone), with --to" },
  { name: "to", kind: "value", value: "YYYY-MM-DD", help: "last calendar day, inclusive, at most today" },
  { name: "week", kind: "value", value: "last|this|YYYY-Www", help: "an ISO week, Monday to Sunday (the current one runs to now)" },
  { name: "month", kind: "value", value: "last|this|YYYY-MM", help: "a calendar month (the current one runs to now)" },
]);
/** On the reports that compare with a previous period. */
export const COMPARE_OPTION: OptionSpec = { name: "compare", kind: "value", value: "previous|year", help: "compare with the span just before (default) or the same days a year earlier (52 weeks for --week: after a 53-week year, not the same week number)" };
export const FILTER_OPTIONS: readonly OptionSpec[] = Object.freeze([
  { name: "segment", kind: "value", value: "NAME|ID", help: "a segment saved in the Umami UI (umami-harness segments lists them)" },
  { name: "referrer", kind: "value", value: "DOMAIN[,DOMAIN]", help: "only hits from these referrer domains" },
  { name: "utm-medium", kind: "value", value: "VALUE[,VALUE]", help: "only hits with these UTM media" },
  { name: "utm-campaign", kind: "value", value: "VALUE[,VALUE]", help: "only hits with these UTM campaigns" },
  { name: "utm-source", kind: "value", value: "VALUE[,VALUE]", help: "only hits with these UTM sources" },
]);
/** The filters on a report joined to conversions: accepted under the attribution profile only. */
export const ACQUISITION_OPTIONS: readonly OptionSpec[] = Object.freeze(FILTER_OPTIONS.map((o) => ({ ...o, profiles: ["attribution"] as const })));
/** Filters a command always refuses (exit 5 rather than an unknown option): parsed, never listed. */
export const REFUSED_FILTER_OPTIONS: readonly OptionSpec[] = Object.freeze(FILTER_OPTIONS.map((o) => ({ ...o, hidden: true })));
export const PAGE_OPTION: OptionSpec = { name: "page", kind: "value", value: "PATH", help: "only hits on this page (one site path, matched exactly)" };
export const ALL_HOSTS: OptionSpec = { name: "all-hosts", kind: "boolean", help: "count every hostname, not only the configured ones" };

/** The period of a command's arguments, or the website default. */
export function periodArg(args: ParsedArgs, h: Harness, now: number, defaultDays: number): ResolvedPeriod {
  const o = args.opts;
  const days = o.days === undefined ? null : intOpt(o, "days", defaultDays, { max: MAX_DAYS });
  return resolvePeriod({
    days, from: o.from ?? null, to: o.to ?? null, week: o.week ?? null, month: o.month ?? null, compare: (o.compare ?? null) as Compare | null,
    now, tz: h.website.timezone, defaultDays,
  });
}
export const explicitPeriod = (args: ParsedArgs): boolean => ["days", "from", "to", "week", "month"].some((k) => k in args.opts);
/** --compare on a form of a command that has no previous period. */
export const noCompare = (args: ParsedArgs, form: string): void => {
  if (args.opts.compare !== undefined) throw usageError("OPTION_NOT_APPLICABLE", `--compare does not apply to ${form}: it has no previous period`);
};

export const hostsArg = (args: ParsedArgs): HostChoice => (args.flags["all-hosts"] ? "all" : "production");

export function filterArg(args: ParsedArgs): Filter | undefined {
  // A referrer or UTM value sent to one recipient selects that visitor: refused on every command, like a page or a step.
  for (const { name } of FILTER_OPTIONS) for (const v of (args.opts[name] ?? "").split(",")) {
    if (name !== "segment") refusePersonal(`--${name}`, v.trim(), "value", name);
  }
  const f: Filter = {
    ...(args.opts.segment !== undefined ? { segment: args.opts.segment } : {}),
    ...(args.opts.referrer !== undefined ? { referrer: args.opts.referrer } : {}),
    ...(args.opts["utm-campaign"] !== undefined ? { utmCampaign: args.opts["utm-campaign"] } : {}),
    ...(args.opts["utm-medium"] !== undefined ? { utmMedium: args.opts["utm-medium"] } : {}),
    ...(args.opts["utm-source"] !== undefined ? { utmSource: args.opts["utm-source"] } : {}),
  };
  return Object.keys(f).length ? f : undefined;
}

export const isAnyStep = (v: string): boolean => STEP.path.test(v) || STEP.event.test(v);
export const isPathStep = (v: string): boolean => STEP.path.test(v);
export const isEventStep = (v: string): boolean => STEP.event.test(v);

/** Warnings every period answer may carry: the website's dated caveats, and no hostname filter. */
export function standardWarnings(h: Harness, command: string, data: unknown, o: { allHosts?: boolean } = {}): Warning[] {
  const out: Warning[] = [];
  const d = data as { period?: { current?: { end?: string }; previous?: { start?: string } }; hostnames?: unknown } | null;
  const w = h.config.config.websites[h.website.key] as WebsiteConfig;
  if (d?.period?.current?.end && d.period.previous?.start) {
    out.push(...caveatsFor(w, command, { current: { startAt: 0, endAt: Date.parse(d.period.current.end) }, previous: { startAt: Date.parse(d.period.previous.start) } }));
  }
  if (!o.allHosts && !h.website.hostnames.length && d?.hostnames === "all") {
    out.push({ code: "no_hostname_filter", message: `no hostnames are configured for website "${h.website.key}", so every hostname counts (localhost and previews too): set websites.${h.website.key}.hostnames` });
  }
  return out;
}

export const exclusive = (args: ParsedArgs, a: string, b: string): void => {
  if ((a in args.opts || args.flags[a]) && (b in args.opts || args.flags[b])) throw usageError("CONFLICTING_OPTIONS", `--${a} and --${b} are exclusive`);
};
