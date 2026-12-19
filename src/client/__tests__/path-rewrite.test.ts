import { describe, it, expect } from "vitest";
import { rewriteLegacyPath } from "../arcane-client.js";

describe("rewriteLegacyPath (Arcane v1 paths -> v3 routes)", () => {
  it.each([
    ["/environments", "/agents"],
    ["/environments/0", "/agents/0"],
    ["/environments/0/containers", "/agents/0/containers"],
    ["/environments/0/containers/abc", "/agents/0/containers/abc"],
    ["/environments/0/system/docker-info", "/agents/0/system/docker/info"],
    ["/environments/0/image-updates/summary", "/agents/0/images/updates/summary"],
    ["/environments/0/image-updates/check", "/agents/0/images/updates/check"],
    ["/environments/0/job-schedules", "/agents/0/jobs/schedules"],
    ["/environments/0/vulnerabilities/scanner-status", "/agents/0/vulnerabilities/scanner"],
    ["/environments/0/images/img1/vulnerabilities/result", "/agents/0/images/img1/vulnerabilities"],
    ["/environments/0/gitops-syncs", "/agents/0/gitops/syncs"],
    ["/environments/0/gitops-syncs/s1", "/agents/0/gitops/syncs/s1"],
    ["/events/environment/0", "/events/agent/0"],
    ["/customize/categories", "/settings/categories"],
    ["/customize/search", "/settings/search"],
    ["/customize/git-repositories", "/gitops/repositories"],
    ["/container-registries/r1", "/registries/r1"],
    ["/api-keys", "/apikeys"],
    ["/git-repositories/g1", "/gitops/repositories/g1"],
    ["/environments/0/vulnerabilities/image-options", "/agents/0/vulnerabilities/images"],
    ["/environments/0/builds/browse/content", "/agents/0/builds/workspace/file"],
    ["/environments/0/volumes/data/backups/b1/files", "/agents/0/volumes/backups/b1/files"],
    ["/environments/0/gitops-syncs/s1/status", "/agents/0/gitops/syncs/s1"],
    ["/environments/0/notifications/settings", "/notifications/settings"],
    ["/settings/public", "/agents/0/settings/public"],
    ["/templates/variables", "/agents/0/templates/variables"],
  ])("%s -> %s", (from, to) => {
    expect(rewriteLegacyPath(from)).toBe(to);
  });

  it.each(["/health", "/version", "/users", "/templates", "/settings", "/environmentsX", "/events"])(
    "leaves %s unchanged",
    (p) => {
      expect(rewriteLegacyPath(p)).toBe(p);
    }
  );
});
