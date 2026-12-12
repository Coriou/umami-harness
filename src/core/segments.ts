/**
 * Saved Umami segments (and cohorts), and the direct acquisition filters, turned into the filter parameters the
 * traffic endpoints take. Pure functions, no I/O.
 *
 * HOW A SEGMENT IS APPLIED. Umami 3.5 can apply a saved segment itself (`segment=<id>`: it reads the stored
 * filters and merges them in). The harness does NOT send `segment=<id>`: it translates the segment's filters into
 * the very parameters Umami derives from them (filtersArrayToObject: `referrer=eq.a`, a repeat as `referrer1=eq.b`,
 * plus `match`), so
 *   - the privacy guard sees every filter that leaves the process, never an opaque id whose definition could
 *     change between reading and applying it;
 *   - the hostname filter stays ANDed: with `segment=<id>` and a segment matching ANY of its filters, Umami would
 *     OR the hostname filter in with the segment's (every filter of a request is under the same `match`).
 * The SQL is the one the Umami UI runs for the segment, so the numbers are the UI's once the UI is filtered to
 * the same hostnames.
 *
 * PRIVACY. Aggregate traffic filtered by acquisition is fine (stats / pageviews / metrics only, never events). A
 * segment is refused when its definition uses an identity-like or event field (anything outside the profile's
 * segment fields: distinctId, city, region, query, event, tag…) or session properties; a cohort is never applied
 * (it selects visitors by an action they took).
 */

import { HarnessError, usageError } from "../errors.js";
import type { SanitizedSegment, SegmentFilter } from "../privacy/guard.js";
import { WITHHELD, refusePersonal } from "../privacy/personal.js";
import { SEGMENT_FIELDS } from "../privacy/profiles.js";

/** Umami's filter operators a segment filter may use here, with a label. */
export const OPERATORS: Readonly<Record<string, string>> = Object.freeze({
  eq: "is", neq: "is not", c: "contains", dnc: "does not contain", re: "matches", nre: "does not match",
});

/** Fields that carry a visitor's values, and the operators that match part of one: together, an oracle on withheld values. */
const PATTERN_FIELDS: readonly string[] = Object.freeze(["path", "title"]);
const PARTIAL_OPERATORS: readonly string[] = Object.freeze(["c", "dnc", "re", "nre"]);

/** Why each field a segment may carry is refused (the rest of the unknown ones get a generic reason). */
const REFUSED_FIELDS: Readonly<Record<string, string>> = Object.freeze({
  distinctId: "identified-user ids",
  city: "a location too fine to stay anonymous",
  region: "a location too fine to stay anonymous",
  query: "URL query strings, which can carry anything",
  event: "an event, which joined to how visitors arrived is conversion attribution",
  eventType: "an event type, which joined to how visitors arrived is conversion attribution",
  tag: "an event tag, which joined to how visitors arrived is conversion attribution",
});

/** The fields whose filters are per HIT and acquisition-shaped. */
const ACQUISITION_FIELDS = Object.freeze(["referrer", "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm"]);

/** What a referrer / UTM filter counts (Umami filters per hit, not per visit). */
export const PER_HIT_NOTE =
  "Umami matches referrer and UTM filters per hit, not per visit: only the hits that carry the referrer or UTM (normally a visit's landing hits) are selected, so visitors and visits stay right, views are the landing views, and bounce and duration under the filter come from those hits only (a tracker that copies the landing URL onto every hit selects whole visits instead)";

/** What a page filter counts (Umami filters per hit). */
export const PAGE_NOTE =
  "Umami matches a page filter per hit: visitors and visits are those with a hit on the page, views are its views, and bounce rate and visit duration come from those hits only";

/** What a page filter does to sources: each hit is credited to the source it carries. */
export const SOURCES_PAGE_NOTE =
  "each hit on the page is credited to the source it carries: a visit that reached the page from another page of the site counts as direct and has no referrer domain";

export const CLIENT_SIDE_NOTE =
  "the segment's filters are sent as Umami's own filter parameters (what Umami derives from the segment; the same SQL as the UI, which matches these numbers once filtered to the same hostnames), not as segment=<id>, so the privacy guard sees every filter and the hostname filter stays ANDed";

/** A one-line description of a filter: `referrer is example.org`. */
export const describeFilter = (f: SegmentFilter): string => `${f.name} ${OPERATORS[f.operator] ?? f.operator} ${f.value}`;

export interface Refusal {
  privacy: boolean;
  reason: string;
}

/**
 * Why a segment or cohort cannot be applied, or null when it can. `privacy: true` when the reason is privacy
 * (a privacy_guard refusal), false when it is merely unsupported (a usage error).
 */
