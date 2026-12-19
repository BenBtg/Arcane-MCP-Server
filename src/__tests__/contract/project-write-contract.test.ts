/**
 * Request-shape contract tests for the project write tools against the vendored
 * Arcane spec (_docs/arcane-openapi.json, ARCANE_API_TARGET).
 *
 * Each tool is run against a recording client. Every request it makes must:
 * - hit an operation that exists in the spec (method + path after rewriteLegacyPath)
 * - send only query parameters the operation accepts, with values in their enum
 * - send a JSON body only where the operation takes one, using only its schema's
 *   properties (Arcane rejects unknown fields: additionalProperties is false)
 * - use the multipart form for create-project, with the parts Arcane parses
 * - use postStream for operations that stream (no JSON 200 response) and a JSON
 *   call for the rest, so a stream's {"error": ...} line is never read as success
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { checkContract, extractToolCalls } from "../../contract/contract.js";

const root = join(__dirname, "../../..");
type Schema = {
  $ref?: string;
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  enum?: unknown[];
  items?: Schema;
  additionalProperties?: boolean | Schema;
};
type Param = { name: string; in: string; schema?: Schema };
type Op = {
  operationId: string;
  parameters?: Param[];
  requestBody?: { required?: boolean; content: Record<string, { schema?: Schema }> };
  responses: Record<string, { content?: Record<string, { schema?: Schema }> }>;
};
const spec = JSON.parse(readFileSync(join(root, "_docs/arcane-openapi.json"), "utf8")) as {
  paths: Record<string, Record<string, Op>>;
  components: { schemas: Record<string, Schema> };
};
const resolve = (s: Schema | undefined): Schema | undefined =>
  s?.$ref ? spec.components.schemas[s.$ref.split("/").pop()!] : s;

const actual = await vi.importActual<typeof import("../../client/arcane-client.js")>("../../client/arcane-client.js");
const { rewriteLegacyPath } = actual;

/**
 * Fields of Arcane's types.CreateProject (types/project.go, v3.4.0), the JSON in
 * create-project's `project` part. The spec only says "JSON encoded project
 * configuration", so these come from the Go source.
 */
const CREATE_PROJECT_FIELDS = ["name", "composeContent", "envContent", "directory", "tags", "tagColors"];
const CREATE_PROJECT_REQUIRED = ["name", "composeContent"];

function findOp(method: string, path: string): { path: string; op: Op } | undefined {
  const v3 = rewriteLegacyPath(path);
  for (const [p, item] of Object.entries(spec.paths)) {
    const re = new RegExp("^" + p.replace(/\{[^}]+\}/g, "[^/]+") + "$");
    if (re.test(v3) && item[method.toLowerCase()]) return { path: p, op: item[method.toLowerCase()] };
  }
  return undefined;
}

const isStreamOp = (op: Op) => !op.responses["200"]?.content?.["application/json"];

// ---- Recording client ------------------------------------------------------

