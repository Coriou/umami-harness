/** Check the fields used for decisions before sanitising. An error object under
 * HTTP 200 must never turn into an empty audit, a zero count or a "new" event.
 * PostgreSQL returns some aggregate numbers as decimal strings. */
import { ATTRIBUTION_DIMENSIONS } from "../privacy/guard.js";

type Row = Record<string, unknown>;
const record = (v: unknown): v is Row => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown) => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v))) && Number.isSafeInteger(Number(v)) && Number(v) >= 0;
const counts = (v: unknown, ...keys: string[]) => record(v) && keys.every((k) => count(v[k]));
const rows = (v: unknown, valid: (r: Row) => boolean) => Array.isArray(v) && v.every((r) => record(r) && valid(r));
const dimension = (v: unknown) => v === null || typeof v === "string" || typeof v === "number";
const point = (r: Row) => dimension(r.x) && count(r.y);

export function validAggregate(path: string, body: unknown): boolean {
  if (path.startsWith("/api/realtime/")) return record(body) && counts(body.totals, "views", "visitors", "events", "countries");
  const sub = path.replace(/^\/api\/websites\/[^/]+/, "");
  switch (sub) {
    case "/stats": return counts(body, "pageviews", "visits", "visitors", "bounces", "totaltime");
    case "/active": return counts(body, "visitors");
    case "/recorder": return record(body) && typeof body.enabled === "boolean";
    case "/metrics": return rows(body, point);
    case "/metrics/expanded": return rows(body, (r) => dimension(r.name) && counts(r, "visitors", "visits", "pageviews"));
    case "/pageviews": return record(body) && rows(body.pageviews, point) && rows(body.sessions, point);
    case "/events/series": return rows(body, (r) => point(r) && typeof r.t === "string");
    case "/event-data/events": return rows(body, (r) => typeof r.eventName === "string" && typeof r.propertyName === "string" && count(r.total));
    case "/session-data/properties": return rows(body, (r) => typeof r.propertyName === "string" && count(r.total));
    case "/event-data/values": return rows(body, (r) => (dimension(r.value) || typeof r.value === "boolean") && count(r.total));
    case "/goals/stats": return counts(body, "num", "total");
    case "/funnels/stats": return rows(body, (r) => counts(r, "visitors", "dropped"));
    case "/journeys": return rows(body, (r) => count(r.count) && (Array.isArray(r.items) || "e1" in r));
    case "/attribution": return record(body) && counts(body.total, "visitors", "visits", "pageviews") &&
      ATTRIBUTION_DIMENSIONS.every((key) => rows(body[key], (r) => dimension(r.name) && count(r.value)));
    default: return true; // Metadata, listings, version detection and login have their own checks.
  }
}
