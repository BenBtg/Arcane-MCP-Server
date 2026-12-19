#!/usr/bin/env node
/**
 * node dist/contract/cli.js <openapi.json> [--all]
 * Checks the read-only tools (or every tool with --all) against an Arcane spec.
 * Exits 1 on any mismatch. Run from the repo root (reads src/tools/*.ts).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkContract, extractToolCalls } from "./contract.js";
import { rewriteLegacyPath } from "../client/arcane-client.js";
import { isReadOnlyName } from "../tools/presets.js";
import { ARCANE_V3_UNAVAILABLE_TOOLS } from "../constants.js";

const [specPath, flag] = process.argv.slice(2);
if (!specPath) {
  console.error("usage: node dist/contract/cli.js <openapi.json> [--all]");
  process.exit(2);
}
const spec = JSON.parse(readFileSync(specPath, "utf8"));
const dir = "src/tools";
const sources = Object.fromEntries(
  readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => [f, readFileSync(join(dir, f), "utf8")])
);
const calls = extractToolCalls(sources).filter(
  (c) => flag === "--all" || (isReadOnlyName(c.tool) && !ARCANE_V3_UNAVAILABLE_TOOLS.has(c.tool))
);
const failures = checkContract(spec, calls, rewriteLegacyPath);
const tools = new Set(calls.map((c) => c.tool)).size;
for (const f of failures) console.log(`${f.tool}: ${f.call}: ${f.reason}`);
console.log(`${tools} tools, ${calls.length} calls checked, ${failures.length} mismatches`);
process.exit(failures.length ? 1 : 0);
