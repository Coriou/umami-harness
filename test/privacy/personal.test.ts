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
  // REVIEW-R3's corpus: paths, UTM values and referrers it found kept, and the ones it found withheld that are not personal.
  "/article/2026/12/11/titre_6512345_3210.html",
  "/watch?v=dQw4w9WgXcQ",
  "/assets/app.3f9a2c1b.js",
  "/assets/index-BxY7kQ2m.js",
  "/docs/getStartedWithOAuth2PKCE",
  "/docs/v2.10.3/api",
  "/releases/2026.12.11.1234",
  "/p/WTCH-SS-2026-BLK-42MM",
  "/dp/B08N5WRWNW",
  "/invite/abc123XYZ",
  "/track/1Z999AA10123456784",
  "/img/1920x1080/hero.jpg",
  "/map/48.8566,2.3522",
  "/docs/api_reference_v2_guide",
  "black_friday_2026-11-28",
  "promo_2026_12_11",
  "spring_sale_20260315",
  "q4-2026-launch-1200x628",
  "BF2026_Retargeting_Lookalike1pct_FR",
  "newsletter-2026-12-11-v2",
  "news.ycombinator.com",
  "t.co/AbC1dE2fG3",
  "lnkd.in/eAbC1dE2",
  "https://www.google.com/search?q=watch+strap&hl=fr",
  "[2001:db8::1]",
  // Dashed IPv4 in hostnames (AWS private DNS, sslip/nip), ISBN-10s: not phone numbers.
  "ip-172-31-45-120.eu-west-1.compute.internal",
  "203-0-113-195.nip.io",
  "/book/0-306-40615-2",
  // A long number a product or campaign key names: a GTIN, a shop's variant id, an ad platform's campaign id.
  "/p/4006381333931",
  "/products/strap?variant=44123456789012",
  "/campaigns/120208765432100123",
  "/fr/produit/montre?ean=4006381333931",
];

/** Event names a developer chose: never withheld (only an e-mail address is). */
export const EVENT_NAMES = ["checkout_step_2_payment_complete", "signup_click", "Signup button", "pricing-view-2026-12-11", "ab_test_variant_b_20261211", "v2.10.15_upgrade_shown", "step_10_of_12_done", "experiment_5d41402abc4b2a76_seen", "order 1234567890 placed"];

/** Values that identify a person or carry a credential: always withheld. */
export const PERSONAL = [
  "jane.doe@example.com",
  // GLOBAL-A S3: non-ASCII local parts, IDN domains, spelled-out and regex-escaped forms.
  "/u/josé@example.com",
  "/u/zoë@example.fr",
  "/u/jane.doe@例え.jp",
  "/u/jane@xn--r8jz45g.xn--q9jyb4c",
  "zoë@exämple.de",
  "jane.doe(at)example.com",
  "jane.doe [at] example.com",
  "jane.doe [at] example [dot] com",
  "^/account/jane\\.doe@example\\.com",
  "jane\\.doe\\@example\\.com",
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
  // REVIEW-R3's false negatives: percent-encoded (and double-encoded) phones and e-mail addresses.
  "/call/%2B33612345678",
  "/call?to=%2B33612345678",
  "/c/06%2012%2034%2056%2078",
  "%2B33%206%2012%2034%2056%2078",
  "jane%40example%2Ecom",
  "jane%2540example.com",
  "%6A%61%6E%65%40%65%78%61%6D%70%6C%65%2E%63%6F%6D",
  "/contact?phone=06+12+34+56+78",
  "jane%2540example%252Ecom",
  "/call/%252B33612345678",
  // Phone-shaped dashed numbers that are no IPv4 address (an octet over 255) and no ISBN-10 (a wrong check digit).
  "/c/612-345-678-901",
  "/c/6-123-45678-9",
  // A long number no product or campaign key names (an order, a customer, a phone without separators).
  "/account/orders/4006381333931",
  "/u/4111111111111111",
  // Random ids: a cuid, a cuid2, a ULID, a nanoid with `-` and `_`, a PHP session id.
  "/orders/clx9k2m4p0001qz8r7t6y5w3v",
  "/invite/tz4a98xxat96iws9zmbrgj3a",
  "/o/01JF3X7K2M8QZ5V4N9T6R1W0YB",
  "/share/V1StGXR8_Z5jdHi6B-myT",
  "/s/3k9qv2m1h7j8n4b5c6x0z2lp9r",
];

describe("looksPersonal (paths, titles, referrers, UTM and event values)", () => {
  it.each(LEGITIMATE)("passes %s", (v) => expect(looksPersonal(v)).toBe(false));
  it.each(PERSONAL)("withholds %s", (v) => expect(looksPersonal(v)).toBe(true));
});

