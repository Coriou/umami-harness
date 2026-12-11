#!/usr/bin/env node
/**
 * The generic-content guard: this repository is public and generic, so no file may name the project it was
 * extracted from, its people, hosts or ids. It greps every file under the root (except .git, node_modules
 * and coverage) case-insensitively for a denylist and fails on any hit.
 *
 * The denylist is written with a "|" inside each term so that this file does not match itself; the bars are
 * removed before matching. Usage: node scripts/check-generic.mjs [root]   (exit 0 clean, 1 on a hit)
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RAW_TERMS = [
  "redacted-|term-a", "redacted-|term-b", "redacted-|term-c",
  "redacted-|term-d", "redacted-|term-e",
];
export const TERMS = Object.freeze(RAW_TERMS.map((t) => t.replace("|", "")));
const SKIP_DIRS = new Set([".git", "node_modules", "coverage"]);
const MAX_BYTES = 5 * 1024 * 1024;

/** Every hit under `root`: { file, line, term }. */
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
      const lines = buf.toString("utf8").toLowerCase().split("\n");
      lines.forEach((text, i) => {
        for (const term of TERMS) if (text.includes(term)) hits.push({ file: relative(root, path), line: i + 1, term });
      });
    }
  };
  walk(root);
  return hits;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(fileURLToPath(import.meta.url), "..", ".."));
  const hits = scan(root);
  if (hits.length) {
    for (const h of hits) process.stderr.write(`${h.file}:${h.line}: "${h.term}"\n`);
    process.stderr.write(`check-generic: ${hits.length} hit(s): this repository must stay generic (see CONTRIBUTING.md)\n`);
    process.exit(1);
  }
  process.stdout.write("check-generic: clean\n");
}
