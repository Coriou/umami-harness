/** Report objects → text. Pure. The JSON shapes are the report objects themselves (docs/json-output.md). */

import { describeFilter } from "../core/segments.js";
import type {
  AttributionData, EventPropertiesData, EventSeriesData, Occurrences, EventsByPageData, EventsData, EventValuesData, FilterInfo, Finding, FunnelData, FunnelStep, GoalData,
  JourneysData, OrderedFunnelData, PagesData, PrivacyData, RealtimeData, SegmentsData, SourcesData, StatusData, TrafficData, TrafficMetrics,
} from "./build.js";
import { PAGE_KINDS, TRAFFIC_MEANING, withHint } from "./build.js";
import { fewOf, fmtCount, fmtDuration, fmtPct, fmtPoints, hostsLabel, table } from "./format.js";

const METRIC_LABEL: Readonly<Record<keyof TrafficMetrics, string>> = {
  visitors: "visitors", visits: "visits", views: "views", bounceRate: "bounce rate", avgVisitSeconds: "avg visit", viewsPerVisit: "views/visit",
};
/** A metric's value; "-" where it is undefined (a rate over no visits). */
const fmtMetric = (k: keyof TrafficMetrics, v: number | null): string =>
  v === null ? "-" : k === "bounceRate" ? `${(v * 100).toFixed(1)}%` : k === "avgVisitSeconds" ? fmtDuration(v) : k === "viewsPerVisit" ? v.toFixed(2) : String(v);

export function renderTraffic(t: TrafficData, o: { tz?: string } = {}): string {
  const rows: string[][] = [["", "period", "previous", "change"]];
  for (const [k, m] of Object.entries(t.metrics) as [keyof TrafficMetrics, TrafficData["metrics"][keyof TrafficMetrics]][]) {
    const delta = k === "bounceRate" ? (m.delta === null ? "-" : fmtPoints(m.delta)) : m.current === null || m.previous === null ? "-" : fmtPct(m.pct, m.current);
    rows.push([METRIC_LABEL[k], fmtMetric(k, m.current), fmtMetric(k, m.previous), delta]);
  }
  const out = [`Traffic, ${t.period.label} (${hostsLabel(t.hostnames)})`, table(rows)];
  if (t.series && t.unit && t.unit !== "day") {
    const unit = t.unit;
    out.push("", `By ${unit === "week" ? "ISO week (from Monday)" : "month"}${o.tz ? ` (${o.tz})` : ""}:`, table([[unit, "days", "visitors", "visits", "views"], ...t.series.map((d) => [d.partial ? `${d.date} (partial)` : d.date, String(d.days ?? ""), String(d.visitors), String(d.visits ?? ""), String(d.views)])]));
    if (t.series.some((d) => d.partial)) out.push(`· (partial): the period covers only part of that ${unit} (days: its days in the period)`);
  } else if (t.series) {
    const partial = new Set(t.partialDays ?? []);
    out.push("", `By day${o.tz ? ` (${o.tz})` : ""}:`, table([["date", "views", "visitors"], ...t.series.map((d) => [partial.has(d.date) ? `${d.date} (partial)` : d.date, String(d.views), String(d.visitors)])]));
    if (partial.size) out.push("· (partial): the period covers only part of that day");
  }
  out.push("", `· ${t.meaning ?? TRAFFIC_MEANING}`);
  return out.join("\n");
}

export function renderPages(p: PagesData): string {
  if (!p.rows.length) return `${PAGE_KINDS[p.kind]}, ${p.period.label} (${hostsLabel(p.hostnames)}): none`;
  return [
    `Top ${PAGE_KINDS[p.kind]}, ${p.period.label} (${hostsLabel(p.hostnames)})`,
    table([["page", "visitors", "visits", "views"], ...p.rows.map((r) => [r.path, String(r.visitors), String(r.visits), String(r.views)])]),
    `· ${p.meaning}`,
  ].join("\n");
}

export function renderSources(s: SourcesData): string {
  const out = [`Sources and audience, ${s.period.label} (${hostsLabel(s.hostnames)})`];
  for (const b of s.breakdowns) {
    out.push("", `${b.label}:`);
    out.push(b.rows.length ? table([["", "visitors", "previous", "change"], ...b.rows.map((r) => [r.value, String(r.current), String(r.previous), fmtPct(r.pct, r.current)])]) : "  none");
  }
  out.push("", `· ${s.meaning}`);
  return out.join("\n");
}

