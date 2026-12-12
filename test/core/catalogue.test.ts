import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { HarnessError } from "../../src/errors.js";
import { flattenCatalogue, parseTsObjectCatalogue, readCatalogue } from "../../src/core/catalogue/index.js";
import { countEntriesByLine } from "../../src/core/catalogue/ts-object.js";

const dir = mkdtempSync(join(tmpdir(), "umami-harness-cat-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const src = (body: string, tail = " as const;") => `export const EVENTS = {\n${body}\n}${tail}\n`;

describe("ts-object: a strict static reader", () => {
  it("reads both quote styles, quoted keys, and ignores comments", () => {
    expect(parseTsObjectCatalogue(src(`a: { x: 'a_x', // a comment's apostrophe\n /** doc */ y: "a_y" },\n b: { z: "b_z" },`), "EVENTS")).toEqual(["a_x", "a_y", "b_z"]);
    expect(parseTsObjectCatalogue(src(`"a-b": { 'x-y': "a_x" },`), "EVENTS")).toEqual(["a_x"]);
  });

  it("reads a flat object, and nesting up to 3 levels", () => {
    expect(parseTsObjectCatalogue(src(`signup: "signup_click",\n done: "signup_done",`, ";"), "EVENTS")).toEqual(["signup_click", "signup_done"]);
    expect(parseTsObjectCatalogue(src(`a: {\n  b: {\n    c: "a_b_c",\n  },\n  d: "a_d",\n},`), "EVENTS")).toEqual(["a_b_c", "a_d"]);
    expect(parseTsObjectCatalogue("export const E: Record<string, string> = {\n  x: \"e_x\",\n} satisfies Record<string, string>;\n", "E")).toEqual(["e_x"]);
  });

  it("a line comment holding `/*` (or a URL) hides nothing: comments are stripped in source order", () => {
    const body = `// fired from components/*/index.tsx call sites\n a: { x: "a_x", y: "a_y" },\n /* home page */\n b: { z: "b_z" }, // see https://x.example/a\n c: { w: 'c_w' },`;
    expect(parseTsObjectCatalogue(src(body), "EVENTS")).toEqual(["a_x", "a_y", "b_z", "c_w"]);
    expect(parseTsObjectCatalogue(src(`a: { x: "a//x", y: 'a/*y' }, b: { z: "b_z" },`), "EVENTS")).toEqual(["a//x", "a/*y", "b_z"]);
  });

  it("fails loudly when its independent line count of entries disagrees with the parse (never a subset)", () => {
    const tricky = src(`a: { x: "a_x", /* old:\n y: "a_y",\n */ },\n b: { z: "b_z" },`);
    expect(() => parseTsObjectCatalogue(tricky, "EVENTS", "events.ts")).toThrow(/^events\.ts: parsed 2 event names but an independent line count finds 3/);
    expect(parseTsObjectCatalogue(src(`a: { x: "a_x",\n // old: "a_old",\n },`), "EVENTS")).toEqual(["a_x"]);
    expect(parseTsObjectCatalogue(src(`a: { x: "a_x",\n /** doc */ y: "a_y" },`), "EVENTS")).toEqual(["a_x", "a_y"]);
    expect(countEntriesByLine("nothing", "EVENTS")).toBeNull();
  });

  it.each([
    ["a spread", `a: { ...OTHER, x: "a_x" },`],
    ["a computed value", `a: { x: PREFIX + "x" },`],
    ["a template literal", "a: { x: `a_${1}` },"],
    ["a fourth level", `a: { b: { c: { d: "x" } } },`],
    ["a duplicated key", `a: { x: "a_x" }, a: { y: "a_y" },`],
    ["a number", `a: 1,`],
    ["an empty object", ``],
    ["an unterminated string", `a: "x,`],
    ["an unterminated block comment", `a: "x", /* open`],
  ])("throws on %s", (_, body) => {
    expect(() => parseTsObjectCatalogue(src(body), "EVENTS", "events.ts")).toThrow(/^events\.ts: /);
  });

  it("throws when the export is missing", () => {
    expect(() => parseTsObjectCatalogue("export const X = 1;", "EVENTS", "f.ts")).toThrow(/no "export const EVENTS = \{"/);
    expect(() => parseTsObjectCatalogue("export const EVENTS = { a: \"x\" ", "EVENTS", "f.ts")).toThrow(/unbalanced braces/);
  });
});

describe("readCatalogue: every source kind", () => {
  it("none: no catalogue", async () => {
    expect(await readCatalogue({ kind: "none" }, dir)).toEqual({ names: null, kind: "none" });
  });

  it("json: an array or { events }", async () => {
    writeFileSync(join(dir, "a.json"), '["a","b"]');
    writeFileSync(join(dir, "b.json"), '{ "events": ["c"] }');
    expect((await readCatalogue({ kind: "json", path: "a.json" }, dir)).names).toEqual(["a", "b"]);
    expect((await readCatalogue({ kind: "json", path: "b.json" }, dir)).names).toEqual(["c"]);
  });

  it("json: an object of strings, nested, as docs/configuration.md says (grouped by page or feature)", async () => {
    writeFileSync(join(dir, "o.json"), '{ "site": { "nav": "cta", "out": "outbound" }, "game": { "play": "game-play" }, "share": "share" }');
    writeFileSync(join(dir, "oe.json"), '{ "events": { "site": { "nav": "cta" }, "x": "x" } }');
    expect((await readCatalogue({ kind: "json", path: "o.json" }, dir)).names).toEqual(["cta", "outbound", "game-play", "share"]);
    expect((await readCatalogue({ kind: "json", path: "oe.json" }, dir)).names).toEqual(["cta", "x"]);
  });

  it("a .mjs or .js catalogue is read statically, never imported: its code does not run", async () => {
    mkdirSync(join(dir, "m"), { recursive: true });
    writeFileSync(join(dir, "m", "events.mjs"), 'globalThis.__catalogueRan = true;\nexport const EVENTS = {\n  g: { x: "g_x", y: "g_y" },\n  z: "z",\n};\n');
    expect((await readCatalogue({ kind: "ts-object", path: "m/events.mjs", export: "EVENTS" }, dir)).names).toEqual(["g_x", "g_y", "z"]);
    expect((globalThis as { __catalogueRan?: boolean }).__catalogueRan).toBeUndefined();
  });

  it('kind "module" does not exist: a config never runs project code', async () => {
    await expect(readCatalogue({ kind: "module", path: "m/events.mjs", export: "EVENTS" } as never, dir)).rejects.toMatchObject({ code: "CATALOGUE_UNREADABLE" });
    expect((globalThis as { __catalogueRan?: boolean }).__catalogueRan).toBeUndefined();
  });

  it("ts-object from a file", async () => {
    writeFileSync(join(dir, "events.ts"), src(`a: { x: "a_x" },`));
    expect(await readCatalogue({ kind: "ts-object", path: "events.ts", export: "EVENTS" }, dir)).toEqual({ names: ["a_x"], kind: "ts-object" });
  });

  const unreadable = async (p: Promise<unknown>): Promise<HarnessError> => {
    const e = await p.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HarnessError);
    expect((e as HarnessError).code).toBe("CATALOGUE_UNREADABLE");
    expect((e as HarnessError).kind).toBe("config");
    return e as HarnessError;
  };

  it("anything unreadable is CATALOGUE_UNREADABLE with a fix for its kind; duplicates too", async () => {
    writeFileSync(join(dir, "bad.json"), '{"x": 1}');
    writeFileSync(join(dir, "dup.json"), '["a","b","a"]');
    writeFileSync(join(dir, "num.json"), "[1]");
    writeFileSync(join(dir, "mail.json"), '["signup_click","jane.doe@example.com"]');
    writeFileSync(join(dir, "digits.json"), '["checkout_step_2_payment_complete","pricing-view-2026-12-11"]');
    expect((await unreadable(readCatalogue({ kind: "json", path: "bad.json" }, dir))).fix).toContain('["a","b"]');
    expect((await unreadable(readCatalogue({ kind: "json", path: "dup.json" }, dir))).message).toContain('lists "a" more than once');
    await unreadable(readCatalogue({ kind: "json", path: "num.json" }, dir));
    // an e-mail-shaped name would be withheld from every answer, then read as never fired
    const mail = await unreadable(readCatalogue({ kind: "json", path: "mail.json" }, dir));
    expect(mail.message).toContain("holds an e-mail address or a phone number");
    expect(mail.message).not.toContain("jane");
    writeFileSync(join(dir, "phone.json"), '["signup_click","call 06 12 34 56 78"]');
    const phone = await unreadable(readCatalogue({ kind: "json", path: "phone.json" }, dir));
    expect(phone.message).toContain("holds an e-mail address or a phone number");
    expect(phone.message).not.toContain("06 12");
    expect((await readCatalogue({ kind: "json", path: "digits.json" }, dir)).names).toEqual(["checkout_step_2_payment_complete", "pricing-view-2026-12-11"]);
    await unreadable(readCatalogue({ kind: "json", path: "missing.json" }, dir));
    expect((await unreadable(readCatalogue({ kind: "ts-object", path: "missing.ts", export: "EVENTS" }, dir))).fix).toContain("plain object of string literals");
  });

  it("flattenCatalogue", () => {
    expect(() => flattenCatalogue({ a: [1] }, "E")).toThrow(/E\.a is not a string or an object/);
    expect(() => flattenCatalogue({ a: { b: { c: { d: "x" } } } }, "E")).toThrow(/deeper than 3/);
    expect(() => flattenCatalogue(5, "E")).toThrow(/not a string array/);
    expect(() => flattenCatalogue([["x"]], "E")).toThrow(/non-string/);
  });
});
