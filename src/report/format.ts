/** Number helpers and text formatting for the reports. Pure. */

/** A number from Umami's answer (Postgres bigints arrive as strings); anything else is 0. */
export const num = (x: unknown): number => {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
};

export const round = (x: number, d = 2): number | null => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
export const ratio = (a: unknown, b: unknown): number => (num(b) ? num(a) / num(b) : 0);

/** A value against the previous period. `pct` is null when the previous value is 0. */
export interface Change {
  current: number;
  previous: number;
  delta: number;
  pct: number | null;
}

export function change(current: unknown, previous: unknown): Change {
  const c = num(current);
  const p = num(previous);
  return { current: c, previous: p, delta: round(c - p) ?? 0, pct: p ? round(((c - p) / p) * 100, 1) : null };
}

/** A percentage change; with no previous value: "new" when there is a current one, "-" when both are 0. */
export const fmtPct = (p: number | null | undefined, current: unknown): string =>
  p === null || p === undefined ? (num(current) ? "new" : "-") : `${p > 0 ? "+" : ""}${p.toFixed(1)}%`;
export const fmtDelta = (d: number): string => `${d > 0 ? "+" : ""}${Number.isInteger(d) ? d : d.toFixed(2)}`;
/** A difference of two rates (0..1) in percentage points: "-27.3 pt". */
export const fmtPoints = (d: number): string => `${d > 0 ? "+" : ""}${(d * 100).toFixed(1)} pt`;
export const fmtDuration = (s: number): string => (s >= 60 ? `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, "0")} s` : `${Math.round(s)} s`);

/** Left-aligned columns from rows of strings. */
export function table(rows: readonly (readonly unknown[])[], { gap = "  " } = {}): string {
  const head = rows[0];
  if (!head) return "";
  const widths = head.map((_, i) => Math.max(...rows.map((r) => String(r[i] ?? "").length)));
  return rows
    .map((r) => r.map((c, i) => (i === r.length - 1 ? String(c ?? "") : String(c ?? "").padEnd(widths[i] ?? 0))).join(gap).trimEnd())
    .join("\n");
}

/** How a hostname scope reads: "all hostnames", "www.example.com, example.com", or a description. */
export const hostsLabel = (hosts: readonly string[] | string): string => (hosts === "all" ? "all hostnames" : Array.isArray(hosts) ? hosts.join(", ") : String(hosts));