export function renderEvents(e: EventsData, o: { fixHint?: string } = {}): string {
  const out = [`Events${e.page ? ` on ${e.page}` : ""}, ${e.period.label} (${hostsLabel(e.hostnames)}); ${e.meaning}`];
  const few = fewOf(e);
  const fired = e.events.filter((x) => x.current !== 0 || x.previous !== 0);
  out.push(fired.length ? table([["event", "period", "previous", "change", ""], ...fired.map((x) => [x.name, fmtCount(x.current, few), fmtCount(x.previous, few), x.current === null || x.previous === null ? "-" : fmtPct(x.pct, x.current), x.status === "catalogue" || e.catalogue === "none" ? "" : x.status])]) : "no events");
  const u = e.uncatalogued;
  if (e.catalogue === "none") {
    out.push("", "Never fired: not checked (no event catalogue is configured: events.catalogue in umami-harness.config.json)");
  } else {
    out.push("", `Never fired in the period (${e.neverFired.length} catalogue event(s)): ${e.neverFired.map((n) => (n.previous !== 0 ? `${n.name} (${fmtCount(n.previous, few)} before)` : n.name)).join(", ") || "none"}`);
    if (u.unknown.length) {
      out.push(`! Unknown uncatalogued: ${u.unknown.map((x) => `${x.name} (${fmtCount(x.count, few)})`).join(", ")}`, `    fix: ${withHint("add it to the event catalogue, or to events.known in umami-harness.config.json with a reason, or remove the call", o.fixHint)}`);
    }
  }
  if (u.legacy.length) out.push(`· Legacy, not in the catalogue: ${u.legacy.map((x) => `${x.name} (${fmtCount(x.count, few)})`).join(", ")}`);
  if (u.known.length) out.push(`· Known, not in the catalogue: ${u.known.map((x) => `${x.name} (${fmtCount(x.count, few)})`).join(", ")}`);
  return out.join("\n");
}

/** "signup_click: 16 occurrences in the period, 0 in the previous one": first, so "no data" never reads as "did not fire". */
const occurrencesLine = (event: string, o: Occurrences): string =>
  o.current === null ? `${event}: occurrences unknown` : `${event}: ${o.current} occurrence${o.current === 1 ? "" : "s"} in the period, ${o.previous ?? "?"} in the previous one`;
const noData = (o: Occurrences): string => (o.current === 0 ? "none: the event did not fire in the period" : "none: the event fired without data");

export function renderEventProperties(p: EventPropertiesData): string {
  return [
    `Properties of ${p.event}, ${p.period.label} (${hostsLabel(p.hostnames)})`,
    occurrencesLine(p.event, p.occurrences),
    p.properties.length ? table([["property", "type", "count"], ...p.properties.map((x) => [x.name, x.type, String(x.count)])]) : noData(p.occurrences),
    `· ${p.meaning}`,
  ].join("\n");
}

/** A series total: withheld when it would give a withheld cell back; then at least the cells shown ("7+"). */
const seriesTotal = (e: EventSeriesData["events"][number], few: string): string => {
  if (e.total !== null) return String(e.total);
  const known = e.counts.reduce<number>((x, y) => x + (y ?? 0), 0);
  return known ? `${known}+` : few;
};

