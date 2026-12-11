/**
 * A request limiter: at most `concurrency` in flight, and, when `perSecond` is set, starts spaced at least
 * 1000/perSecond ms apart (Umami Cloud: 50 calls per 15 s per key; 3 per second stays under it). `now` and
 * `sleep` are injected so tests run instantly.
 */
export function createLimiter({ concurrency, perSecond, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    let active = 0;
    const queue = [];
    const interval = perSecond ? Math.ceil(1000 / perSecond) : 0;
    let nextStart = 0;
    const acquire = async () => {
        if (active >= concurrency)
            await new Promise((r) => queue.push(r));
        active++;
        if (interval) {
            const t = now();
            const at = Math.max(t, nextStart);
            nextStart = at + interval;
            if (at > t)
                await sleep(at - t);
        }
    };
    const release = () => {
        active--;
        queue.shift()?.();
    };
    return async (task) => {
        await acquire();
        try {
            return await task();
        }
        finally {
            release();
        }
    };
}
