#!/usr/bin/env node
/**
 * Seed a disposable Umami lab (scripts/lab/compose.yml) with deterministic synthetic data, for recording test
 * fixtures and for the integration suite. NEVER point it at a real instance: it changes the admin password, creates
 * users, teams, websites, segments and an API key, and writes ~60 days of fake traffic.
 *
 *   node scripts/lab/seed.mjs --url http://127.0.0.1:3401 --out /tmp/lab-341.json [--now 2026-12-11T12:00:00Z]
 *
 * The --out file (keep it OUTSIDE the repository) receives the lab's credentials:
 *   { url, version, adminPassword, agentUsername, agentPassword, agentKey, websites: { shop, blog }, now }
 *
 * What it writes (SPEC §11.3):
 * - Websites "Lab Shop" (www.example.com, fixed id) and "Lab Blog"; a team "Lab agents" owning Lab Shop; a view-only
 *   user `lab-agent`, team-view-only in it, with an API key; the recorder on for Lab Shop.
 * - Saved segments: one applicable (a path), and one per refusal class (referrer, distinctId, a session property, a
 *   cohort).
 * - Traffic through POST /api/send with backdated `payload.timestamp` (60+ days), a desktop browser User-Agent and a
 *   distinct leftmost X-Forwarded-For per visitor: pageviews on www.example.com (most), localhost and
 *   preview.example.net (a few); 8 catalogue events, one known-uncatalogued, one legacy_*, one unknown; events with
 *   userId / email / utm_source properties; a personal-looking value in a value property; two identify() sessions
 *   with session data; journeys followed by many visits and one rare one; one pageview whose path holds an e-mail, and on the
 *   same day a dated slug, a long product slug and a long event name with digits (kept).
 *
 * The traffic is a pure function of --now (a seeded PRNG), so two runs on fresh labs give the same numbers.
 */

import { randomBytes } from "node:crypto";
import { chmodSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: { url: { type: "string" }, out: { type: "string" }, now: { type: "string" }, "admin-password": { type: "string" } },
});
if (!args.url || !args.out) {
  console.error("usage: seed.mjs --url http://127.0.0.1:PORT --out FILE [--now ISO]");
  process.exit(2);
}
const origin = new URL(args.url);
if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) || origin.protocol !== "http:" ||
    origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
  throw new Error("labs are local: use http://127.0.0.1:PORT from scripts/lab/compose.yml");
}
const BASE = origin.origin;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = args.now ? Date.parse(args.now) : Math.floor(Date.now() / HOUR) * HOUR;
if (!Number.isFinite(NOW)) throw new Error(`--now is not a date: ${args.now}`);

export const SHOP_ID = "11111111-2222-4333-8444-555555555555";
export const BLOG_ID = "22222222-3333-4444-8555-666666666666";
const AGENT = "lab-agent";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const UA_MOBILE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

/* ------------------------------------------------------------------ HTTP */

