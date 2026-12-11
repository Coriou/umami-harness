#!/usr/bin/env node
/**
 * Writes schema/config.schema.json from the config spec (src/config/spec.ts), through the built dist/.
 * Run `pnpm build` first. A test (test/config/schema.test.ts) keeps the committed file in sync with the source.
 */
import { writeFileSync } from "node:fs";
import { configJsonSchema } from "../dist/config/spec.js";
import { HARNESS_VERSION } from "../dist/version.js";

const out = new URL("../schema/config.schema.json", import.meta.url);
writeFileSync(out, `${JSON.stringify(configJsonSchema(HARNESS_VERSION), null, 2)}\n`);
process.stdout.write(`wrote ${out.pathname}\n`);
