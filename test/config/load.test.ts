import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tokenCache } from "../../src/client/auth.js";
import { HarnessError } from "../../src/errors.js";
import { parseDotenv, readDotenv } from "../../src/config/dotenv.js";
import { credentialEnv, findConfig, loadConfig, selectWebsite, tokenCacheFor } from "../../src/config/load.js";
import { displayPath, gitTop, isInside, protectedRoots, realish, repositoryRoots, tokenCachePath } from "../../src/config/paths.js";

const SITE = "11111111-2222-4333-8444-555555555555";
const CONFIG = (extra: object = {}) => JSON.stringify({ version: 1, instance: { url: "https://umami.example.com" }, websites: { site: { id: SITE } }, ...extra });

let dir: string;
beforeEach(() => {
  dir = realish(mkdtempSync(join(tmpdir(), "umami-harness-load-")));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const thrown = (f: () => unknown): HarnessError => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(HarnessError);
    return e as HarnessError;
  }
  throw new Error("no error");
};

describe("discovery", () => {
  it("walks up from cwd to the nearest config; the project root is the file's directory", () => {
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG());
    mkdirSync(join(dir, "a", "b"), { recursive: true });
    const l = loadConfig({ cwd: join(dir, "a", "b"), env: {} });
    expect(l.file).toBe(join(dir, "umami-harness.config.json"));
    expect(l.root).toBe(dir);
    expect(l.discovered).toBe(true);
    expect(l.display).toBe(join(dir, "umami-harness.config.json"));
    expect(loadConfig({ cwd: dir, env: {} }).display).toBe("umami-harness.config.json");
  });

  it("stops at the first directory holding .git (inclusive)", () => {
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG());
    mkdirSync(join(dir, "repo", ".git"), { recursive: true });
    mkdirSync(join(dir, "repo", "src"));
    const e = thrown(() => findConfig({ cwd: join(dir, "repo", "src"), env: {} }));
    expect(e.code).toBe("CONFIG_NOT_FOUND");
    expect(e.message).toBe(`no umami-harness.config.json in ${join(dir, "repo", "src")} or its parents up to ${join(dir, "repo")}`);
    expect(e.fix).toBe('run "umami-harness init" in your project root');
  });

  it("--config, then UMAMI_HARNESS_CONFIG, win over discovery; a missing file says which", () => {
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG());
    writeFileSync(join(dir, "lab.json"), CONFIG({ dotenv: false }));
    expect(findConfig({ cwd: dir, configPath: "lab.json", env: { UMAMI_HARNESS_CONFIG: "nope.json" } })).toEqual({ file: join(dir, "lab.json"), discovered: false });
    expect(findConfig({ cwd: dir, env: { UMAMI_HARNESS_CONFIG: join(dir, "lab.json") } }).file).toBe(join(dir, "lab.json"));
    expect(thrown(() => findConfig({ cwd: dir, configPath: "x.json", env: {} })).message).toContain("(--config)");
    expect(thrown(() => findConfig({ cwd: dir, env: { UMAMI_HARNESS_CONFIG: "x.json" } })).message).toContain("(UMAMI_HARNESS_CONFIG)");
    expect(loadConfig({ cwd: dir, configPath: "lab.json", env: {} }).discovered).toBe(false);
  });

  it("an invalid file is a config error naming the file", () => {
    writeFileSync(join(dir, "umami-harness.config.json"), "{ nope");
    expect(thrown(() => loadConfig({ cwd: dir, env: {} })).message).toMatch(/^umami-harness\.config\.json:1:3 is not valid JSON/);
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG({ zzz: 1 }));
    expect(thrown(() => loadConfig({ cwd: dir, env: {} })).code).toBe("CONFIG_INVALID");
  });

  it("selects the website: --website, else defaultWebsite, else the only one", () => {
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG());
    const { config } = loadConfig({ cwd: dir, env: {} });
    expect(selectWebsite(config)).toBe("site");
    expect(selectWebsite(config, "site")).toBe("site");
    expect(thrown(() => selectWebsite(config, "blog"))).toMatchObject({ code: "WEBSITE_UNKNOWN", message: 'no website "blog" in the config (websites: site)' });
    expect(selectWebsite({ ...config, defaultWebsite: "b", websites: { ...config.websites, b: config.websites.site! } })).toBe("b");
  });
});

