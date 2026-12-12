/**
 * Small-count suppression for answers that used a capability the attribution profile unlocks (events, funnels,
 * goals or journeys restricted by how visitors arrived). Every count of event occurrences, sessions or visitors
 * from 1 to minCount - 1 becomes null, and what is derived from it (a change, a share of step 1, a rate) too.
 * Zero is kept (it says nothing about anyone). A total that includes withheld counts is kept (an aggregate of
 * aggregates) unless it would give one back: a series' total with one withheld cell, or withheld cells summing to
 * under the floor, is withheld too. Pure.
 */

/** Count fields (by name) in the report objects of the event commands. */
const COUNT_KEYS = new Set(["count", "sessions", "visits", "total", "visitors", "views", "droppedFromPrevious", "current", "previous"]);
/** Fields derived from a sibling count: nulled with it. */
const DERIVED = ["delta", "pct", "ofFirst"];

export interface Suppressed {
  minCount: number;
  /** How many counts were withheld. */
  withheld: number;
  note: string;
}

const small = (v: unknown, min: number): boolean => typeof v === "number" && v > 0 && v < min;

function walk(x: unknown, min: number, n: { withheld: number }): unknown {
  if (Array.isArray(x)) return x.map((v) => walk(v, min, n));
  if (!x || typeof x !== "object") return x;
  const o = x as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  let nulled = false;
  const hidden: number[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (k === "period" || k === "filter" || k === "privacy" || k === "rate") out[k] = v; // rate: a percentage, derived below
    else if (COUNT_KEYS.has(k) && small(v, min)) {
      out[k] = null;
      nulled = true;
      n.withheld++;
    } else if (k === "counts" && Array.isArray(v)) {
      out[k] = v.map((c) => {
        if (!small(c, min)) return c;
        hidden.push(c as number);
        n.withheld++;
        nulled = true;
        return null;
      });
    } else out[k] = walk(v, min, n);
  }
  // A series' total minus the cells shown is the sum of the cells withheld: one cell, or a sum under the floor,
  // would come back from it. The total is then withheld too (as the attribution report withholds its totals).
  const hiddenSum = hidden.reduce((a, c) => a + c, 0);
  if (hidden.length && (hidden.length === 1 || hiddenSum < min) && typeof out.total === "number" && out.total > 0) {
    out.total = null;
    n.withheld++;
  }
  if (nulled) {
    for (const k of DERIVED) if (k in out) out[k] = null;
    out.withheld = `<${min}`;
  }
  return out;
}

/** The answer with its small counts withheld, and `suppressed` saying so. */
export function suppressSmallCounts<T extends object>(data: T, min: number): T & { suppressed: Suppressed } {
  const n = { withheld: 0 };
  const out = walk(data, min, n) as T & { rate?: { current: number | null; previous: number | null }; reached?: { current: unknown; previous: unknown }; sessions?: { current: unknown; previous: unknown } };
  // A funnel's shares of step 1 and its drop-offs are derived from neighbouring steps' counts.
  const steps = (out as { steps?: unknown }).steps;
  if (Array.isArray(steps) && steps.length) {
    const count = (st: Record<string, unknown>): unknown => ("sessions" in st ? st.sessions : st.current);
    const firstHidden = count(steps[0] as Record<string, unknown>) === null;
    const side = (out as { side?: unknown }).side;
    for (const list of [steps, ...(Array.isArray(side) ? [side] : [])] as Record<string, unknown>[][]) {
      list.forEach((st, i) => {
        if (firstHidden && "ofFirst" in st) st.ofFirst = null;
        const prev = list === steps && i > 0 ? (steps[i - 1] as Record<string, unknown>) : null;
        if ("droppedFromPrevious" in st && prev && (count(prev) === null || count(st) === null)) st.droppedFromPrevious = null;
      });
    }
  }
  // A goal's rate is derived from both the reaching and total session counts.
  if (out.rate && out.reached) {
    out.rate = { ...out.rate };
    if (out.reached.current === null || out.sessions?.current === null) out.rate.current = null;
    if (out.reached.previous === null || out.sessions?.previous === null) out.rate.previous = null;
  }
  return {
    ...out,
    suppressed: {
      minCount: min,
      withheld: n.withheld,
      note: `restricted by how visitors arrived: every count from 1 to ${min - 1} is withheld (null, "<${min}"), with what derives from it, and a total that would give one back`,
    },
  };
}