export function refusalOf(s: SanitizedSegment | null | undefined, segmentFields: readonly string[] = SEGMENT_FIELDS): Refusal | null {
  const p = s?.parameters ?? { filters: [], sessionPropertyFilters: [] };
  // Privacy reasons first, whatever the type: a cohort filtering on distinctId is refused as privacy_guard too.
  if ((p.sessionPropertyFilters ?? []).length) {
    return { privacy: true, reason: `it filters on session properties (${p.sessionPropertyFilters.map((f) => f.propertyName).join(", ")}), which come from identify()` };
  }
  for (const f of p.filters ?? []) {
    if (!segmentFields.includes(f.name)) return { privacy: true, reason: `it filters on ${f.name}: ${REFUSED_FIELDS[f.name] ?? "a field this tool does not apply"}` };
    if (f.value === WITHHELD) return { privacy: true, reason: `its ${f.name} filter value looks personal (an e-mail, a phone number or a token): applying it could select one visitor` };
    if (PATTERN_FIELDS.includes(f.name) && PARTIAL_OPERATORS.includes(f.operator)) {
      return { privacy: true, reason: `its ${f.name} filter is a partial match (${OPERATORS[f.operator]}): a pattern on paths or titles can probe, one character at a time, a value the harness withholds` };
    }
  }
  if (s?.type === "cohort") {
    return p.action?.type === "event"
      ? { privacy: true, reason: `it is a cohort of visitors who fired the event "${p.action.value}": restricting traffic to it joins an event to the visitors' acquisition, which is conversion attribution` }
      : { privacy: false, reason: "it is a cohort (visitors selected by an action over a date range): this tool applies segments only" };
  }
  if (s?.type !== "segment") return { privacy: false, reason: `unknown type "${String(s?.type)}"` };
  for (const f of p.filters ?? []) {
    if (!(f.operator in OPERATORS)) return { privacy: false, reason: `its ${f.name} filter uses the operator "${f.operator}", which this tool does not apply` };
  }
  if (p.match && !["all", "any"].includes(p.match)) return { privacy: false, reason: `unknown match "${p.match}"` };
  if (!(p.filters ?? []).length) return { privacy: false, reason: "it has no filter" };
  return null;
}

/**
 * The segment `ref` (an id, or a name, case-insensitive) among the sanitised segments and cohorts, vetted.
 * Throws a usage error when it is missing or ambiguous, a privacy_guard error when its definition is refused.
 */
export function pickSegment(all: readonly SanitizedSegment[], ref: string, segmentFields: readonly string[] = SEGMENT_FIELDS, o: { searched?: boolean } = {}): SanitizedSegment {
  const want = String(ref).trim().toLowerCase();
  const byId = all.filter((s) => String(s.id).toLowerCase() === want);
  const hits = byId.length ? byId : all.filter((s) => String(s.name ?? "").trim().toLowerCase() === want);
  if (!hits.length) {
    const names = all.map((s) => `"${String(s.name)}" (${String(s.type)})`).join(", ");
    const known = o.searched ? (names ? `; names containing it: ${names}` : "") : names ? `; the website has ${names}` : "; the website has no saved segment";
    throw usageError("UNKNOWN_SEGMENT", `no saved segment named or with the id "${ref}"${known}`, "list them with umami-harness segments");
  }
  if (hits.length > 1) throw usageError("AMBIGUOUS_SEGMENT", `"${ref}" names ${hits.length} segments (${hits.map((s) => `${String(s.type)} ${String(s.id)}`).join(", ")}): pass the id`);
  const s = hits[0] as SanitizedSegment;
  const why = refusalOf(s, segmentFields);
  if (why?.privacy) {
    throw new HarnessError({ kind: "privacy_guard", code: "SEGMENT_REFUSED", message: `the ${String(s.type)} "${String(s.name)}" is not applied: ${why.reason}`, fix: "a refusal is the answer: segments on pages, referrers, UTM values and coarse audience fields apply (umami-harness segments)" });
  }
  if (why) throw usageError("SEGMENT_UNSUPPORTED", `the ${String(s.type)} "${String(s.name)}" is not applied: ${why.reason}`);
  return s;
}

const DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;
export type DirectFilter = Partial<Record<"referrer" | "utmSource" | "utmMedium" | "utmCampaign", string[] | string>>;
const UTM_VALUE = /^[\w.@+~-]{1,100}$/;

/**
 * The direct filters (`--referrer a.com,b.com`, `--utm-source x,y`) as segment-shaped filters: each one an equals
 * filter on a list (Umami reads `eq.a,b` as "is a or b").
 */
export function directFilters({ referrer, utmSource, utmMedium, utmCampaign }: DirectFilter = {}): SegmentFilter[] {
  const out: SegmentFilter[] = [];
  const list = (opt: string, raw: string[] | string, re: RegExp, what: string) => {
    const values = (Array.isArray(raw) ? raw : String(raw).split(",")).map((v) => v.trim()).filter(Boolean);
    for (const v of values) refusePersonal(`--${opt}`, v, "value", opt);
    const bad = values.find((v) => !re.test(v));
    if (!values.length || bad !== undefined) throw usageError("BAD_VALUE", `--${opt} takes ${what}, comma-separated${bad !== undefined ? ` (not one: "${bad}")` : ""}`);
    return values;
  };
  // Umami stores the referrer domain without a leading "www.", so www.example.org would match nothing.
  if (referrer !== undefined) out.push({ name: "referrer", operator: "eq", value: list("referrer", referrer, DOMAIN, "referrer domains (e.g. news.example.org,example.com)").map((d) => d.toLowerCase().replace(/^www\./, "")).join(",") });
  if (utmMedium !== undefined) out.push({ name: "utmMedium", operator: "eq", value: list("utm-medium", utmMedium, UTM_VALUE, "UTM medium values").join(",") });
  if (utmCampaign !== undefined) out.push({ name: "utmCampaign", operator: "eq", value: list("utm-campaign", utmCampaign, UTM_VALUE, "UTM campaign values").join(",") });
  if (utmSource !== undefined) out.push({ name: "utmSource", operator: "eq", value: list("utm-source", utmSource, UTM_VALUE, "UTM source values").join(",") });
  return out;
}

