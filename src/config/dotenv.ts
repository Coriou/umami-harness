/**
 * A minimal dotenv reader: `KEY=VALUE` lines, an `export ` prefix allowed, single or double quotes, `#`
 * comments (whole lines, or after an unquoted value following whitespace), no interpolation. The first
 * occurrence of a key wins. A missing file is fine. The harness never injects what it reads into process.env,
 * and reads only the variables the config names.
 */

import { readFileSync } from "node:fs";

export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1] as string;
    if (Object.hasOwn(out, key)) continue;
    let value = m[2] as string;
    const q = value[0];
    if ((q === '"' || q === "'") && value.indexOf(q, 1) > 0) {
      value = value.slice(1, value.indexOf(q, 1));
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    out[key] = value;
  }
  return out;
}

/** The parsed file, or null when it does not exist (any other read error is thrown). */
export function readDotenv(file: string): Record<string, string> | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT" || (e as NodeJS.ErrnoException).code === "ENOTDIR") return null;
    throw e;
  }
  return parseDotenv(text);
}