/** Text: one column per day up to 14 days, else per 7-day block from the period's first day (the last may be shorter). */
export function renderEventSeries(s: EventSeriesData): string {
  if (s.buckets) {
    const head = `Events per ${s.unit === "week" ? "ISO week" : "month"}, ${s.period.label} (${hostsLabel(s.hostnames)}${s.page ? `, page ${s.page}` : ""}); ${s.meaning}`;
    if (!s.events.length) return [head, "no events"].join("\n");
    const few = fewOf(s);
    const partial = new Set(s.partialBuckets ?? []);
    const out = [head, table([["event", "total", ...s.buckets.map((b) => (partial.has(b) ? `${b} (partial)` : b))], ...s.events.map((e) => [e.name, seriesTotal(e, few), ...e.counts.map((c) => fmtCount(c, few))])])];
    out.push(`· each column is the ${s.unit} from its date${s.unit === "week" ? " (a Monday)" : ""}`);
    if (partial.size) out.push(`· (partial): the period covers only part of that ${s.unit}`);
    if (s.partialDays.length) out.push(`· partial day(s): ${s.partialDays.join(", ")} (the period covers only part of it)`);
    return out.join("\n");
  }
  const out = [`Events per day${s.days.length > 14 ? " (7-day columns)" : ""}, ${s.period.label} (${hostsLabel(s.hostnames)}${s.page ? `, page ${s.page}` : ""}); ${s.meaning}`];
  if (!s.events.length) return [...out, "no events"].join("\n");
  const size = s.days.length > 14 ? 7 : 1;
  const blocks: [number, number][] = [];
  for (let i = 0; i < s.days.length; i += size) blocks.push([i, Math.min(i + size, s.days.length)]);
  const head = ["event", "total", ...blocks.map(([a]) => (s.days[a] ?? "").slice(5))];
  const few = fewOf(s);
  const block = (cs: (number | null)[]): string => {
    if (cs.length === 1) return fmtCount(cs[0], few);
    const known = cs.reduce<number>((x, y) => x + (y ?? 0), 0);
    return cs.some((c) => c === null) ? `${known}+` : String(known);
  };
  const rows = s.events.map((e) => [e.name, seriesTotal(e, few), ...blocks.map(([a, b]) => block(e.counts.slice(a, b)))]);
  out.push(table([head, ...rows]));
  if (size > 1) out.push("· each column is the 7 days from its date (MM-DD); --json has every day");
  if (s.partialDays?.length) out.push(`· partial day(s): ${s.partialDays.join(", ")} (the period covers only part of it)`);
  return out.join("\n");
}

export function renderEventsByPage(r: EventsByPageData): string {
  const out = [`Events per page, ${r.period.label} (${hostsLabel(r.hostnames)}); ${r.meaning}`];
  for (const p of r.pages) {
    out.push("", `${p.path}  (${p.visitors} visitors)`);
    out.push(p.events.length ? table(p.events.map((e) => [`  ${e.name}`, String(e.count)])) : "  no custom events");
  }
  return out.join("\n");
}

export function renderEventValues(r: EventValuesData): string {
  const out = [`Property values of ${r.event}, ${r.period.label} (${hostsLabel(r.hostnames)})`, occurrencesLine(r.event, r.occurrences)];
  if (!r.properties.length) out.push(noData(r.occurrences));
  for (const p of r.properties) {
    out.push("", `${p.name}  (${p.count} sent)`);
    if (p.values) out.push(p.values.length ? table(p.values.map((v) => [`  ${v.value === "" ? "(empty)" : v.value}`, String(v.count)])) : "  no values");
    else out.push(`  values withheld: ${p.withheld}`);
  }
  out.push("", `· ${r.meaning}`);
  return out.join("\n");
}

export function renderFunnel(f: FunnelData): string {
  const few = fewOf(f);
  const row = (s: FunnelStep) => [s.label, fmtCount(s.current, few), s.ofFirst === null ? "-" : `${s.ofFirst}%`, fmtCount(s.previous, few), s.current === null || s.previous === null ? "-" : fmtPct(s.pct, s.current)];
  return [
    `Funnel ${f.name} (aggregate), ${f.period.label} (${hostsLabel(f.hostnames)})`,
    table([["step", "period", "of step 1", "previous", "change"], ...f.steps.map(row), ...f.side.map((s) => row({ ...s, label: `(side) ${s.label}` }))]),
    `· ${f.note}`,
  ].join("\n");
}

export function renderOrderedFunnel(f: OrderedFunnelData): string {
  return [
    `Ordered funnel${f.name ? ` ${f.name}` : ""}, ${f.period.label} (${hostsLabel(f.hostnames)}), window ${f.windowMinutes} min`,
    table([["step", "sessions", "of step 1", "dropped"], ...f.steps.map((s) => [s.label, fmtCount(s.sessions, fewOf(f)), s.ofFirst === null ? "-" : `${s.ofFirst}%`, s.droppedFromPrevious === null ? (f.steps.indexOf(s) ? fewOf(f) : "-") : String(s.droppedFromPrevious)])]),
    `· ${f.meaning}`,
  ].join("\n");
}

