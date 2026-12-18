import { describe, it, expect, vi } from "vitest";
import { validatePathSegment, validatePathParams, validateApiPath } from "../format.js";

vi.mock("../../client/arcane-client.js", () => ({
  getArcaneClient: vi.fn(() => ({})),
}));

import { toolHandler } from "../tool-helpers.js";

describe("validatePathSegment", () => {
  it.each(["abc123", "sha256:deadbeef", "my-volume_1", "a.b", "0"])("accepts %s", (v) => {
    expect(validatePathSegment(v)).toBe(v);
  });

  it.each(["", ".", "..", "../users", "abc/stop", "a\\b", "a?x=1", "a#frag", "%2e%2e", "a%2fb"])(
    "rejects %j",
    (v) => {
      expect(() => validatePathSegment(v)).toThrow(/Invalid/);
    }
  );
});

describe("validatePathParams", () => {
  it("checks keys ending in Id plus volumeName and provider", () => {
    expect(() => validatePathParams({ environmentId: "0", containerId: "../../users" })).toThrow(/containerId/);
    expect(() => validatePathParams({ volumeName: "v/backups" })).toThrow(/volumeName/);
    expect(() => validatePathParams({ provider: "a?b" })).toThrow(/provider/);
  });

  it("ignores non-path params and non-string values", () => {
    expect(() =>
      validatePathParams({ environmentId: "0", search: "a/b?c", path: "/data/x", limit: 5, containerIds: ["a/b"] })
    ).not.toThrow();
    expect(() => validatePathParams(undefined)).not.toThrow();
  });
});

describe("validateApiPath", () => {
  it("accepts normal paths", () => {
    expect(validateApiPath("/environments/0/containers/abc")).toBe("/environments/0/containers/abc");
    expect(validateApiPath("/templates/variables")).toBe("/templates/variables");
  });

  it.each([
    "/environments/0/containers/../../../users",
    "/environments/0/containers/./x",
    "/environments//containers",
    "/environments/0/",
    "/users?admin=1",
    "/users#x",
    "/a\\b",
    "/a/%2e%2e/b",
    "relative/path",
  ])("rejects %s", (p) => {
    expect(() => validateApiPath(p)).toThrow(/Invalid API path/);
  });
});

describe("toolHandler path validation", () => {
  it("returns an error result without calling the tool for unsafe IDs", async () => {
    const fn = vi.fn(async () => "ok");
    const result = await toolHandler(fn)({ environmentId: "0", containerId: "../../../users" });
    expect(fn).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({ type: "text" });
  });

  it("passes safe IDs through", async () => {
    const fn = vi.fn(async () => "ok");
    const result = await toolHandler(fn)({ environmentId: "0", containerId: "abc123" });
    expect(fn).toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
  });
});
