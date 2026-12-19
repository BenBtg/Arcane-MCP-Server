import { describe, it, expect, vi, beforeEach } from "vitest";

// Responses below are shaped like Arcane v3 (commit 576a007) and go through the
// real normalizeV3Response, as they would in ArcaneClient.request.
const actual = await vi.importActual<typeof import("../../client/arcane-client.js")>(
  "../../client/arcane-client.js"
);
const { normalizeV3Response } = actual;

const mockClient = {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
  getBaseUrl: vi.fn(() => "https://arcane.test"),
  getDefaultEnvironmentId: vi.fn(() => "0"),
};

vi.mock("../../client/arcane-client.js", () => ({
  getArcaneClient: vi.fn(() => mockClient),
}));
vi.mock("../../utils/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { registerContainerTools } from "../container-tools.js";
import { registerEnvironmentTools } from "../environment-tools.js";
import { registerImageTools } from "../image-tools.js";
import { registerNetworkTools } from "../network-tools.js";
import { registerProjectTools } from "../project-tools.js";
import { registerVolumeTools } from "../volume-tools.js";

type Handler = (p: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
const tools = new Map<string, Handler>();
const server = {
  registerTool: (name: string, _c: unknown, h: Handler) => tools.set(name, h),
} as unknown as Parameters<typeof registerContainerTools>[0];

const v3Pagination = (n: number) => ({ totalPages: 1, totalItems: n, currentPage: 1, itemsPerPage: 20, hasNextPage: false });
const respond = (body: unknown) => mockClient.get.mockResolvedValueOnce(normalizeV3Response(structuredClone(body)));
const run = async (name: string, params: Record<string, unknown> = {}) => {
  const res = await tools.get(name)!({ environmentId: "0", start: 0, limit: 20, order: "asc", ...params });
  expect(res.isError).toBeUndefined();
  const text = res.content[0].text;
  expect(text).not.toContain("undefined");
  expect(text).not.toContain("[object Object]");
  return text;
};

beforeEach(() => {
  vi.clearAllMocks();
  tools.clear();
  for (const reg of [registerContainerTools, registerEnvironmentTools, registerImageTools, registerNetworkTools, registerProjectTools, registerVolumeTools]) {
    reg(server);
  }
});

describe("Arcane v3 response formatting", () => {
  it("container list uses names[] and totalItems", async () => {
    respond({
      success: true,
      data: [
        { id: "abcdef1234567890", names: ["/arcane-mcp"], image: "ghcr.io/benbtg/arcane-mcp-server:latest", state: "running", status: "Up 2 hours", created: 1766050000, ports: [] },
        { id: "0123456789abcdef", names: ["/old"], image: "nginx", state: "exited", status: "Exited (0)", created: 1766050000, ports: [{ privatePort: 80, publicPort: 8080, type: "tcp" }] },
      ],
      pagination: v3Pagination(2),
    });
    const text = await run("arcane_container_list", { includeInternal: false });
    expect(text).toContain("Found 2 containers");
    expect(text).toContain("[RUNNING] arcane-mcp");
    expect(text).toContain("[EXITED] old");
    expect(text).toContain("8080:80/tcp");
  });

  it("container get reads the v3 state object", async () => {
    respond({
      success: true,
      data: {
        id: "abcdef", name: "arcane-mcp", image: "img", created: "2026-12-18T23:00:00Z", ports: [], labels: {},
        state: { status: "running", running: true, startedAt: "2026-12-19T00:00:00Z", health: { status: "healthy" } },
      },
    });
    const text = await run("arcane_container_get", { containerId: "abcdef" });
    expect(text).toContain("State: running");
    expect(text).toContain("Health: healthy");
    expect(text).toContain("Started: 2026-12-19T00:00:00Z");
  });

  it("environment list shows the total", async () => {
    respond({ success: true, data: [{ id: "0", name: "Local Docker", apiUrl: "unix:///var/run/docker.sock", status: "online", enabled: true }], pagination: v3Pagination(1) });
    const text = await run("arcane_environment_list");
    expect(text).toContain("Found 1 environments");
    expect(text).toContain("Local Docker");
  });

  it("image list formats unix created time", async () => {
    respond({ success: true, data: [{ id: "sha256:0123456789abcdef0123", repo: "nginx", tag: "latest", repoTags: ["nginx:latest"], repoDigests: [], created: 1766050000, size: 1048576, inUse: true }], pagination: v3Pagination(1) });
    const text = await run("arcane_image_list");
    expect(text).toContain("Found 1 images");
    expect(text).toContain("nginx:latest");
    expect(text).toContain(new Date(1766050000 * 1000).toISOString());
  });

  it("volume list maps Docker UsageData keys", async () => {
    respond({ success: true, data: [{ id: "data", name: "data", driver: "local", mountpoint: "/var/lib/docker/volumes/data/_data", scope: "local", createdAt: "2026-12-18T00:00:00Z", containers: [], size: 2048, inUse: true, usageData: { Size: 2048, RefCount: 1 } }], pagination: v3Pagination(1) });
    const text = await run("arcane_volume_list");
    expect(text).toContain("Found 1 volumes");
    expect(text).toContain("Containers: 1");
  });

  it("network list and get handle v3 shapes", async () => {
    respond({ success: true, data: [{ id: "0123456789abcdef", name: "bridge", driver: "bridge", scope: "local", created: "2026-12-18T00:00:00Z", ipam: { config: [{ subnet: "172.17.0.0/16" }] }, inUse: true, isDefault: true }], pagination: v3Pagination(1) });
    let text = await run("arcane_network_list");
    expect(text).toContain("Found 1 networks");
    expect(text).toContain("172.17.0.0/16");

    respond({ success: true, data: { id: "0123456789abcdef", name: "bridge", driver: "bridge", scope: "local", internal: false, attachable: false, ipam: { config: [{ subnet: "172.17.0.0/16", gateway: "172.17.0.1" }] }, containers: { abc: { Name: "arcane-mcp", EndpointID: "e", IPv4Address: "172.17.0.2/16" } } } });
    text = await run("arcane_network_get", { networkId: "0123456789abcdef" });
    expect(text).toContain("arcane-mcp (172.17.0.2/16)");
  });

  it("project list and get use runtimeServices and counts", async () => {
    const project = {
      id: "p1", name: "arcane-mcp", path: "/app/data/projects/arcane-mcp", status: "partially running",
      createdAt: "2026-12-18", updatedAt: "2026-12-19", serviceCount: 2, runningCount: 1,
      services: [{ name: "arcane-mcp", image: "x" }, { name: "cloudflared", image: "y" }],
    };
    respond({ success: true, data: [project], pagination: v3Pagination(1) });
    let text = await run("arcane_project_list");
    expect(text).toContain("Found 1 projects");
    expect(text).toContain("[PARTIALLY RUNNING] arcane-mcp");
    expect(text).toContain("Services: 1/2 running");
    expect(text).toContain("- cloudflared");

    respond({ success: true, data: { ...project, runtimeServices: [{ name: "arcane-mcp", status: "running", health: "healthy" }, { name: "cloudflared", status: "exited" }] } });
    text = await run("arcane_project_get", { projectId: "p1" });
    expect(text).toContain("Running: 1/2 services");
    expect(text).toContain("- arcane-mcp: running, healthy");
    expect(text).toContain("- cloudflared: exited");
  });
});
