/**
 * Contract tests against the vendored Arcane spec (_docs/arcane-openapi.json,
 * generated from ARCANE_API_TARGET by .github/workflows/arcane-spec.yml).
 *
 * 1. Every read-only tool's method, path and query parameters exist in the spec.
 * 2. Every read-only tool, fed a response synthesised from the spec's own schema
 *    for the operation it calls, produces output with no "undefined", "null"
 *    placeholders or "[object Object]" and without throwing.
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { checkContract, extractToolCalls, type OpenApiSpec } from "../../contract/contract.js";
import { isReadOnlyName } from "../../tools/presets.js";
import { ARCANE_V3_UNAVAILABLE_TOOLS } from "../../constants.js";

const root = join(__dirname, "../../..");
const spec = JSON.parse(readFileSync(join(root, "_docs/arcane-openapi.json"), "utf8")) as OpenApiSpec & {
  components: { schemas: Record<string, Schema> };
};
type Schema = {
  $ref?: string;
  type?: string | string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  additionalProperties?: Schema | boolean;
  enum?: unknown[];
  format?: string;
};

const actual = await vi.importActual<typeof import("../../client/arcane-client.js")>("../../client/arcane-client.js");
const { rewriteLegacyPath, normalizeV3Response } = actual;

const toolSources = Object.fromEntries(
  readdirSync(join(root, "src/tools"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => [f, readFileSync(join(root, "src/tools", f), "utf8")])
);
const inScope = (tool: string) => isReadOnlyName(tool) && !ARCANE_V3_UNAVAILABLE_TOOLS.has(tool);

describe("read-only tools match the Arcane API spec", () => {
  it("vendored spec is present", () => {
    expect(Object.keys(spec.paths).length).toBeGreaterThan(300);
  });

  it("every route, method and query parameter exists", () => {
    const calls = extractToolCalls(toolSources).filter((c) => inScope(c.tool));
    expect(new Set(calls.map((c) => c.tool)).size).toBeGreaterThanOrEqual(70);
    expect(checkContract(spec, calls, rewriteLegacyPath)).toEqual([]);
  });
});

// ---- Synthesised responses -------------------------------------------------

function sample(schema: Schema | undefined, depth = 0, seen: string[] = []): unknown {
  if (!schema || depth > 25) return undefined;
  if (schema.$ref) {
    const name = schema.$ref.split("/").pop()!;
    if (seen.includes(name)) return undefined; // recursive type
    return sample(spec.components.schemas[name], depth + 1, [...seen, name]);
  }
  if (schema.enum?.length) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  switch (type) {
    case "string":
      return schema.format === "date-time" ? "2026-12-18T08:00:00Z" : "sample";
    case "integer":
    case "number":
      return 3;
    case "boolean":
      return true;
    case "array":
      return [sample(schema.items, depth + 1, seen)];
    case "object":
    default: {
      if (schema.properties) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(schema.properties)) if (k !== "$schema") out[k] = sample(v, depth + 1, seen);
        return out;
      }
      if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
        return { key: sample(schema.additionalProperties, depth + 1, seen) };
      }
      return type === "object" ? {} : undefined;
    }
  }
}

const norm = (p: string) => p.replace(/\{[^}]*\}/g, "{}");
const opIndex = new Map<string, Schema | undefined>();
for (const [p, item] of Object.entries(spec.paths)) {
  for (const [m, op] of Object.entries(item as Record<string, { responses?: Record<string, { content?: Record<string, { schema?: Schema }> }> }>)) {
    opIndex.set(`${m.toUpperCase()} ${norm(p)}`, op.responses?.["200"]?.content?.["application/json"]?.schema);
  }
}

function respond(method: string, path: string): unknown {
  const v3 = rewriteLegacyPath(path.split("?")[0]).replace(/\/[^/{}]+/g, (seg) => seg);
  // Match by trying each path segment as a parameter.
  for (const [key, schema] of opIndex) {
    const [m, p] = key.split(" ");
    if (m !== method) continue;
    const re = new RegExp("^" + p.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\}/g, "[^/]+") + "$");
    if (re.test(v3)) return normalizeV3Response(structuredClone(sample(schema)));
  }
  throw new Error(`no spec operation for ${method} ${v3}`);
}

const mockClient = {
  get: vi.fn((path: string) => Promise.resolve(respond("GET", path))),
  post: vi.fn((path: string) => Promise.resolve(respond("POST", path))),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
  getBaseUrl: vi.fn(() => "https://arcane.test"),
  getDefaultEnvironmentId: vi.fn(() => "0"),
};
vi.mock("../../client/arcane-client.js", async (orig) => ({
  ...(await orig<typeof import("../../client/arcane-client.js")>()),
  getArcaneClient: vi.fn(() => mockClient),
}));
vi.mock("../../utils/logger.js", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

type Handler = (args: Record<string, unknown>, extra?: unknown) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
const tools = new Map<string, { schema: Record<string, z.ZodTypeAny>; handler: Handler }>();

function sampleArgs(shape: Record<string, z.ZodTypeAny>): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  for (const [k, t] of Object.entries(shape)) {
    const def = (t as unknown as { _zod?: { def?: { type?: string } } })._zod?.def;
    let inner: z.ZodTypeAny = t;
    while (["optional", "default", "nullable"].includes((inner as unknown as { _zod: { def: { type: string } } })._zod.def.type)) {
      inner = (inner as unknown as { _zod: { def: { innerType: z.ZodTypeAny } } })._zod.def.innerType;
    }
    const type = (inner as unknown as { _zod: { def: { type: string; entries?: Record<string, string> } } })._zod.def;
    if (def?.type === "optional") continue; // leave optional args unset, as a model often would
    if (type.type === "string") raw[k] = k === "path" ? "/" : "sample-id";
    else if (type.type === "number") raw[k] = 1;
    else if (type.type === "boolean") raw[k] = false;
    else if (type.type === "array") raw[k] = ["sample-id"];
    else if (type.type === "enum") raw[k] = Object.values(type.entries ?? {})[0];
  }
  return z.object(shape).parse(raw);
}

beforeAll(async () => {
  const { registerAllTools } = await import("../../tools/index.js");
  const server = {
    registerTool: (name: string, config: { inputSchema?: Record<string, z.ZodTypeAny> }, handler: Handler) => {
      tools.set(name, { schema: config.inputSchema ?? {}, handler });
      return { enable() {}, disable() {}, update() {}, remove() {}, enabled: true };
    },
  };
  registerAllTools(server as unknown as Parameters<typeof registerAllTools>[0]);
});

describe("read-only tool output from spec-shaped responses", () => {
  it("registers the read-only tools", () => {
    expect([...tools.keys()].filter(inScope).length).toBeGreaterThanOrEqual(70);
  });

  it.each(
    extractToolCalls(toolSources)
      .filter((c) => inScope(c.tool))
      .map((c) => c.tool)
      .filter((t, i, a) => a.indexOf(t) === i)
  )("%s", async (name) => {
    const tool = tools.get(name)!;
    const result = await tool.handler(sampleArgs(tool.schema));
    const text = result.content[0].text;
    expect(result.isError, text).toBeFalsy();
    expect(text).not.toMatch(/\bundefined\b/);
    expect(text).not.toContain("[object Object]");
    expect(text).not.toMatch(/:\s*null\b/);
  });
});
