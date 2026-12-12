#!/usr/bin/env node
/**
 * The CLI entry point. It checks the Node.js version BEFORE importing anything else (everything else is
 * loaded with a dynamic import), so an old Node gets one clear line instead of a syntax error.
 */
import { realpathSync } from "node:fs";
import { isatty } from "node:tty";
import { fileURLToPath } from "node:url";
import { nodeTooOld } from "./node.js";
export { nodeTooOld };
/** Run the CLI with `argv` (without the node and script paths) and return the exit code. */
export async function run(argv, deps = {}) {
    const { runCli } = await import("./run.js");
    // `commands` is a test hook of runCli, not part of the public surface: dropped even when passed untyped.
    const { commands: _testOnly, ...safe } = deps;
    void _testOnly;
    return runCli(argv, safe);
}
/** A question on the terminal (stderr, so stdout stays the answer); the fallback when the answer is empty. */
async function ttyPrompt(question, fallback) {
    const { createInterface } = await import("node:readline/promises");
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
        const answer = await rl.question(fallback ? `${question.trimEnd()} [${fallback}] ` : question);
        return answer.trim() || fallback || "";
    }
    finally {
        rl.close();
    }
}
/** `run` with the process's own streams and environment; questions are asked only on a terminal. */
export async function main(argv = process.argv.slice(2)) {
    // isatty, not process.stdin.isTTY: touching process.stdin opens a stream on fd 0 (a pipe in CI) for nothing.
    const interactive = isatty(0) && isatty(2);
    return run(argv, { env: process.env, ...(interactive ? { prompt: ttyPrompt } : {}) });
}
/** True when this module is the process entry point (symlinked bin shims included). */
export function isMainModule(metaUrl, argv1) {
    if (!argv1)
        return false;
    try {
        return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1);
    }
    catch {
        return false;
    }
}
/* v8 ignore start -- the process entry; exercised by the CI smoke of the built CLI */
if (isMainModule(import.meta.url, process.argv[1])) {
    const old = nodeTooOld();
    if (old) {
        process.stderr.write(`${old}\n`);
        process.exitCode = 3;
    }
    else {
        const code = await main();
        process.exitCode = code;
        // Exit as soon as the output is flushed: a request given up on (a timeout) can leave a TCP connect attempt
        // running until the network stack's own timeout, which would otherwise hold the process open.
        await new Promise((done) => process.stdout.write("", () => process.stderr.write("", () => done())));
        process.exit(code);
    }
}
/* v8 ignore stop */
