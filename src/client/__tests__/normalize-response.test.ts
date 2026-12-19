import { describe, it, expect } from "vitest";
import { normalizeV3Response } from "../arcane-client.js";

describe("normalizeV3Response (Arcane v3 response shapes)", () => {
  it("copies pagination.totalItems to pagination.total", () => {
    const body = { data: [], pagination: { totalItems: 7, totalPages: 1, currentPage: 1, itemsPerPage: 20 } };
    expect(normalizeV3Response(body)).toMatchObject({ pagination: { total: 7, totalItems: 7 } });
  });

  it("keeps an existing pagination.total", () => {
    const body = { data: [], pagination: { total: 3, totalItems: 9 } };
    expect((normalizeV3Response(body) as { pagination: { total: number } }).pagination.total).toBe(3);
  });

  it("derives container name from Docker's names array", () => {
    const body = { data: [{ id: "a", names: ["/arcane-mcp"] }, { id: "b", names: [] }, { id: "c", name: "kept", names: ["/x"] }] };
    const out = normalizeV3Response(body) as { data: Array<{ name?: string }> };
    expect(out.data.map((d) => d.name)).toEqual(["arcane-mcp", undefined, "kept"]);
  });

  it("handles a single object in data", () => {
    const out = normalizeV3Response({ data: { id: "a", names: ["/web"] } }) as { data: { name: string } };
    expect(out.data.name).toBe("web");
  });

  it("passes through non-objects and arrays", () => {
    expect(normalizeV3Response(null)).toBeNull();
    expect(normalizeV3Response("ok")).toBe("ok");
    expect(normalizeV3Response([1, 2])).toEqual([1, 2]);
  });
});
