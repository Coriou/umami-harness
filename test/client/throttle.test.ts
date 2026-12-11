import { describe, expect, it } from "vitest";
import { createLimiter } from "../../src/client/throttle.js";

describe("limiter", () => {
  it("spaces starts by 1000/perSecond on an injected clock, and queues beyond the concurrency", async () => {
    let t = 0;
    const slept: number[] = [];
    const limit = createLimiter({ concurrency: 1, perSecond: 4, now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
    const starts: number[] = [];
    await Promise.all([1, 2, 3].map(() => limit(async () => void starts.push(t))));
    expect(starts).toEqual([0, 250, 500]);
    expect(slept).toEqual([250, 250]);
  });

  it("releases its slot when a task throws", async () => {
    const limit = createLimiter({ concurrency: 1 });
    await expect(limit(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await limit(async () => 42)).toBe(42);
  });

  it("never runs more than the concurrency, even when a caller arrives as a slot is handed over", async () => {
    const limit = createLimiter({ concurrency: 1 });
    let running = 0, peak = 0;
    const late: Promise<unknown>[] = [];
    const hop = (n: number, f: () => void): void => void (n ? Promise.resolve().then(() => hop(n - 1, f)) : f());
    const work = async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 1)); running--; };
    // The first task, as it ends, schedules callers a few microtasks later: one of them lands between the release
    // of the slot and the queued waiter taking it.
    const first = async () => { await work(); for (let n = 0; n < 8; n++) hop(n, () => void late.push(limit(work))); };
    await Promise.all([limit(first), limit(work)]);
    await Promise.all(late);
    expect(peak).toBe(1);
  });

  it("the default sleep waits on the real clock", async () => {
    const limit = createLimiter({ concurrency: 2, perSecond: 50 });
    const t0 = performance.now();
    await Promise.all([1, 2].map(() => limit(async () => 1)));
    expect(performance.now() - t0).toBeGreaterThanOrEqual(10);
  });
});
