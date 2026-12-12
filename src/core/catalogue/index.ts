/**
 * The project's event catalogue (every event it means to send), from the source the config names. Read lazily,
 * only by `events` and `doctor`. Reading runs no project code: a JSON file is parsed, a TS/JS file is read
 * statically (never imported), so a config cannot widen anything programmatically. Any failure is a config error CATALOGUE_UNREADABLE with a fix for its kind.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { configError } from "../../errors.js";
import type { CatalogueSource } from "../../config/types.js";
import { parseTsObjectCatalogue } from "./ts-object.js";
import { nameLooksPersonal } from "../../privacy/personal.js";

export { parseTsObjectCatalogue } from "./ts-object.js";

export interface Catalogue {
  /** Every catalogued event name, in source order (null for kind "none"). */
  names: string[] | null;
  kind: CatalogueSource["kind"];
}

const FIX: Record<CatalogueSource["kind"], string> = {
  none: "",
  json: 'the file must hold ["a","b"], { "events": ["a","b"] } or an object whose leaves are event names (nested up to 3 levels)',
  "ts-object": 'keep the catalogue a plain object of string literals (nested up to 3 levels), or use kind "json"',
};

/** A string array, or the string leaves of an object (source order, depth ≤ 3); anything else throws. */
export function flattenCatalogue(value: unknown, where: string, depth = 1): string[] {
  if (Array.isArray(value)) {
    if (depth !== 1) throw new Error(`${where} holds an array below the top level`);
    const bad = value.find((v) => typeof v !== "string");
    if (bad !== undefined) throw new Error(`${where} holds a non-string (${JSON.stringify(bad)})`);
    return value as string[];
  }
  if (!value || typeof value !== "object") throw new Error(`${where} is not a string array or an object of strings`);
  const out: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === "string") out.push(v);
    else if (v && typeof v === "object" && !Array.isArray(v)) {
      if (depth >= 3) throw new Error(`${where}.${k} nests deeper than 3 levels`);
      out.push(...flattenCatalogue(v, `${where}.${k}`, depth + 1));
    } else throw new Error(`${where}.${k} is not a string or an object`);
  }
  return out;
}

const checkNames = (names: string[], where: string): string[] => {
  if (!names.length) throw new Error(`${where} is empty`);
  const seen = new Set<string>();
  const dup = names.filter((n) => (seen.has(n) ? true : (seen.add(n), false)));
  if (dup.length) throw new Error(`${where} lists ${[...new Set(dup)].map((d) => `"${d}"`).join(", ")} more than once`);
  // A name holding an e-mail address or a phone number would be withheld from every answer, then look like an event that never fired.
  if (names.some(nameLooksPersonal)) throw new Error(`${where} holds an event name that holds an e-mail address or a phone number (it would be withheld from every answer)`);
  return names;
};

/** Read the catalogue the config names (paths relative to the project root). */
export async function readCatalogue(source: CatalogueSource, root: string): Promise<Catalogue> {
  if (source.kind === "none") return { names: null, kind: "none" };
  const file = resolve(root, source.path);
  try {
    if (source.kind === "json") {
      const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
      // ["a"], { "events": ["a"] or { … } }, or an object of strings nested up to 3 levels (grouped by feature).
      const events = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { events?: unknown }).events : undefined;
      const list = events && typeof events === "object" ? events : raw;
      if (!list || typeof list !== "object") throw new Error('not ["a","b"], { "events": ["a","b"] } or an object of strings');
      return { names: checkNames(flattenCatalogue(list, source.path), source.path), kind: "json" };
    }
    if (source.kind !== "ts-object") throw new Error(`unknown kind "${String((source as { kind?: unknown }).kind)}" (a config never runs project code)`);
    const names = parseTsObjectCatalogue(readFileSync(file, "utf8"), source.export, source.path);
    return { names: checkNames(names, source.export), kind: "ts-object" };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw configError("CATALOGUE_UNREADABLE", `the event catalogue (${source.kind}, ${source.path}) cannot be read: ${why.replace(/^.*?\b(Cannot find|ENOENT)/, "$1")}`, FIX[source.kind] ?? 'use kind "json" or "ts-object"');
  }
}