describe("the context of a long number", () => {
  it("a campaign or product dimension keeps an ad platform's campaign id or a product id", () => {
    for (const [v, ctx] of [["120208765432100123", "utmCampaign"], ["21345678901", "utm_campaign"], ["8123456789012", "product_id"], ["44123456789012", "variant"], ["4006381333931", "sku"]] as const) {
      expect(looksPersonal(v, ctx), `${v} in ${ctx}`).toBe(false);
      expect(looksPersonal(v), `${v} without context`).toBe(true);
    }
  });
  it("never lets an e-mail address, a phone number or a token through", () => {
    for (const v of ["jane@example.com", "+33 6 12 34 56 78", "9f8e7d6c5b4a39281706f5e4d3c2b1a0"]) expect(looksPersonal(v, "utmCampaign")).toBe(true);
    for (const ctx of ["utmSource", "utm_content", "plan", "order_id", "customer"]) expect(looksPersonal("21345678901", ctx), ctx).toBe(true);
    // A national phone number without separators (0 and 9 digits) is a phone even where ids are expected (GLOBAL-A N4).
    for (const ctx of ["utmCampaign", "ad_id", "offer"]) expect(looksPersonal("0612345678", ctx), ctx).toBe(true);
  });
});

/** A seeded generator: the random-id floors are the same on every run. */
function ids(alphabet: string, length: number, n: number, first = alphabet, seed = 7): string[] {
  let x = seed;
  const r = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
  const one = (a: string) => a[Math.floor(r() * a.length)] as string;
  return Array.from({ length: n }, () => one(first) + Array.from({ length: length - 1 }, () => one(alphabet)).join(""));
}
const LOWER = "abcdefghijklmnopqrstuvwxyz";
const B36 = `${LOWER}0123456789`;
const B62 = `${B36}${LOWER.toUpperCase()}`;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

describe("random ids are withheld at a known rate (2,000 of each family, seeded)", () => {
  const rate = (xs: string[]) => xs.filter((x) => looksPersonal(`/orders/${x}`)).length / xs.length;
  it.each([
    ["base36, 16 characters", 0.9, ids(B36, 16, 2000)],
    ["cuid (c + 24 base36)", 0.95, ids(B36, 25, 2000, "c")],
    ["cuid2 (24, a letter first)", 0.95, ids(B36, 24, 2000, LOWER)],
    ["ULID (Crockford base32, 26)", 0.95, ids(CROCKFORD, 26, 2000, "01234567")],
    ["ULID, lower case", 0.95, ids(CROCKFORD, 26, 2000, "01234567").map((x) => x.toLowerCase())],
    ["nanoid (21, with _ and -)", 0.95, ids(`${B62}_-`, 21, 2000)],
    ["PHP session id (26, base32)", 0.95, ids("0123456789abcdefghijklmnopqrstuv", 26, 2000)],
    ["base62, 16", 0.95, ids(B62, 16, 2000)],
    ["base62, 22", 0.95, ids(B62, 22, 2000)],
    ["base64url, 43", 0.95, ids(`${B62}_-`, 43, 2000)],
  ] as const)("%s: at least %s", (_, floor, xs) => expect(rate([...xs])).toBeGreaterThanOrEqual(floor));
});

describe("nameLooksPersonal (event names and hostnames: chosen by the site, not typed by a visitor)", () => {
  it.each([...EVENT_NAMES, ...LEGITIMATE])("passes %s", (v) => expect(nameLooksPersonal(v)).toBe(false));
  it.each(["jane.doe@example.com", "signup jane%40example.com", "+33612345678", "call 06 12 34 56 78", "call %2B33612345678", "signup jane%40example%2Ecom", "lead jane%2540example.com"])("withholds the e-mail address or phone number %s", (v) => expect(nameLooksPersonal(v)).toBe(true));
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

describe("a value longer than Umami ever stores", () => {
  it("is withheld whole, in bounded time", () => {
    const long = "ab".repeat(25_000);
    const t = performance.now();
    expect(looksPersonal(long)).toBe(true);
    expect(nameLooksPersonal(long)).toBe(true);
    expect(performance.now() - t).toBeLessThan(50);
    expect(looksPersonal("/blog/".padEnd(500, "a"))).toBe(false);
  });
});

it("sees email addresses next to malformed escapes, and keeps valid semantic version labels", () => {
  expect(looksPersonal("/%FF%6A%40example.org")).toBe(true);
  expect(looksPersonal("/version/2026.123.1234")).toBe(false);
});
