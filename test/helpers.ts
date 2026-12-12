/** Test doubles: a minimal fetch Response, a scripted fetch that records its calls, an in-memory fs. */

export interface Call {
  url: string;
  init: RequestInit & { headers: Record<string, string>; body?: string | null };
}

/** A minimal fetch Response. */
export const response = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Map(Object.entries(headers)),
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  }) as unknown as Response;

export type Scripted = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

/** A fake fetch answering a script of { status, body, headers } (or an Error to throw), recording calls. */
export function scripted(responses: Scripted[]): { calls: Call[]; fetch: typeof fetch } {
  const calls: Call[] = [];
  const fetchImpl = async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init: init as Call["init"] });
    const r = responses.shift();
    if (!r) throw new Error(`unexpected call ${init.method ?? "GET"} ${String(url)}`);
    if (r instanceof Error) throw r;
    return response(r.status, r.body ?? {}, r.headers);
  };
  return { calls, fetch: fetchImpl as typeof fetch };
}

/** An in-memory fs for the token cache, recording modes. */
export function memFs(initial: Record<string, string> = {}, o: { existingDirs?: string[] } = {}) {
  const files = new Map(Object.entries(initial));
  const modes = new Map<string, number | undefined>();
  const dirs = new Set(o.existingDirs ?? []);
  return {
    files,
    modes,
    readFileSync: ((p: string) => {
      if (!files.has(p)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return files.get(p);
    }) as never,
    writeFileSync: ((p: string, data: string, opts?: { mode?: number }) => {
      files.set(p, String(data));
      if (opts?.mode) modes.set(p, opts.mode);
    }) as never,
    renameSync: ((from: string, to: string) => {
      files.set(to, files.get(from) as string);
      modes.set(to, modes.get(from));
      files.delete(from);
      modes.delete(from);
    }) as never,
    unlinkSync: ((p: string) => files.delete(p)) as never,
    mkdirSync: ((p: string, opts?: { mode?: number }) => {
      if (dirs.has(p)) return undefined;
      dirs.add(p);
      modes.set(p, opts?.mode);
      return p;
    }) as never,
    chmodSync: ((p: string, m: number) => void modes.set(p, m)) as never,
  };
}

/** A fake fetch answering by URL through `answer` (null: unexpected), recording calls. */
export function routed(answer: (url: URL, init: RequestInit) => { status: number; body?: unknown } | null): { calls: Call[]; fetch: typeof fetch } {
  const calls: Call[] = [];
  const fetchImpl = async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init: init as Call["init"] });
    const r = answer(new URL(String(url)), init);
    if (!r) throw new Error(`unexpected call ${init.method ?? "GET"} ${String(url)}`);
    return response(r.status, r.body ?? {});
  };
  return { calls, fetch: fetchImpl as typeof fetch };
}
