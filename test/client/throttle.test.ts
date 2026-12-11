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

  it("the default sleep waits on the real clock", async () => {
    const limit = createLimiter({ concurrency: 2, perSecond: 50 });
    const t0 = performance.now();
    await Promise.all([1, 2].map(() => limit(async () => 1)));
    expect(performance.now() - t0).toBeGreaterThanOrEqual(10);
  });
});