async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    redirect: "error",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}
async function ok(method, path, o) {
  const r = await call(method, path, o);
  if (r.status !== 200) throw new Error(`${method} ${path} → ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}

/* ------------------------------------------------------------------ setup */

const save = (o) => {
  writeFileSync(args.out, `${JSON.stringify(o, null, 2)}\n`, { mode: 0o600 });
  chmodSync(args.out, 0o600);
};

async function login(username, password) {
  const r = await call("POST", "/api/auth/login", { body: { username, password } });
  return r.status === 200 ? r.body.token : null;
}

async function setup() {
  const version = await detectVersion();
  // Admin: the seeded admin/umami, or the password a previous run set (re-running on a seeded lab is refused below).
  let adminPassword = args["admin-password"] ?? "umami";
  let admin = await login("admin", adminPassword);
  if (!admin) throw new Error("cannot log in as admin (already seeded? pass --admin-password, or recreate the lab)");
  const existing = await call("GET", `/api/websites/${SHOP_ID}`, { token: admin });
  if (existing.status === 200 && existing.body?.id) throw new Error("this lab is already seeded: recreate it (docker compose down -v)");
  const me = await ok("GET", "/api/me", { token: admin });
  if (me.user?.passwordChangeRequired || adminPassword === "umami") {
    // 3.5.x refuses to work until the seeded password is changed; 3.4.x is changed too (a lab is still a server).
    const next = `lab-admin-${randomBytes(9).toString("base64url")}`;
    const r = await ok("POST", "/api/me/password", { token: admin, body: { currentPassword: adminPassword, newPassword: next } });
    adminPassword = next;
    save({ url: BASE, version, adminPassword }); // kept at once: a later failure must not lose the admin password
    admin = r?.token ?? (await login("admin", adminPassword));
  }

  await ok("POST", "/api/websites", { token: admin, body: { id: SHOP_ID, name: "Lab Shop", domain: "www.example.com" } });
  await ok("POST", "/api/websites", { token: admin, body: { id: BLOG_ID, name: "Lab Blog", domain: "blog.example.org" } });

  const agentPassword = `lab-agent-${randomBytes(9).toString("base64url")}`;
  const agent = await ok("POST", "/api/users", { token: admin, body: { username: AGENT, password: agentPassword, role: "view-only" } });
  const created = await ok("POST", "/api/teams", { token: admin, body: { name: "Lab agents" } });
  const team = Array.isArray(created) ? created[0] : created;
  await ok("POST", `/api/teams/${team.id}/users`, { token: admin, body: { userId: agent.id, role: "team-view-only" } });
  await ok("POST", `/api/websites/${SHOP_ID}/transfer`, { token: admin, body: { teamId: team.id } });

  // The recorder on (replay + heatmaps): a privacy finding the harness must report.
  await ok("POST", `/api/websites/${SHOP_ID}`, { token: admin, body: { name: "Lab Shop", domain: "www.example.com", replayConfig: { replayEnabled: true, heatmapEnabled: true, sampleRate: 0.15 } } });

  // Saved segments: one the harness applies, one per refusal class.
  const seg = (name, type, parameters) => ok("POST", `/api/websites/${SHOP_ID}/segments`, { token: admin, body: { type, name, parameters } });
  await seg("Pricing readers", "segment", { filters: [{ name: "path", operator: "eq", value: "/pricing" }], match: "all" });
  await seg("France", "segment", { filters: [{ name: "country", operator: "eq", value: "FR" }] });
  await seg("From the search engine", "segment", { filters: [{ name: "referrer", operator: "c", value: "search.example" }] });
  await seg("One visitor", "segment", { filters: [{ name: "distinctId", operator: "eq", value: "lab-identified-1" }] });
  await seg("Paying plans", "segment", { filters: [], sessionPropertyFilters: [{ propertyName: "plan", dataType: 1, operator: "eq", value: "pro" }] });
  await seg("Signed up", "cohort", { filters: [], action: { type: "event", value: "signup_done" }, dateRange: "30day" });

  // The agent's API key (keys are created for the caller: log in as the agent).
  const agentToken = await login(AGENT, agentPassword);
  if (!agentToken) throw new Error("cannot log in as the agent");
  const key = await ok("POST", "/api/me/api-keys", { token: agentToken, body: { name: "lab-agent-key" } });
  if (!/^umami_[0-9A-Za-z]{32}$/.test(key?.key ?? "")) throw new Error("the API key answer has no key");

  return { version, admin, adminPassword, agentPassword, agentKey: key.key };
}

async function detectVersion() {
  const r = await fetch(`${BASE}/api/scripts/telemetry`, { redirect: "error" }).catch(() => null);
  const text = r?.ok ? await r.text() : "";
  return /[?&]v=(\d+\.\d+\.\d+)/.exec(text)?.[1] ?? null;
}

/* ------------------------------------------------------------------ traffic */

/** mulberry32: a small deterministic PRNG. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = prng(20261211);
const pick = (xs) => xs[Math.floor(rand() * xs.length)];

const COUNTRIES = ["FR", "DE", "US", "GB", "JP"];
const REFERRERS = [null, null, null, "https://search.example/q", "https://social.example/post/1", "https://news.example.org/article"];

/** One visitor: an address (TEST-NET-3, never local), a UA, a country. */
let visitorSeq = 0;
function visitor({ mobile = false } = {}) {
  visitorSeq++;
  return { ip: `203.0.${113 + Math.floor(visitorSeq / 250)}.${(visitorSeq % 250) + 1}, 198.51.100.7`, ua: mobile ? UA_MOBILE : UA, country: pick(COUNTRIES), n: visitorSeq };
}

let sent = 0;
async function send(v, t, payload, type = "event") {
  const body = { type, payload: { website: SHOP_ID, hostname: "www.example.com", language: "en-US", screen: "1920x1080", ...payload, timestamp: Math.floor(t / 1000) } };
  const r = await call("POST", "/api/send", { body, headers: { "user-agent": v.ua, "x-forwarded-for": v.ip, "cf-ipcountry": v.country } });
  if (r.status !== 200 || !r.body?.sessionId) throw new Error(`/api/send → ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
  sent++;
}
const view = (v, t, url, o = {}) => send(v, t, { url, title: url, ...o });
const event = (v, t, url, name, data, o = {}) => send(v, t, { url, name, ...(data ? { data } : {}), ...o });

/** A visit: hits one minute apart, inside one hour (Umami's visit = session + hour). */
async function visit(v, start, hits, o = {}) {
  let t = start;
  for (const h of hits) {
    if (h.name) await event(v, t, h.url, h.name, h.data, o);
    else await view(v, t, h.url, { ...(h.referrer ? { referrer: h.referrer } : {}), ...o });
    t += 60_000;
  }
}

/** A start time `daysAgo` days before NOW, on a whole hour, at minute 2 (so a visit stays in one hour). */
const at = (daysAgo, hour) => NOW - daysAgo * DAY - ((NOW / HOUR) % 24) * HOUR + hour * HOUR + 2 * 60_000;

async function traffic() {
  // 1. Common journeys, many visits each, spread over the last 56 days (both comparison windows).
  const JOURNEYS = [
    [{ url: "/" }, { url: "/pricing" }, { url: "/pricing", name: "pricing_view" }, { url: "/signup" }],
    [{ url: "/" }, { url: "/blog/hello" }, { url: "/blog/hello", name: "video_play", data: { section: "hero" } }],
    [{ url: "/pricing" }, { url: "/pricing", name: "plan_select", data: { plan: "pro", size: "m" } }, { url: "/checkout" }, { url: "/checkout", name: "checkout_start" }],
  ];
  for (let d = 1; d <= 56; d++) {
    const perDay = d <= 28 ? 3 : 2; // the recent window is busier than the previous one
    for (let i = 0; i < perDay; i++) {
      const v = visitor({ mobile: i === 2 });
      const j = JOURNEYS[(d + i) % JOURNEYS.length];
      const first = { ...j[0], referrer: pick(REFERRERS) ?? undefined };
      await visit(v, at(d, 8 + i), [first, ...j.slice(1)]);
    }
  }

  // 2. Conversions in the last 28 days: signup and checkout completions, newsletter, campaign landings.
  for (let d = 1; d <= 28; d += 2) {
    const v = visitor();
    await visit(v, at(d, 14), [
      { url: "/signup", referrer: "https://search.example/q" },
      { url: "/signup", name: "signup_click" },
      { url: "/signup", name: "signup_done", data: { plan: d % 4 === 1 ? "pro" : "free", source: d % 3 === 0 ? "newsletter" : "organic" } },
      { url: "/checkout", name: "checkout_done", data: { plan: "pro" } },
    ]);
    await visit(visitor(), at(d, 16), [{ url: "/?utm_source=newsletter&utm_medium=email&utm_campaign=winter" }, { url: "/", name: "newsletter_subscribe", data: { section: "footer" } }]);
  }

  // 3. Older traffic (57..65 days ago): the first event is more than 60 days back.
  for (let d = 57; d <= 65; d++) await visit(visitor(), at(d, 10), [{ url: "/" }, { url: "/about" }]);

  // 4. Events outside the catalogue: known (share_click), legacy (legacy_banner_click), unknown (mystery_event).
  for (let d = 2; d <= 20; d += 3) {
    const v = visitor();
    await visit(v, at(d, 18), [{ url: "/blog/hello" }, { url: "/blog/hello", name: "share_click", data: { section: "aside" } }, { url: "/", name: "legacy_banner_click" }]);
  }
  await visit(visitor(), at(3, 19), [{ url: "/", name: "mystery_event" }]);

  // 5. Privacy triggers: identifier and acquisition event properties, a personal-looking value in `source`.
  await visit(visitor(), at(4, 11), [{ url: "/signup", name: "signup_done", data: { plan: "free", source: "someone@example.com", userId: "u-123", email: "someone@example.com" } }]);
  await visit(visitor(), at(5, 11), [{ url: "/pricing", name: "pricing_view", data: { utm_source: "partner" } }]);

  // 6. Two identified sessions with session data (identify()).
  for (const [i, plan] of [[1, "pro"], [2, "free"]]) {
    const v = visitor();
    const t = at(6 + i, 12);
    await send(v, t, { url: "/", id: `lab-identified-${i}`, data: { plan, company: "Example Corp" } }, "identify");
    await visit(v, t + 60_000, [{ url: "/account" }, { url: "/account", name: "signup_click" }], { id: `lab-identified-${i}` });
  }

  // 7. A rare journey (fewer than 5 visits): withheld by the guard, only counted.
  for (let i = 0; i < 2; i++) await visit(visitor(), at(9 + i, 20), [{ url: "/careers" }, { url: "/careers/apply" }, { url: "/legal" }]);

  // 8. Non-production hostnames: localhost and a preview.
  for (let d = 1; d <= 6; d++) {
    await visit(visitor(), at(d, 21), [{ url: "/" }, { url: "/pricing" }], { hostname: d % 2 ? "localhost" : "preview.example.net" });
  }

  // 9. The second website: a little traffic of its own.
  for (let d = 1; d <= 10; d++) {
    const v = visitor();
    await send(v, at(d, 9), { website: BLOG_ID, hostname: "blog.example.org", url: "/", title: "Blog" });
  }

  // 10. Bounces (one-page visits) and returning visitors (several visits each), so visits > visitors and the
  //     bounce rate is neither 0 nor 1.
  for (let d = 1; d <= 50; d += 2) await visit(visitor(), at(d, 6), [{ url: d % 3 ? "/" : "/blog/hello", referrer: pick(REFERRERS) ?? undefined }]);
  for (let r = 0; r < 6; r++) {
    const v = visitor();
    for (const d of [2 + r, 9 + r, 16 + r]) await visit(v, at(d, 7), [{ url: "/" }, { url: "/docs" }]);
  }

  // 11. Recent hits: three visits in the last minutes. Without --now, of the REAL clock, so realtime (whose window is
  //     wall-clock time) shows them; never before today's UTC midnight, or a run just after midnight would put them in
  //     yesterday, the last day of the asserted 28-day windows. With --now, of --now: the seed stays a pure function
  //     of it (the fixtures are recorded that way), and realtime is empty.
  const recent = args.now ? NOW : Math.floor(Date.now() / 60_000) * 60_000;
  const today = Math.floor(recent / DAY) * DAY;
  for (let i = 0; i < 3; i++) await visit(visitor(), Math.max(today, recent - (10 - i * 3) * 60_000), [{ url: "/" }, { url: "/pricing" }]);

  // 12. A personal-looking URL path (an e-mail in it), 62 days back: outside the 28-day windows, inside the previous
  //     window of the --from/--to goldens. The guard withholds it in every answer (pages --from/--to on that day).
  await visit(PERSONAL_PATH_VISITOR, at(62, 13), [{ url: PERSONAL_PATH }]);

  // 13. Ordinary values the personal-value rule must keep (a dated slug, a long product slug, a long event name with
  //     digits), the same day, so they sit beside the withheld path (outside the 28-day windows).
  await visit(ORDINARY_VISITOR, at(62, 15), [{ url: ORDINARY_PATHS[0] }, { url: ORDINARY_PATHS[1] }, { url: ORDINARY_PATHS[1], name: ORDINARY_EVENT }]);
}

/** Item 12, also replayed on a running lab by hand (see CONTRIBUTING.md): a fixed visitor, no PRNG draw. */
export const PERSONAL_PATH = "/account/jane.doe@example.com/orders";
const PERSONAL_PATH_VISITOR = { ip: "203.0.120.250, 198.51.100.7", ua: UA, country: "FR", n: 0 };

/** Item 13: values that look nothing like a person's data, kept in every answer. */
export const ORDINARY_PATHS = ["/blog/2026-10-11-lab-notes", "/products/lab-widget-15-pro-max-256gb-black-titanium"];
export const ORDINARY_EVENT = "checkout_step_2_payment_complete";
const ORDINARY_VISITOR = { ip: "203.0.120.251, 198.51.100.8", ua: UA, country: "FR", n: 0 };

/* ------------------------------------------------------------------ verify */

async function verify(key) {
  const q = `startAt=${NOW - 28 * DAY}&endAt=${NOW}`;
  const stats = await ok("GET", `/api/websites/${SHOP_ID}/stats?${q}`, { token: key });
  const events = await ok("GET", `/api/websites/${SHOP_ID}/metrics?${q}&type=event`, { token: key });
  const pageviews = Number(stats.pageviews?.value ?? stats.pageviews ?? 0);
  if (!(pageviews > 0) || !Array.isArray(events) || events.length === 0) throw new Error(`the seed is not readable: ${JSON.stringify({ stats, events }).slice(0, 300)}`);
  return { pageviews, events: events.length };
}

const s = await setup();
await traffic();
const check = await verify(s.agentKey);
save({ url: BASE, version: s.version, adminPassword: s.adminPassword, agentUsername: AGENT, agentPassword: s.agentPassword, agentKey: s.agentKey, websites: { shop: SHOP_ID, blog: BLOG_ID }, now: new Date(NOW).toISOString() });
console.log(`seeded ${BASE} (Umami ${s.version ?? "version unknown"}): ${sent} hits sent; last 28 days: ${check.pageviews} pageviews, ${check.events} event names; credentials in ${args.out}`);
