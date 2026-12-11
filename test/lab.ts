/**
 * Recorded lab fixtures. `test/fixtures/lab-<version>.json` holds REAL response bodies recorded from local Docker labs
 * (scripts/lab: compose.yml, seed.mjs, record.mjs) seeded with synthetic traffic only, recorded through the CLI
 * itself (every request the commands make), with the bearer token /api/me echoes replaced by a sentinel. Never the
 * network.
 *
 * A request is looked up by `fixtureKey`: method, path (website id normalised), the query without its dates, and
 * the date range as hours before the recording's `now` (so "the last 28 days" replays at any time).
 */

import { readFileSync } from "node:fs";
import { response } from "./helpers.js";

/** The lab's Lab Shop website id (scripts/lab/seed.mjs creates it with this id). */
export const LAB_WEBSITE = "11111111-2222-4333-8444-555555555555";
export const ME_TOKEN_SENTINEL = "SENTINEL-ECHOED-BEARER-0123456789";

export interface LabResponse {
  status: number;
  body: unknown;
}
export interface Lab {
  version: string;
  recordedAt?: string;
  now: number;
  responses: Record<string, LabResponse>;
}

/** The lookup key of a request. */
export function fixtureKey(method: string, url: string, now: number, websiteId: string = LAB_WEBSITE): string {
  const u = new URL(url);
  const q = new URLSearchParams(u.search);
  const start = q.get("startAt");
  const end = q.get("endAt");
  q.delete("startAt");
  q.delete("endAt");
  const rest = [...q.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const range = start ? ` [${Math.round((now - Number(start)) / 3_600_000)}h..${Math.round((now - Number(end)) / 3_600_000)}h]` : "";
  return `${method} ${u.pathname.split(websiteId).join(":id")}${rest ? `?${rest}` : ""}${range}`;
}

/** A recorded lab: { version, now, responses: { key: { status, body } } }. */
export const loadLab = (version: string): Lab => JSON.parse(readFileSync(new URL(`./fixtures/lab-${version}.json`, import.meta.url), "utf8")) as Lab;

export interface LabCall {
  key: string;
  url: string;
  init: RequestInit;
}

/**
 * A fetch that answers from a recorded lab and records every call. An unrecorded request throws, so a test can
 * never pass on a request the lab never answered. The lab's paths are self-hosted (`/api/…`).
 */
export function labFetch(lab: Lab, { override = {}, websiteId = LAB_WEBSITE }: { override?: Record<string, LabResponse>; websiteId?: string } = {}): { fetch: typeof fetch; calls: LabCall[] } {
  const calls: LabCall[] = [];
  const fetchImpl = async (url: string | URL, init: RequestInit = {}) => {
    const key = fixtureKey(init.method ?? "GET", String(url), lab.now, websiteId);
    calls.push({ key, url: String(url), init });
    const r = override[key] ?? lab.responses[key];
    if (!r) throw new Error(`no lab response recorded for ${key}`);
    return response(r.status, r.body);
  };
  return { fetch: fetchImpl as typeof fetch, calls };
}

export interface EventDataPoint {
  t: number;
  eventName: string;
  propertyName: string;
}

/**
 * /event-data/events as Umami answers it (getEventDataEvents, 3.4.1 and 3.5.1): the distinct (event, property, type)
 * groups whose data falls in [startAt, endAt] (both inclusive), ordered by event name then property name, and CUT at
 * 500 rows (`limit 500`).
 * @returns null for any other request
 */
export function eventDataAnswer(points: readonly EventDataPoint[], cap = 500): (url: string) => LabResponse | null {
  return (url) => {
    const u = new URL(url);
    if (!u.pathname.endsWith("/event-data/events")) return null;
    const [from, to] = [Number(u.searchParams.get("startAt")), Number(u.searchParams.get("endAt"))];
    const groups = new Map<string, { eventName: string; propertyName: string; dataType: number; total: number }>();
    for (const p of points) {
      if (p.t < from || p.t > to) continue;
      const k = `${p.eventName}\u0000${p.propertyName}`;
      groups.set(k, { eventName: p.eventName, propertyName: p.propertyName, dataType: 1, total: (groups.get(k)?.total ?? 0) + 1 });
    }
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    const rows = [...groups.values()].sort((a, b) => cmp(a.eventName, b.eventName) || cmp(a.propertyName, b.propertyName));
    return { status: 200, body: rows.slice(0, cap) };
  };
}

/** A fetch answering /event-data/events from `answer` (eventDataAnswer) and everything else from `inner`. */
export function withEventData(inner: typeof fetch, answer: (url: string) => LabResponse | null): typeof fetch {
  return (async (url: string | URL, init: RequestInit = {}) => {
    const r = answer(String(url));
    return r ? response(r.status, r.body) : inner(url, init);
  }) as typeof fetch;
}