describe("dotenv", () => {
  it("parses KEY=VALUE, export, quotes, comments; the first occurrence wins; no interpolation", () => {
    expect(parseDotenv([
      "# a comment", "", "A=1", "export B = two words  # trailing comment", "C=\"quoted # not a comment\"", "D='single'", "A=again",
      "E=$A", "F=", "not a line", "G=x#y", "\uFEFFH=1",
    ].join("\n"))).toEqual({ A: "1", B: "two words", C: "quoted # not a comment", D: "single", E: "$A", F: "", G: "x#y", H: "1" });
    expect(parseDotenv("\uFEFFH=1\r\nI=2")).toEqual({ H: "1", I: "2" });
  });

  it("a missing file is null, not an error", () => {
    expect(readDotenv(join(dir, "nope"))).toBeNull();
    writeFileSync(join(dir, ".env"), "K=v");
    expect(readDotenv(join(dir, ".env"))).toEqual({ K: "v" });
  });

  it("credentialEnv: the environment wins, then the dotenv file; only the named variables; where each came from", () => {
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG({ credentials: { apiKeyEnv: "MY_UMAMI_KEY" } }));
    writeFileSync(join(dir, ".env"), "MY_UMAMI_KEY=from-file\nUMAMI_USERNAME=u\nOTHER_SECRET=never-read\n");
    const l = loadConfig({ cwd: dir, env: {} });
    const c = credentialEnv(l, { env: { UMAMI_PASSWORD: "p" } });
    expect(c.values).toEqual({ MY_UMAMI_KEY: { value: "from-file", source: ".env" }, UMAMI_USERNAME: { value: "u", source: ".env" }, UMAMI_PASSWORD: { value: "p", source: "environment" } });
    expect(c).toMatchObject({ dotenvFile: join(dir, ".env"), dotenvFound: true });
    expect(JSON.stringify(c)).not.toContain("never-read");
    expect(credentialEnv(l, { env: { MY_UMAMI_KEY: "from-env" } }).values.MY_UMAMI_KEY).toEqual({ value: "from-env", source: "environment" });
    writeFileSync(join(dir, "other.env"), "MY_UMAMI_KEY=other\n");
    expect(credentialEnv(l, { env: {}, dotenvPath: "other.env", cwd: dir }).values.MY_UMAMI_KEY?.value).toBe("other");
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG({ credentials: { apiKeyEnv: "MY_UMAMI_KEY" }, dotenv: false }));
    expect(credentialEnv(loadConfig({ cwd: dir, env: {} }), { env: {} })).toEqual({ values: {}, dotenvFile: null, dotenvFound: false });
  });
});

describe("the dotenv file stays inside the project (GLOBAL-A S2)", () => {
  it("refuses a config whose dotenv resolves outside the project root, and allows --dotenv anywhere", () => {
    const outside = mkdtempSync(join(tmpdir(), "uh-outside-"));
    writeFileSync(join(outside, "secrets"), "UMAMI_API_KEY=outside\n");
    for (const dotenv of [join(outside, "secrets"), "../" + outside.split("/").pop() + "/secrets"]) {
      writeFileSync(join(dir, "umami-harness.config.json"), CONFIG({ dotenv }));
      const l = loadConfig({ cwd: dir, env: {} });
      expect(() => credentialEnv(l, { env: {} }), dotenv).toThrow(expect.objectContaining({ code: "DOTENV_OUTSIDE_PROJECT" }));
    }
    symlinkSync(join(outside, "secrets"), join(dir, "linked.env"));
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG({ dotenv: "linked.env" }));
    expect(() => credentialEnv(loadConfig({ cwd: dir, env: {} }), { env: {} })).toThrow(expect.objectContaining({ code: "DOTENV_OUTSIDE_PROJECT" }));
    // The user's own --dotenv choice is not the config's.
    expect(credentialEnv(loadConfig({ cwd: dir, env: {} }), { env: {}, dotenvPath: join(outside, "secrets"), cwd: dir }).values.UMAMI_API_KEY?.value).toBe("outside");
  });
});