export function renderGoal(g: GoalData): string {
  return [
    `Goal ${g.goal.type}:${g.goal.value}, ${g.period.label} (${hostsLabel(g.hostnames)})`,
    table([
      ["", "period", "previous", "change"],
      ["sessions reaching it", fmtCount(g.reached.current, fewOf(g)), fmtCount(g.reached.previous, fewOf(g)), g.reached.pct === null && (g.reached.current === null || g.reached.previous === null) ? "-" : fmtPct(g.reached.pct, g.reached.current)],
      ["all sessions", fmtCount(g.sessions.current, fewOf(g)), fmtCount(g.sessions.previous, fewOf(g)), g.sessions.pct === null && (g.sessions.current === null || g.sessions.previous === null) ? "-" : fmtPct(g.sessions.pct, g.sessions.current)],
      ["rate", g.rate.current === null ? "-" : `${g.rate.current.toFixed(1)}%`, g.rate.previous === null ? "-" : `${g.rate.previous.toFixed(1)}%`, g.rate.current === null || g.rate.previous === null ? "" : fmtPoints((g.rate.current - g.rate.previous) / 100)],
    ]),
    `· ${g.meaning}`,
  ].join("\n");
}

export function renderJourneys(j: JourneysData): string {
  const out = [`Journeys (first ${j.steps} hits${j.startStep ? `, from ${j.startStep}` : ""}${j.endStep ? `, ending at ${j.endStep}` : ""}), ${j.period.label} (${hostsLabel(j.hostnames)})`];
  if (!j.journeys.length) out.push("none at or above the threshold");
  else out.push(table([["visits", "sequence"], ...j.journeys.map((r) => [fmtCount(r.count, fewOf(j)), r.items.filter((x) => x !== null).join(" → ")])]));
  out.push(`withheld: ${j.withheld.journeys} rarer sequence(s), ${j.withheld.visits === null ? `fewer than ${Math.max(j.minVisits, (j as { suppressed?: { minCount: number } }).suppressed?.minCount ?? 0)}` : j.withheld.visits} visit(s)`, `· ${j.meaning}`);
  return out.join("\n");
}

export function renderRealtime(r: RealtimeData): string {
  const t = r.last30Minutes.totals;
  const list = (xs: { value: string; count: number }[]) => xs.map((x) => `${x.value} (${x.count})`).join(", ") || "-";
  return [
    `Active visitors, last 5 minutes: ${r.activeVisitors.count} (${r.activeVisitors.scope})`,
    `Last 30 minutes (${hostsLabel(r.hostnames)}): ${t.views} views, ${t.visitors} visitors, ${t.events} events, ${t.countries} countries`,
    `  pages (events, incl. custom): ${list(r.last30Minutes.topUrls)}`,
    `  referrers (events, incl. custom): ${list(r.last30Minutes.topReferrers)}`,
  ].join("\n");
}

export const renderFindings = (findings: readonly Finding[], { infoFixes = false } = {}): string[] =>
  findings.flatMap((f) => [`${f.severity === "attention" ? "!" : "·"} ${f.message}`, ...((f.severity === "attention" || infoFixes) && f.suggestion ? [`    fix: ${f.suggestion}`] : [])]);

/** "sees at least N website(s)" or "sees UNKNOWN website(s) (…)"; least privilege only when the listing proves it (doctor's rule). */
export function visibilityText(websites: StatusData["websites"]): string {
  if (websites.leastPrivilege) return `sees ${websites.atLeast} website(s), none beyond the configured ones (a complete listing on Umami 3.5+): least privilege established for websites`;
  const how = websites.listed ? `at least ${websites.atLeast} website(s)` : `UNKNOWN website(s) (at least ${websites.atLeast})`;
  return `sees ${how}; least privilege NOT established by this listing: run \`umami-harness provision check\``;
}

const VERSION_SOURCE: Record<string, string> = { telemetry: "from the telemetry script", probe: "probed: telemetry is off", flavor: "Umami Cloud", unknown: "not detected" };

