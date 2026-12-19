/**
 * API contract check: every tool's HTTP method, path and query parameters must
 * exist in Arcane's OpenAPI spec (see ARCANE_API_TARGET). Used by the unit test
 * against the vendored spec and by the weekly drift job against newer releases.
 */

export interface ToolCall {
  tool: string;
  method: string;
  /** Path as written in the tool, template expressions replaced by `{}`. */
  path: string;
  queryKeys: string[];
}

export interface ContractFailure {
  tool: string;
  call: string;
  reason: string;
}

interface OpenApiParameter { name?: string; in?: string; $ref?: string }
interface OpenApiOperation { parameters?: OpenApiParameter[] }
export interface OpenApiSpec {
  paths: Record<string, Record<string, OpenApiOperation>>;
  components?: { parameters?: Record<string, OpenApiParameter> };
}

const CALL_RE =
  /client\.(get|post|put|patch|delete|postStream|postForm)(?:<[\s\S]*?>)?\(\s*[`"](\/[^`"]*)[`"]\s*(?:,\s*(?:(\{[^}]*\})|undefined)(?:\s*,\s*(\{[^}]*\}))?)?/g;

/** Extract the client calls each tool makes, from tool module source text. */
export function extractToolCalls(sources: Record<string, string>): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const src of Object.values(sources)) {
    const parts = src.split(/(?:register|registerTool)\(\s*"(arcane_[a-z0-9_]+)"/);
    for (let i = 1; i < parts.length; i += 2) {
      const tool = parts[i];
      for (const m of parts[i + 1].matchAll(CALL_RE)) {
        const fn = m[1];
        const method = fn === "postStream" || fn === "postForm" ? "POST" : fn.toUpperCase();
        const path = m[2].replace(/\$\{[^}]+\}/g, "{}");
        // Query params: second argument of get/delete/postStream, third of post/put/patch.
        const queryKeys =
          fn === "get" || fn === "delete" || fn === "postStream"
            ? objectKeys(m[3])
            : fn === "post" || fn === "put" || fn === "patch"
              ? objectKeys(m[4])
              : [];
        calls.push({ tool, method, path, queryKeys });
      }
    }
  }
  return calls;
}

function objectKeys(literal: string | undefined): string[] {
  if (!literal) return [];
  return literal
    .slice(1, -1)
    .split(",")
    .map((p) => p.split(":")[0].trim())
    .filter((k) => /^[A-Za-z_]\w*$/.test(k));
}

const normalize = (p: string) => p.replace(/\{[^}]*\}/g, "{}").replace(/\/0(?=\/|$)/g, "/{}");

/** Check calls against the spec. `rewrite` maps the tool's v1 paths to v3 (rewriteLegacyPath). */
export function checkContract(
  spec: OpenApiSpec,
  calls: ToolCall[],
  rewrite: (p: string) => string = (p) => p
): ContractFailure[] {
  const ops = new Map<string, OpenApiOperation>();
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      ops.set(`${method.toUpperCase()} ${normalize(path)}`, op);
    }
  }
  const failures: ContractFailure[] = [];
  for (const c of calls) {
    const v3 = rewrite(c.path.replace(/\{\}/g, "x")).replace(/\/x(?=\/|$)/g, "/{}");
    const key = `${c.method} ${normalize(v3)}`;
    const label = `${c.method} ${v3}`;
    const op = ops.get(key);
    if (!op) {
      failures.push({ tool: c.tool, call: label, reason: "no such operation in spec" });
      continue;
    }
    const accepted = new Set(
      (op.parameters || [])
        .map((p) => (p.$ref ? spec.components?.parameters?.[p.$ref.split("/").pop()!] : p))
        .filter((p): p is OpenApiParameter => Boolean(p) && p!.in === "query")
        .map((p) => p.name)
    );
    for (const k of c.queryKeys) {
      if (!accepted.has(k)) failures.push({ tool: c.tool, call: label, reason: `query parameter "${k}" not accepted` });
    }
  }
  return failures;
}