describe("a dotenv in another checkout of the project's repository counts as inside (0.2.1)", () => {
  /** A main checkout with a worktree, each its own directory; the config lives in the worktree. */
  const checkouts = () => {
    const main = join(dir, "main");
    const wt = join(dir, "wt");
    const gitdir = join(main, ".git", "worktrees", "wt");
    mkdirSync(gitdir, { recursive: true });
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(gitdir, "commondir"), "../..\n");
    writeFileSync(join(gitdir, "gitdir"), `${join(wt, ".git")}\n`);
    writeFileSync(join(wt, ".git"), `gitdir: ${gitdir}\n`);
    writeFileSync(join(main, ".env"), "UMAMI_API_KEY=from-main\n");
    return { main, wt };
  };

  it("a worktree's .env symlinked to the main checkout's, or a dotenv path into the main checkout", () => {
    const { main, wt } = checkouts();
    symlinkSync(join(main, ".env"), join(wt, ".env"));
    writeFileSync(join(wt, "umami-harness.config.json"), CONFIG());
    expect(credentialEnv(loadConfig({ cwd: wt, env: {} }), { env: {} }).values.UMAMI_API_KEY?.value).toBe("from-main");
    writeFileSync(join(wt, "umami-harness.config.json"), CONFIG({ dotenv: "../main/.env" }));
    expect(credentialEnv(loadConfig({ cwd: wt, env: {} }), { env: {} }).values.UMAMI_API_KEY?.value).toBe("from-main");
    // From the main checkout, a worktree's file is inside too.
    writeFileSync(join(wt, "wt.env"), "UMAMI_API_KEY=from-wt\n");
    writeFileSync(join(main, "umami-harness.config.json"), CONFIG({ dotenv: "../wt/wt.env" }));
    expect(credentialEnv(loadConfig({ cwd: main, env: {} }), { env: {} }).values.UMAMI_API_KEY?.value).toBe("from-wt");
  });

  it("still refuses a file outside every checkout, or linked outside", () => {
    const { wt } = checkouts();
    writeFileSync(join(dir, "loose.env"), "UMAMI_API_KEY=x\n");
    writeFileSync(join(wt, "umami-harness.config.json"), CONFIG({ dotenv: "../loose.env" }));
    expect(() => credentialEnv(loadConfig({ cwd: wt, env: {} }), { env: {} })).toThrow(expect.objectContaining({ code: "DOTENV_OUTSIDE_PROJECT" }));
    symlinkSync(join(dir, "loose.env"), join(wt, ".env"));
    writeFileSync(join(wt, "umami-harness.config.json"), CONFIG());
    expect(() => credentialEnv(loadConfig({ cwd: wt, env: {} }), { env: {} })).toThrow(expect.objectContaining({ code: "DOTENV_OUTSIDE_PROJECT" }));
  });
});

describe("a dotenv that cannot be read is a config error with a fix (0.2.1)", () => {
  it("a directory, from the config or from --dotenv", () => {
    writeFileSync(join(dir, "umami-harness.config.json"), CONFIG());
    mkdirSync(join(dir, ".env"));
    const l = loadConfig({ cwd: dir, env: {} });
    const e = thrown(() => credentialEnv(l, { env: {} }));
    expect(e).toMatchObject({ kind: "config", code: "DOTENV_UNREADABLE", exitCode: 3 });
    expect(e.message).toContain(".env");
    expect(e.fix).toContain("--dotenv");
    expect(thrown(() => credentialEnv(l, { env: {}, dotenvPath: ".env", cwd: dir }))).toMatchObject({ code: "DOTENV_UNREADABLE" });
  });
});