export function renderStatus(s: StatusData): string {
  const w = s.website;
  const v = s.instance.version;
  return [
    `Umami ${s.instance.baseUrl}${v ? ` (version ${v.value}, ${VERSION_SOURCE[v.source] ?? v.source})` : ""}: heartbeat ${s.instance.heartbeat ? "ok" : "FAILED"}`,
    `credential: ${s.credential.kind}, user "${s.credential.username}", role ${s.credential.role}${s.credential.isAdmin ? " (admin)" : ""}; ${visibilityText(s.websites)}`,
    w.readable
      ? `website ${w.key} (${w.id}): data ${w.firstEvent?.slice(0, 10) ?? "-"} → ${w.lastEvent?.replace("T", " ").slice(0, 16) ?? "-"} UTC (${w.hoursSinceLastEvent ?? "-"} h ago)${w.productionViewsLast24h === null ? "" : `; ${w.productionViewsLast24h} production view(s) in 24 h`}`
      : `website ${w.key} (${w.id}): NOT readable with this credential`,
    ...renderFindings(s.findings),
  ].join("\n");
}

export function renderPrivacy(p: PrivacyData): string {
  const att = p.findings.filter((f) => f.severity === "attention").length;
  return [
    `Privacy checks, ${p.period.label} (all hostnames): ${att ? `${att} need attention` : "ok"}${p.complete === false ? " (INCOMPLETE)" : ""}`,
    `  identified users: ${p.checks.identifiedUsers.count}; session properties: ${p.checks.sessionProperties.length}; identifier-like event properties: ${p.checks.identifierEventProperties.length}; acquisition event properties: ${p.checks.acquisitionEventProperties.length}; recorder: ${p.checks.recorderEnabled ? "ENABLED" : "off"}`,
    ...renderFindings(p.findings, { infoFixes: true }),
  ].join("\n");
}

/** A count that may be withheld (null): "<min". */
const small = (v: number | null, min: number): string => (v === null ? `<${min}` : String(v));

const sessionFilterText = (f: { propertyName: string; operator: string; value: string }): string => describeFilter({ name: f.propertyName, operator: f.operator, value: f.value });

export function renderSegments(r: SegmentsData): string {
  if (!r.segments.length) return "Saved segments and cohorts: none (create one in the Umami UI → Segments)";
  const out = [`Saved segments and cohorts (${r.segments.length})`];
  for (const s of r.segments) {
    const join = s.match === "any" ? " OR " : " AND ";
    out.push("", `${s.type} "${s.name}"  ${s.id}${s.updatedAt ? `  (updated ${String(s.updatedAt).slice(0, 10)})` : ""}`);
    if (s.filters.length) out.push(`  filters: ${s.filters.map(describeFilter).join(join)}`);
    if (s.sessionPropertyFilters.length) out.push(`  session properties: ${s.sessionPropertyFilters.map(sessionFilterText).join(join)}`);
    if (s.action) {
      const a = s.action as { type: string; value: string };
      out.push(`  action: ${a.type} ${a.value}${s.dateRange ? `, ${String(s.dateRange)}` : ""}`);
    }
    out.push(s.applicable ? `  applied by: --segment "${s.name}" on traffic, pages, sources` : `  NOT applied (${s.refusedBy}): ${s.refused}`);
  }
  out.push("", `· ${r.meaning}`);
  return out.join("\n");
}

/** The lines that head a filtered traffic answer (null when unfiltered). */
export function renderFilter(filter: FilterInfo | undefined): string | null {
  if (!filter) return null;
  const head = filter.segment ? `Segment "${String(filter.segment.name)}" (${String(filter.segment.id)})` : "Filtered";
  return [`${head}: ${filter.applied}`, ...filter.notes.map((n) => `· ${n}`)].join("\n");
}

export function renderAttribution(a: AttributionData): string {
  const out = [
    `Attribution of ${a.conversion.type}:${a.conversion.value} (${a.model}), ${a.period.label} (${hostsLabel(a.hostnames)})`,
    `conversions: ${small(a.total.occurrences, a.minCount)} ${a.conversion.type === "path" ? "pageview(s)" : "occurrence(s)"}, ${small(a.total.visitors, a.minCount)} session(s), ${small(a.total.visits, a.minCount)} visit(s)`,
  ];
  for (const d of a.dimensions) {
    out.push("", `${d.label}:`);
    out.push(d.rows.length ? table([["", "sessions"], ...d.rows.map((r) => [`  ${r.name}`, small(r.sessions, a.minCount)])]) : "  none");
  }
  out.push("", `· ${a.meaning}`);
  return out.join("\n");
}
