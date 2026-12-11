/**
 * A request limiter: at most `concurrency` in flight, and, when `perSecond` is set, starts spaced at least
 * 1000/perSecond ms apart (Umami Cloud: 50 calls per 15 s per key; 3 per second stays under it). `now` and
 * `sleep` are injected so tests run instantly.
 */
export interface LimiterOptions {
    concurrency: number;
    perSecond?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}
export type Limiter = <T>(task: () => Promise<T>) => Promise<T>;
export declare function createLimiter({ concurrency, perSecond, now, sleep }: LimiterOptions): Limiter;