/** Umami's encoding of a filter list (filtersArrayToObject): `name=op.value`, a repeat as name1, name2… */
export function encodeFilters(filters: readonly SegmentFilter[]): Record<string, string> {
  const seen: Record<string, number> = {};
  const q: Record<string, string> = {};
  for (const f of filters) {
    const n = seen[f.name] ?? 0;
    if (n > 98) throw usageError("BAD_VALUE", `more than 99 ${f.name} filters`);
    q[n ? `${f.name}${n}` : f.name] = `${f.operator}.${f.value}`;
    seen[f.name] = n + 1;
  }
  return q;
}

export type Hosts = readonly string[] | "all";

export interface Scope {
  query: Record<string, string>;
  hostnames: Hosts | string;
  notes: string[];
  description: {
    segment?: { id: unknown; name: unknown; match: string; filters: SegmentFilter[] };
    direct?: SegmentFilter[];
    applied: string;
  };
}

/**
 * A filter value as Umami reads it: always with an operator prefix. Umami parses every filter value with
 * `^(eq|neq|s|ns|c|dnc|re|nre|t|f|gt|lt|gte|lte|bf|af)\.(.*)$`, so a bare value that happens to start with one of
 * those labels (`c.example.com`, `s.example.com`, `re.example.org`) would be read as an operator and its rest as
 * the value: silently wrong numbers, or an HTTP 500. `eq.a,b` reads as "is a or b".
 */
export const eqFilter = (values: readonly string[] | string): string => `eq.${typeof values === "string" ? values : values.join(",")}`;

/** The hostname filter parameter for a list of hostnames (none for "all" or an empty list). */
export const hostFilter = (hosts: Hosts): Record<string, string> => (hosts === "all" || !hosts.length ? {} : { hostname: eqFilter(hosts) });

/** The filter parameters for a traffic request (dates excluded), and how to label it. */
export function buildScope({ segment = null, direct = [], hosts }: { segment?: SanitizedSegment | null; direct?: SegmentFilter[]; hosts: Hosts }): Scope {
  let segFilters = segment ? segment.parameters.filters.map((f) => ({ name: f.name, operator: f.operator, value: f.value })) : [];
  let match = segment?.parameters?.match === "any" && segFilters.length > 1 ? "any" : "all";
  const notes: string[] = [];
  // "Any" of several equals filters on ONE field is an IN list: one filter, no match needed (the hostname stays ANDed).
  const first = segFilters[0];
  if (match === "any" && first && segFilters.every((f) => f.name === first.name && f.operator === "eq")) {
    segFilters = [{ name: first.name, operator: "eq", value: segFilters.map((f) => f.value).join(",") }];
    match = "all";
  }
  const filters = [...segFilters, ...direct];
  let hostnames: Hosts | string = hosts;
  let query: Record<string, string>;
  if (match === "any") {
    if (direct.length) throw usageError("CONFLICTING_OPTIONS", `the segment "${String(segment?.name)}" matches ANY of its filters across different fields, so it cannot be combined with --page / --referrer / --utm-source / --utm-medium / --utm-campaign (Umami would OR them in)`);
    // Umami puts every filter of a request under one match: a hostname filter would be ORed in, so none is sent.
    query = { ...encodeFilters(filters), match: "any" };
    hostnames = "all";
    notes.push("this segment matches ANY of its filters across different fields, which Umami cannot combine with the hostname filter (it would be ORed in): the counts cover all hostnames, as in the Umami UI");
  } else if (filters.some((f) => f.name === "hostname")) {
    query = encodeFilters(filters);
    hostnames = `the segment's hostname filter (${filters.filter((f) => f.name === "hostname").map((f) => f.value).join(" and ")})`;
  } else {
    query = { ...hostFilter(hosts), ...encodeFilters(filters) };
  }
  if (segment) notes.push(CLIENT_SIDE_NOTE);
  if (filters.some((f) => ACQUISITION_FIELDS.includes(f.name))) notes.push(PER_HIT_NOTE);
  if (filters.some((f) => f.name === "path")) notes.push(PAGE_NOTE);
  return {
    query,
    hostnames,
    notes,
    description: {
      ...(segment ? { segment: { id: segment.id, name: segment.name, match: segment.parameters.match ?? "all", filters: segment.parameters.filters } } : {}),
      ...(direct.length ? { direct } : {}),
      applied: filters.map(describeFilter).join(match === "any" ? " OR " : " AND "),
    },
  };
}