describe("where the token cache may live", () => {
  it("defaults: UMAMI_HARNESS_TOKEN_CACHE, else XDG_CACHE_HOME, else ~/.cache (Windows: LOCALAPPDATA)", () => {
    expect(tokenCachePath({ UMAMI_HARNESS_TOKEN_CACHE: "~/t.json" }, { home: "/h" })).toEqual({ path: "/h/t.json", fromEnv: true });
    expect(tokenCachePath({ XDG_CACHE_HOME: "/x" }, { home: "/h" })).toEqual({ path: "/x/umami-harness/tokens.json", fromEnv: false });
    expect(tokenCachePath({}, { home: "/h", platform: "linux" })).toEqual({ path: "/h/.cache/umami-harness/tokens.json", fromEnv: false });
    expect(tokenCachePath({ LOCALAPPDATA: "C:\\L" }, { home: "/h", platform: "win32" }).path).toContain("umami-harness");
  });

  const project = () => {
    const root = join(dir, "proj");
    mkdirSync(join(root, ".git"), { recursive: true });
    writeFileSync(join(root, "umami-harness.config.json"), CONFIG());
    return loadConfig({ cwd: root, env: {} });
  };
  const refusedAt = (p: string, l = project()) => {
    const e = thrown(() => tokenCacheFor(l, { UMAMI_HARNESS_TOKEN_CACHE: p }));
    expect(e.code).toBe("TOKEN_CACHE_IN_PROJECT");
    expect(e.fix).toContain("unset UMAMI_HARNESS_TOKEN_CACHE");
  };

  it("refuses a cache inside the project (a config error naming the variable), accepts one outside", () => {
    const l = project();
    refusedAt(join(l.root, "t.json"), l);
    refusedAt(join(l.root, ".cache", "t.json"), l);
    refusedAt(`${l.root}/src/../x.json`, l);
    expect(tokenCacheFor(l, { UMAMI_HARNESS_TOKEN_CACHE: join(dir, "elsewhere", "t.json") })).toBe(join(dir, "elsewhere", "t.json"));
  });

  it("refuses an XDG cache inside the project too (fix: set the variable elsewhere)", () => {
    const l = project();
    const e = thrown(() => tokenCacheFor(l, { XDG_CACHE_HOME: join(l.root, "cache") }));
    expect(e.code).toBe("TOKEN_CACHE_IN_PROJECT");
    expect(e.fix).toContain("set UMAMI_HARNESS_TOKEN_CACHE to a path outside the project");
  });

  it("the project root in another letter case (a case-insensitive volume)", () => {
    const l = project();
    const swapped = l.root.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
    if (!existsSync(swapped)) return; // a case-sensitive filesystem
    refusedAt(join(swapped, "t.json"), l);
  });

  it("rejects a token file outside the project linked to a missing file inside", () => {
    const l = project();
    symlinkSync(join(l.root, "missing"), join(dir, "cache"));
    refusedAt(join(dir, "cache"), l);
  });

  it("replacing a token file never changes another hard link in a checkout", () => {
    const l = project();
    const file = join(l.root, "tracked");
    writeFileSync(file, "untouched");
    linkSync(file, join(dir, "cache"));
    const cache = tokenCache(tokenCacheFor(l, { UMAMI_HARNESS_TOKEN_CACHE: join(dir, "cache") }));
    cache.set("example", "secret");
    expect(cache.get("example")).toBe("secret");
    expect(readFileSync(file, "utf8")).toBe("untouched");
  });

  it("a symlinked directory pointing into the project", () => {
    const l = project();
    symlinkSync(l.root, join(dir, "into-repo"));
    refusedAt(join(dir, "into-repo", "t.json"), l);
    refusedAt(join(dir, "into-repo", "absent", "t.json"), l);
  });

  it("the main checkout and every other worktree of the same repository (a worktree's .git is a file)", () => {
    const main = join(dir, "main");
    for (const [name, rel] of [["a", "wt-a"], ["b", "far/wt-b"]] as const) {
      const gitdir = join(main, ".git", "worktrees", name);
      mkdirSync(gitdir, { recursive: true });
      mkdirSync(join(dir, rel), { recursive: true });
      writeFileSync(join(gitdir, "commondir"), "../..\n");
      writeFileSync(join(gitdir, "gitdir"), `${join(dir, rel, ".git")}\n`);
      writeFileSync(join(dir, rel, ".git"), `gitdir: ${gitdir}\n`);
    }
    writeFileSync(join(dir, "wt-a", "umami-harness.config.json"), CONFIG());
    const fromA = loadConfig({ cwd: join(dir, "wt-a"), env: {} });
    refusedAt(join(main, "t.json"), fromA);
    refusedAt(join(main, "src", "t.json"), fromA);
    refusedAt(join(dir, "far", "wt-b", "t.json"), fromA);
    expect(tokenCacheFor(fromA, { UMAMI_HARNESS_TOKEN_CACHE: join(dir, "far", "t.json") })).toBe(join(dir, "far", "t.json"));
    expect(repositoryRoots(main).sort()).toEqual([main, join(dir, "wt-a"), join(dir, "far", "wt-b")].sort());
    // a relative gitdir, and a .git file that cannot be read as one: the root itself is still in
    writeFileSync(join(dir, "wt-a", ".git"), "gitdir: ../main/.git/worktrees/a\n");
    expect(repositoryRoots(join(dir, "wt-a"))).toContain(main);
    writeFileSync(join(dir, "wt-a", ".git"), "garbage");
    expect(repositoryRoots(join(dir, "wt-a"))).toEqual([join(dir, "wt-a")]);
    // a gitdir without commondir under …/worktrees/<name>
    rmSync(join(main, ".git", "worktrees", "a", "commondir"));
    writeFileSync(join(dir, "wt-a", ".git"), `gitdir: ${join(main, ".git", "worktrees", "a")}\n`);
    expect(repositoryRoots(join(dir, "wt-a"))).toContain(main);
  });

  it("a project in a subdirectory of a repository protects the whole repository", () => {
    mkdirSync(join(dir, "repo", ".git"), { recursive: true });
    mkdirSync(join(dir, "repo", "apps", "web"), { recursive: true });
    expect(protectedRoots(join(dir, "repo", "apps", "web")).sort()).toEqual([join(dir, "repo"), join(dir, "repo", "apps", "web")].sort());
    expect(gitTop(join(dir, "repo", "apps"))).toBe(join(dir, "repo"));
    expect(gitTop("/")).toBeNull();
  });

  it("helpers", () => {
    expect(isInside(dir, join(dir, "a"))).toBe(true);
    expect(isInside(join(dir, "a"), dir)).toBe(false);
    // A name that merely starts with two dots is inside.
    expect(isInside(dir, join(dir, "..cache", "tokens.json"))).toBe(true);
    expect(isInside(dir, join(dir, "..", "x"))).toBe(false);
    expect(isInside(join(dir, "a"), join(dir, "a", ".."))).toBe(false);
    expect(displayPath(join(dir, "x"), dir)).toBe("x");
    expect(displayPath("/elsewhere/x", dir)).toBe("/elsewhere/x");
    expect(realish(join(dir, "no", "such"))).toBe(join(dir, "no", "such"));
    expect(resolve(realish("relative-x"))).toContain("relative-x");
  });
});

describe("an unreadable config file", () => {
  it("is a config error", () => {
    if (process.getuid?.() === 0) return; // root reads anything
    const f = join(dir, "umami-harness.config.json");
    writeFileSync(f, CONFIG());
    chmodSync(f, 0o000);
    expect(thrown(() => loadConfig({ cwd: dir, env: {} })).message).toMatch(/cannot read umami-harness\.config\.json \(EACCES\)/);
    chmodSync(f, 0o600);
  });
});
