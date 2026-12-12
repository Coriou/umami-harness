/**
 * The personal-value rule against two corpora: values a real site sends that must pass through (dated slugs, long
 * product slugs, SKUs, versioned paths, locale paths, event names with digits, loopback and preview hostnames), and
 * values that identify a person or a credential and must be withheld (e-mail addresses, phone numbers, long opaque
 * tokens, hashes and ids). Both lists are checked in both directions, so a rule that is too wide or too narrow fails.
 */
import { describe, expect, it } from "vitest";
import { looksPersonal, nameLooksPersonal } from "../../src/privacy/personal.js";
import { sanitizeResponse } from "../../src/privacy/guard.js";

/** Paths, titles, referrers, query strings and UTM values a site really has: never withheld. */
export const LEGITIMATE = [
  "/",
  "/pricing",
  "/blog/2026-12-11-hello",
  "/events/2026-12-11",
  "/news/2026.12.11",
  "/archive/11-12-2026",
  "/2026/12/11/hello-world",
  "/release-notes/2026-12-11T10:30:00Z",
  "/blog/top-10-watches-of-2026-ranked",
  "/blog/my-very-long-post-title-about-2026",
  "/products/iphone-15-pro-max-256gb-black-titanium",
  "/products/iphone-15-pro-max-256gb-black",
  "/shop/sku/WH-1000XM5-BLK",
  "/p/SKU-AB12CD34EF56",
  "/size-guide/38-40",
  "/docs/v2.10.15/getting-started",
  "/docs/api/v1/reference",
  "/docs/api_authentication_guide",
  "/docs/Getting-Started-With-OAuth2-In-2026",
  "/checkout_step_2_payment_complete",
  "/fr-fr/produits/montre-automatique-42mm",
  "/en-GB/collections/summer-2026",
  "/de/",
  "/@types/node",
  "/search?q=watch&page=2",
  "/books/978-3-16-148410-0",
  "Summer sale 2026 | Example Store",
  "newsletter_2026-12-11",
  "1920x1080",
  "127.0.0.1",
  "192.168.1.20",
  "192.168.100.200.nip.io",
  "localhost:3000",
  "http://127.0.0.1:3000/pricing",
  "my-app-git-feature-checkout-v2-acme-team.vercel.app",
  "my-app-a1b2c3d4e-acme-team.vercel.app",
  "deploy-preview-1234--mysite.netlify.app",
  "pr-1234.preview.example.com",
  "news.example.org",
];

/** Event names a developer chose: never withheld (only an e-mail address is). */
export const EVENT_NAMES = ["checkout_step_2_payment_complete", "signup_click", "Signup button", "pricing-view-2026-12-11", "ab_test_variant_b_20261211", "v2.10.15_upgrade_shown", "step_10_of_12_done", "experiment_5d41402abc4b2a76_seen", "order 1234567890 placed"];

/** Values that identify a person or carry a credential: always withheld. */
export const PERSONAL = [
  "jane.doe@example.com",
  "/account/jane.doe@example.com/orders",
  "/unsubscribe?email=jane%40example.com",
  "Invoice for jane.doe@example.co.uk",
  "/u/+33 6 12 34 56 78",
  "+33612345678",
  "/call/06 12 34 56 78",
  "/u/0612345678",
  "(555) 123-4567",
  "/contact/555-123-4567",
  "+1-555-123-4567",
  "tel:+4930123456",
  "/reset/9f8e7d6c5b4a39281706f5e4d3c2b1a0",
  "/verify/5d41402abc4b2a76b9719d911017c592",
  "/u/123e4567-e89b-12d3-a456-426614174000",
  "/account/orders/5678901234567",
  "/magic?token=x7Kp2QmZ9rT4vW8yB3nL",
  "/login/callback?code=4/0AeanS0ZcXk1Jr9vQm2Tt8pLw6yHbN3fGd",
  "/s/eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
  "/checkout/cs_test_a1B2c3D4e5F6g7H8i9J0kLmNoPqRsT",
  "/invite/k3j4h5g6f2m9n8b7v6c5x4z1",
];