type Recorded = {
  kind: "json" | "form" | "stream";
  method: string;
  path: string;
  params?: Record<string, unknown>;
  body?: unknown;
};
const calls: Recorded[] = [];
const projectData = { id: "p1", name: "demo", path: "/app/data/projects/demo", status: "stopped" };
const mockClient = {
  get: vi.fn(),
  post: vi.fn(async (path: string, body?: unknown, params?: Record<string, unknown>) => {
    calls.push({ kind: "json", method: "POST", path, body, params });
    return { success: true, data: { message: "ok" } };
  }),
  put: vi.fn(async (path: string, body?: unknown, params?: Record<string, unknown>) => {
    calls.push({ kind: "json", method: "PUT", path, body, params });
    return { success: true, data: projectData };
  }),
  patch: vi.fn(async (path: string, body?: unknown, params?: Record<string, unknown>) => {
    calls.push({ kind: "json", method: "PATCH", path, body, params });
    return { success: true, data: projectData };
  }),
  delete: vi.fn(async (path: string, params?: Record<string, unknown>, body?: unknown) => {
    calls.push({ kind: "json", method: "DELETE", path, body, params });
    return { success: true, data: { message: "ok" } };
  }),
  postForm: vi.fn(async (path: string, form: FormData) => {
    calls.push({ kind: "form", method: "POST", path, body: form });
    return { success: true, data: projectData };
  }),
  postStream: vi.fn(async (path: string, params?: Record<string, unknown>, body?: unknown) => {
    calls.push({ kind: "stream", method: "POST", path, body, params });
    return { activityId: "act-1", frames: [{ activityId: "act-1" }, { done: true }] };
  }),
  getBaseUrl: vi.fn(() => "https://arcane.test"),
  getDefaultEnvironmentId: vi.fn(() => "0"),
};
vi.mock("../../client/arcane-client.js", async (orig) => ({
  ...(await orig<typeof import("../../client/arcane-client.js")>()),
  getArcaneClient: vi.fn(() => mockClient),
}));
vi.mock("../../utils/logger.js", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
const tools = new Map<string, { schema: Record<string, z.ZodTypeAny>; handler: Handler }>();

beforeAll(async () => {
  const { registerProjectTools } = await import("../../tools/project-tools.js");
  const server = {
    registerTool: (name: string, config: { inputSchema?: Record<string, z.ZodTypeAny> }, handler: Handler) => {
      tools.set(name, { schema: config.inputSchema ?? {}, handler });
      return { enable() {}, disable() {}, update() {}, remove() {}, enabled: true };
    },
  };
  registerProjectTools(server as unknown as Parameters<typeof registerProjectTools>[0]);
});
beforeEach(() => {
  calls.length = 0;
  for (const fn of Object.values(mockClient)) fn.mockClear();
});

// Every argument set, so optional fields reach the request too.
const fullArgs: Record<string, Record<string, unknown>> = {
  arcane_project_create: {
    environmentId: "0",
    name: "mcp-project-test",
    composeContent: "services:\n  sleeper:\n    image: alpine\n    command: sleep 3600\n",
    envContent: "FOO=bar\n",
    directory: "projects",
    tags: ["test"],
  },
  arcane_project_update: { environmentId: "0", projectId: "p1", composeContent: "services: {}\n", envContent: "", name: "renamed" },
  arcane_project_up: { environmentId: "0", projectId: "p1", forceRecreate: true, removeOrphans: true, build: false },
  arcane_project_down: { environmentId: "0", projectId: "p1" },
  arcane_project_restart: { environmentId: "0", projectId: "p1", services: ["web", "db"] },
  arcane_project_redeploy: { environmentId: "0", projectId: "p1", forceRecreate: true },
  arcane_project_destroy: { environmentId: "0", projectId: "p1", removeFiles: true, removeVolumes: false },
  arcane_project_pull_images: { environmentId: "0", projectId: "p1" },
  arcane_project_build: { environmentId: "0", projectId: "p1", services: ["app"] },
};

async function run(name: string, args = fullArgs[name]) {
  const tool = tools.get(name)!;
  const result = await tool.handler(z.object(tool.schema).parse(args));
  return { text: result.content[0].text, isError: result.isError, calls: [...calls] };
}

function checkRequest(c: Recorded): string[] {
  const problems: string[] = [];
  const found = findOp(c.method, c.path);
  if (!found) return [`${c.method} ${rewriteLegacyPath(c.path)}: no such operation in spec`];
  const { op } = found;
  const label = `${op.operationId}`;

  // Query parameters
  const accepted = new Map((op.parameters ?? []).filter((p) => p.in === "query").map((p) => [p.name, p.schema]));
  for (const [k, v] of Object.entries(c.params ?? {})) {
    if (v === undefined) continue;
    if (!accepted.has(k)) {
      problems.push(`${label}: query parameter "${k}" not accepted`);
      continue;
    }
    const schema = accepted.get(k);
    if (schema?.enum && !schema.enum.includes(v)) problems.push(`${label}: ${k}=${String(v)} not in ${schema.enum.join("|")}`);
  }
  for (const p of op.parameters ?? []) {
    if (p.in === "query" && (p as { required?: boolean }).required && c.params?.[p.name] === undefined) {
      problems.push(`${label}: required query parameter "${p.name}" missing`);
    }
  }

  // Stream vs JSON
  if (isStreamOp(op) && c.kind !== "stream") problems.push(`${label}: streams its result; call it with postStream`);
  if (!isStreamOp(op) && c.kind === "stream") problems.push(`${label}: returns JSON, not a stream`);

  // Body
  const content = op.requestBody?.content ?? {};
  if (c.kind === "form") {
    const schema = resolve(content["multipart/form-data"]?.schema);
    if (!schema) return [...problems, `${label}: does not take multipart/form-data`];
    const form = c.body as FormData;
    const parts = [...new Set([...form.keys()])];
    for (const r of schema.required ?? []) if (!form.has(r)) problems.push(`${label}: missing form part "${r}"`);
    for (const p of parts) if (!schema.properties?.[p]) problems.push(`${label}: unknown form part "${p}"`);
  } else {
    const hasBody = c.body !== undefined && !(typeof c.body === "object" && c.body && Object.keys(c.body).length === 0 && !op.requestBody);
    const schema = resolve(content["application/json"]?.schema);
    if (op.requestBody?.required && c.body === undefined) problems.push(`${label}: request body required`);
    if (hasBody && !schema) problems.push(`${label}: takes no JSON body`);
    if (hasBody && schema && c.body && typeof c.body === "object") {
      for (const k of Object.keys(c.body)) {
        if (!schema.properties?.[k]) problems.push(`${label}: body field "${k}" not in schema`);
      }
    }
  }
  return problems;
}

const WRITE_TOOLS = Object.keys(fullArgs);

describe("project write tools match the Arcane API spec", () => {
  it("covers every project write tool", () => {
    const registered = [...tools.keys()].filter((t) => !["arcane_project_list", "arcane_project_get", "arcane_project_get_counts"].includes(t));
    expect(registered.sort()).toEqual([...WRITE_TOOLS].sort());
  });

  it("static check: every project route, method and query parameter exists", () => {
    const sources = Object.fromEntries(
      readdirSync(join(root, "src/tools"))
        .filter((f) => f === "project-tools.ts")
        .map((f) => [f, readFileSync(join(root, "src/tools", f), "utf8")])
    );
    const projectCalls = extractToolCalls(sources);
    expect(new Set(projectCalls.map((c) => c.tool)).size).toBe(12);
    expect(checkContract(spec as never, projectCalls, rewriteLegacyPath)).toEqual([]);
  });

  it.each(WRITE_TOOLS)("%s sends a request the spec accepts", async (name) => {
    const { text, isError, calls: made } = await run(name);
    expect(isError, text).toBeFalsy();
    expect(made.length).toBe(1);
    expect(checkRequest(made[0])).toEqual([]);
    expect(text).not.toMatch(/\bundefined\b/);
  });
});

describe("arcane_project_create", () => {
  it("sends the project and manifest parts Arcane parses", async () => {
    const { calls: made } = await run("arcane_project_create");
    const form = made[0].body as FormData;
    expect(form.getAll("project")).toHaveLength(1);
    expect(form.getAll("manifest")).toHaveLength(1);

    const project = JSON.parse(form.get("project") as string);
    for (const k of Object.keys(project)) expect(CREATE_PROJECT_FIELDS).toContain(k);
    for (const k of CREATE_PROJECT_REQUIRED) expect(project[k]).toBeTruthy();
    expect(project).toEqual({
      name: "mcp-project-test",
      composeContent: fullArgs.arcane_project_create.composeContent,
      envContent: "FOO=bar\n",
      directory: "projects",
      tags: ["test"],
    });
    expect(JSON.parse(form.get("manifest") as string)).toEqual({ fileChanges: [] });
  });

  it("omits optional fields that were not given", async () => {
    const { calls: made } = await run("arcane_project_create", {
      environmentId: "0",
      name: "mcp-project-test",
      composeContent: "services: {}\n",
    });
    const project = JSON.parse((made[0].body as FormData).get("project") as string);
    expect(project).toEqual({ name: "mcp-project-test", composeContent: "services: {}\n" });
  });

  it("reports the created project from the CreateProjectResponse", async () => {
    const { text } = await run("arcane_project_create");
    expect(text).toContain("ID: p1");
    expect(text).toContain("Path: /app/data/projects/demo");
    expect(text).toContain("arcane_project_up");
  });

  it("no longer sends a JSON body (the v1 shape Arcane v3 rejects)", async () => {
    await run("arcane_project_create");
    expect(mockClient.post).not.toHaveBeenCalled();
    expect(mockClient.postForm).toHaveBeenCalledOnce();
  });
});

describe("other project write tools", () => {
  it("update uses PATCH and keeps an empty envContent (clears .env)", async () => {
    const { calls: made } = await run("arcane_project_update", { environmentId: "0", projectId: "p1", envContent: "" });
    expect(made[0].method).toBe("PATCH");
    expect(made[0].body).toEqual({ envContent: "" });
  });

  it("update with nothing to change is an error, not an empty PATCH", async () => {
    const { isError, calls: made } = await run("arcane_project_update", { environmentId: "0", projectId: "p1" });
    expect(isError).toBe(true);
    expect(made).toHaveLength(0);
  });

  it.each([
    ["arcane_project_up", "deploy", "up"],
    ["arcane_project_redeploy", "deploy", "redeploy"],
    ["arcane_project_pull_images", "deploy", "pull"],
    ["arcane_project_down", "", "down"],
    ["arcane_project_restart", "", "restart"],
  ])("%s calls the v3 %s action=%s route", async (name, suffix, action) => {
    const { calls: made } = await run(name);
    expect(rewriteLegacyPath(made[0].path)).toBe(`/agents/0/projects/p1${suffix ? `/${suffix}` : ""}`);
    expect(made[0].params?.action).toBe(action);
  });

  it("restart passes service names as the services query list", async () => {
    const { calls: made } = await run("arcane_project_restart");
    expect(made[0].params?.services).toEqual(["web", "db"]);
  });

  it("destroy sends removeFiles/removeVolumes in the body, not the query", async () => {
    const { calls: made } = await run("arcane_project_destroy");
    expect(made[0].params).toBeUndefined();
    expect(made[0].body).toEqual({ removeFiles: true, removeVolumes: false });
  });

  it("destroy defaults to keeping files and volumes", async () => {
    const { calls: made } = await run("arcane_project_destroy", { environmentId: "0", projectId: "p1" });
    expect(made[0].body).toEqual({ removeFiles: false, removeVolumes: false });
  });

  it("deploy sends only the options that were set", async () => {
    const { calls: made } = await run("arcane_project_up", { environmentId: "0", projectId: "p1" });
    expect(made[0].body).toEqual({});
  });

  it("a failed stream surfaces as a tool error", async () => {
    const { ArcaneApiError } = await import("../../utils/error-handler.js");
    mockClient.postStream.mockRejectedValueOnce(new ArcaneApiError("compose up failed: port in use", 500, "OPERATION_FAILED"));
    const { isError, text } = await run("arcane_project_up");
    expect(isError).toBe(true);
    expect(text).toContain("port in use");
  });
});
