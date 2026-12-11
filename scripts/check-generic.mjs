#!/usr/bin/env node
/**
 * The generic-content guard: this repository is public and generic, so no file may name the project it was
 * extracted from, its people, hosts or ids. It reads every file under the root (except .git, node_modules and
 * coverage) and fails on any denied term.
 *
 * The denylist is stored as digests, never as text, so that this file does not publish what it keeps out. Each
 * line is lower-cased and reduced to its letters and digits ("Foo-Bar.com" → "foobarcom"); every substring whose
 * length is a denied term's is checked, first against a cheap 32-bit FNV-1a fingerprint, then against the term's
 * salted SHA-256. So a term matches in any letter case and with any separators ("foo bar", "foo-bar", "FooBar").
 *
 *   node scripts/check-generic.mjs [root]        exit 0 clean, 1 on a hit
 *   node scripts/check-generic.mjs --hash TERM   prints the entry to add for TERM (run it locally; never commit TERM)
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SALT = "umami-harness/check-generic/v1:";

/** [length, FNV-1a 32 (hex), SHA-256 of SALT + term (hex)] per denied term, normalised (lower case, a-z 0-9 only). */
export const DENIED = Object.freeze([
  [7, "8450ab70", "06ec6f397a4e2355f2810116ac6df405341630bfcd7915ed572a043a6bb666d8"],
  [18, "6c4df36b", "0b615f4524aab8d1c76f22089d618204dbaa6256978390680dd25f67ceb5cd5a"],
  [11, "09fb93e9", "2da41648b6e741132731aadfaf434c221aebab71c9a700da8ef2ff97135d7cd7"],
  [8, "893adb94", "557a20e14adc2f2579e73df713689f40bf0d0dd417a87ea215b816ad1e81b389"],
  [7, "f8746c31", "59e08bf85775441f6ee3b3107c9700991383ca8dfcebc2c5084c50d77fceeaa6"],
  [6, "b7603464", "61d924fe1c5e7db2fa48614c3514639495ff869f9a59d6365203af083e3ad509"],
  [12, "dc2e4c12", "808cad9ec47e1c7cb66cdb0f2d8d2b7669001f8bb50c511e7376e5b1578c0db1"],
  [13, "11e60dc6", "a83d51ccf9217d80803a01fac2ea29c9a56947a3dc4824be6447c8c93e164ac2"],
  [12, "bf7155b9", "bbfe0c4850f1cf66a3e2890bcd51aa3a752ddffe31f741261aa313cf64cd3e2b"],
  [8, "9f7e2cfc", "bd6f56149b6b21a8dbf5eefd262df70895bc56173cb4fdd1a5245cfaa196cbe8"],
  [7, "11b01867", "e0674b0822709ea3179f55f26d1b551444f0e13222003d864195020fa4e9f48d"],
  [9, "ab3b7079", "f19638c989964b3836f80fd557b81c35484827dc69e52ca861cdabb60e15ed1c"],
  [11, "0f991d8e", "f8e08995e89293fe606d6f44a3125c604fdf3d70eb996c00ee8a7db8ba5ceef9"],
]);

/** "Foo-Bar.com" → "foobarcom". */
export const normalise = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

export function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
export const sha = (term) => createHash("sha256").update(SALT + term).digest("hex");

/** The entry for a term: what `--hash` prints. */
export const entryOf = (term) => {
  const t = normalise(term);
  return [t.length, fnv(t), sha(t)];
};

const LENGTHS = [...new Set(DENIED.map((d) => d[0]))].sort((a, b) => a - b);
const MAX = LENGTHS[LENGTHS.length - 1] ?? 0;
/** length → (FNV as a number → digest). */
const BY_LENGTH = new Map(LENGTHS.map((n) => [n, new Map(DENIED.filter((d) => d[0] === n).map((d) => [parseInt(d[1], 16), d[2]]))]));
const AT = Array.from({ length: MAX + 1 }, (_, k) => BY_LENGTH.get(k) ?? null);

/** The denied terms found in one line, as the line's own (normalised) text. */
export function hitsIn(line) {
  const s = normalise(line);
  const found = new Set();
  for (let i = 0; i < s.length; i++) {
    let h = 0x811c9dc5;
    for (let k = 1; k <= MAX && i + k <= s.length; k++) {
      h = Math.imul(h ^ s.charCodeAt(i + k - 1), 0x01000193) >>> 0;
      const digest = AT[k]?.get(h);
      if (digest && sha(s.slice(i, i + k)) === digest) found.add(s.slice(i, i + k));
    }
  }
  return [...found];
}

const SKIP_DIRS = new Set([".git", "node_modules", "coverage"]);
const MAX_BYTES = 5 * 1024 * 1024;

/** Every hit under `root`: { file, line, term } (term: the matched text, normalised). */
export function scan(root) {
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const path = join(dir, name);
      const st = statSync(path);
      if (st.isDirectory()) {
        walk(path);
        continue;
      }
      if (!st.isFile() || st.size > MAX_BYTES) continue;
      const buf = readFileSync(path);
      if (buf.includes(0)) continue; // binary
      buf.toString("utf8").split("\n").forEach((text, i) => {
        for (const term of hitsIn(text)) hits.push({ file: relative(root, path), line: i + 1, term });
      });
    }
  };
  walk(root);
  return hits;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--hash") {
    for (const term of process.argv.slice(3)) process.stdout.write(`  ${JSON.stringify(entryOf(term))},\n`);
    process.exit(0);
  }
  const root = resolve(process.argv[2] ?? join(fileURLToPath(import.meta.url), "..", ".."));
  const hits = scan(root);
  if (hits.length) {
    for (const h of hits) process.stderr.write(`${h.file}:${h.line}: "${h.term}"\n`);
    process.stderr.write(`check-generic: ${hits.length} hit(s): this repository must stay generic (see CONTRIBUTING.md)\n`);
    process.exit(1);
  }
  process.stdout.write("check-generic: clean\n");
}