describe("looksPersonal (paths, titles, referrers, UTM and event values)", () => {
  it.each(LEGITIMATE)("passes %s", (v) => expect(looksPersonal(v)).toBe(false));
  it.each(PERSONAL)("withholds %s", (v) => expect(looksPersonal(v)).toBe(true));
});

describe("nameLooksPersonal (event names and hostnames: chosen by the site, not typed by a visitor)", () => {
  it.each([...EVENT_NAMES, ...LEGITIMATE])("passes %s", (v) => expect(nameLooksPersonal(v)).toBe(false));
  it.each(["jane.doe@example.com", "signup jane%40example.com", "+33612345678", "call 06 12 34 56 78"])("withholds the e-mail address or phone number %s", (v) => expect(nameLooksPersonal(v)).toBe(true));
});

describe("sanitizeResponse keeps the legitimate corpus whole", () => {
  const W = "11111111-2222-4333-8444-555555555555";
  it("in /metrics path, event and hostname rows", () => {
    const rows = (xs: readonly string[]) => xs.map((x, i) => ({ x, y: i + 1 }));
    const paths = LEGITIMATE.filter((v) => v.startsWith("/"));
    expect(sanitizeResponse(`/api/websites/${W}/metrics`, rows(paths), { query: { type: "path" } })).toEqual(rows(paths));
    expect(sanitizeResponse(`/api/websites/${W}/metrics`, rows(EVENT_NAMES), { query: { type: "event" } })).toEqual(rows(EVENT_NAMES));
    const hosts = ["127.0.0.1", "192.168.1.20", "my-app-a1b2c3d4e-acme-team.vercel.app", "my-app-git-feature-checkout-v2-acme-team.vercel.app", "localhost"];
    expect(sanitizeResponse(`/api/websites/${W}/metrics`, rows(hosts), { query: { type: "hostname" } })).toEqual(rows(hosts));
  });
  it("and still withholds the personal corpus in path rows", () => {
    const out = sanitizeResponse(`/api/websites/${W}/metrics`, PERSONAL.map((x) => ({ x, y: 1 })), { query: { type: "path" } }) as { x: string }[];
    expect(out.every((r) => r.x === "(withheld)")).toBe(true);
  });
});

describe("sanitizeResponse withholds the site's names that hold an e-mail address or a phone number", () => {
  const W = "11111111-2222-4333-8444-555555555555";
  it("in /events/series rows (events --by day), merged by the report into one (withheld) row", () => {
    const body = [{ x: "signup_jane@example.com", t: "2026-12-01T00:00:00Z", y: 3 }, { x: "lead +33612345678", t: "2026-12-01T00:00:00Z", y: 1 }, { x: "checkout_step_2_payment_complete", t: "2026-12-01T00:00:00Z", y: 2 }];
    expect(sanitizeResponse(`/api/websites/${W}/events/series`, body)).toEqual([{ ...body[0], x: "(withheld)" }, { ...body[1], x: "(withheld)" }, body[2]]);
  });
  it("in event-data and session-data property names, and in realtime's countries", () => {
    expect(sanitizeResponse(`/api/websites/${W}/event-data/events`, [{ eventName: "jane@example.com", propertyName: "plan", dataType: 1, total: 2 }, { eventName: "signup", propertyName: "06 12 34 56 78", dataType: 1, total: 1 }])).toEqual([{ eventName: "(withheld)", propertyName: "plan", dataType: 1, total: 2 }, { eventName: "signup", propertyName: "(withheld)", dataType: 1, total: 1 }]);
    expect(sanitizeResponse(`/api/websites/${W}/session-data/properties`, [{ propertyName: "jane@example.com", total: 2 }, { propertyName: "company", total: 1 }])).toEqual([{ propertyName: "(withheld)", total: 2 }, { propertyName: "company", total: 1 }]);
    expect((sanitizeResponse(`/api/realtime/${W}`, { countries: { FR: 2, "jane@example.com": 1 } }) as { countries: unknown }).countries).toEqual({ FR: 2, "(withheld)": 1 });
  });
});
