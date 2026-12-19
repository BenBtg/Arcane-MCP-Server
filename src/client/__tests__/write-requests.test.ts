import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../config.js", () => ({
  getConfig: () => ({ baseUrl: "https://arcane.test", timeout: 30000, skipSslVerify: false }),
}));
vi.mock("../../auth/auth-manager.js", () => ({
  getAuthManager: () => ({ getAuthHeaders: async () => ({ "X-API-Key": "k" }) }),
}));
vi.mock("../../utils/logger.js", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { ArcaneClient, parseOperationStream } from "../arcane-client.js";
import { ArcaneApiError } from "../../utils/error-handler.js";

describe("parseOperationStream", () => {
  it("returns frames and the activity ID when the stream ends with done", () => {
    const r = parseOperationStream('{"type":"activity","activityId":"a1"}\n{"status":"Pulling"}\n{"done":true}\n');
    expect(r.activityId).toBe("a1");
    expect(r.frames).toHaveLength(3);
  });

  it("throws the stream's error line (Arcane still answered 200)", () => {
    expect(() => parseOperationStream('{"activityId":"a1"}\n{"error":"port is already allocated"}\n')).toThrow(
      "port is already allocated"
    );
  });

  it("throws when the stream ends without done or error", () => {
    expect(() => parseOperationStream('{"activityId":"a1"}\n{"status":"Starting"}\n')).toThrow(ArcaneApiError);
  });

  it("skips lines that are not JSON", () => {
    expect(parseOperationStream('plain text\n{"done":true}').frames).toEqual([{ done: true }]);
  });
});

describe("ArcaneClient write requests", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("postForm sends FormData without a JSON content type, and does not retry", async () => {
    fetchMock.mockResolvedValue(json({ title: "Bad Gateway", detail: "upstream" }, 502));
    const form = new FormData();
    form.append("project", "{}");
    await expect(new ArcaneClient().postForm("/environments/0/projects", form)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://arcane.test/api/agents/0/projects");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(form);
    expect(init.headers["Content-Type"]).toBeUndefined();
  });

  it("postStream sends query + JSON body and resolves on done", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"activityId":"a1"}\n{"done":true}\n', { headers: { "content-type": "application/x-json-stream" } })
    );
    const r = await new ArcaneClient().postStream("/environments/0/projects/p1/deploy", { action: "up" }, { forceRecreate: true });
    expect(r.activityId).toBe("a1");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://arcane.test/api/agents/0/projects/p1/deploy?action=up");
    expect(JSON.parse(init.body)).toEqual({ forceRecreate: true });
  });

  it("postStream rejects when the operation fails mid-stream", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"activityId":"a1"}\n{"error":"no such image"}\n', { headers: { "content-type": "application/x-json-stream" } })
    );
    await expect(new ArcaneClient().postStream("/environments/0/projects/p1/deploy", { action: "up" })).rejects.toThrow("no such image");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("array query params are sent as repeated keys", async () => {
    fetchMock.mockResolvedValue(json({ success: true, data: { message: "ok" } }));
    await new ArcaneClient().post("/environments/0/projects/p1", undefined, { action: "restart", services: ["web", "db"] });
    expect(fetchMock.mock.calls[0][0]).toBe("https://arcane.test/api/agents/0/projects/p1?action=restart&services=web&services=db");
  });

  it("delete can send a JSON body", async () => {
    fetchMock.mockResolvedValue(json({ success: true, data: { message: "ok" } }));
    await new ArcaneClient().delete("/environments/0/projects/p1", undefined, { removeFiles: true, removeVolumes: false });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://arcane.test/api/agents/0/projects/p1");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(init.body)).toEqual({ removeFiles: true, removeVolumes: false });
  });
});
