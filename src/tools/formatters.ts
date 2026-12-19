/**
 * Formatters shared by more than one tool module, typed from the Arcane v3 spec.
 */
import type { Schemas } from "../types/v3.js";
import { formatSizeGB } from "../utils/format.js";

/** Docker `info` as Arcane v3 returns it (Docker's own capitalised keys). */
export function formatDockerInfo(info: Schemas["DockerInfo"], title = "Docker System Info:"): string {
  return [
    title,
    `  Name: ${info.Name}`,
    `  Version: ${info.ServerVersion} (API ${info.apiVersion})`,
    `  OS: ${info.OperatingSystem} (${info.OSType}, kernel ${info.KernelVersion})`,
    `  Architecture: ${info.Architecture}`,
    `  Storage Driver: ${info.Driver}`,
    `  CPUs: ${info.NCPU}`,
    `  Memory: ${formatSizeGB(info.MemTotal)}`,
    `  Containers: ${info.Containers} (${info.ContainersRunning} running, ${info.ContainersPaused} paused, ${info.ContainersStopped} stopped)`,
    `  Images: ${info.Images}`,
  ].join("\n");
}

export function formatImageUpdateSummary(s: Schemas["ImageUpdateSummary"]): string {
  return [
    "Image Update Summary:",
    `  Total Images: ${s.totalImages}`,
    `  With updates: ${s.imagesWithUpdates}`,
    `  Digest-only updates: ${s.digestUpdates}`,
    `  Check errors: ${s.errorsCount}`,
  ].join("\n");
}

/** Arcane v3 settings snapshot. Values marked sensitive are never printed. */
export function formatSettingsSnapshot(snap: Schemas["SettingsSnapshot"], title: string): string {
  const settings = snap.settings ?? [];
  if (settings.length === 0) return `${title}\n  (none)`;
  const lines = [title + (snap.readOnly ? " (read-only)" : "") + "\n"];
  for (const s of settings) {
    const value = s.sensitive ? (s.value ? "<redacted>" : "<not set>") : s.value;
    const flags = [s.source !== "default" ? s.source : "", s.locked ? "locked" : ""].filter(Boolean).join(", ");
    lines.push(`  ${s.key}: ${value}${flags ? ` (${flags})` : ""}`);
  }
  return lines.join("\n");
}

/** Arcane v3 user. Roles are per-environment assignments; never prints secrets. */
export function formatUser(user: Schemas["User"], indent: string): string {
  const roles = (user.roleAssignments ?? [])
    .map((r) => `${r.roleName ?? r.roleId}${r.environmentId ? ` @ env ${r.environmentId}` : ""}`)
    .join(", ");
  const lines = [
    `${indent.length > 2 ? "" : "User: "}${user.username ?? user.id}${user.displayName ? ` (${user.displayName})` : ""}`,
    `${indent}ID: ${user.id}`,
    `${indent}Admin: ${user.isGlobalAdmin ? "Yes" : "No"}`,
    `${indent}Roles: ${roles || "none"}`,
    `${indent}Disabled: ${user.disabled ? "Yes" : "No"}`,
    `${indent}Created: ${user.createdAt ?? "N/A"}`,
    `${indent}Last Login: ${user.lastLogin ?? "Never"}`,
  ];
  if (user.oidcSubjectId) lines.push(`${indent}Sign-in: OIDC`);
  else if (user.ldapId) lines.push(`${indent}Sign-in: LDAP`);
  return lines.join("\n");
}

const SEVERITY_ORDER = ["critical", "high", "medium", "low", "unknown"];

/** Sort key: critical first. */
export function severityRank(severity: string): number {
  const i = SEVERITY_ORDER.indexOf(severity.toLowerCase());
  return i === -1 ? SEVERITY_ORDER.length : i;
}

export function formatSeverity(s: Schemas["VulnerabilitySeveritySummary"] | undefined): string {
  if (!s) return "No vulnerability counts";
  return `Total ${s.total}: ${s.critical} critical, ${s.high} high, ${s.medium} medium, ${s.low} low, ${s.unknown} unknown`;
}

export function formatVulnerability(
  v: Schemas["Vulnerability"] | Schemas["VulnerabilityWithImage"],
  image?: string
): string {
  const lines = [`[${v.severity.toUpperCase()}] ${v.vulnerabilityId}${v.title ? `: ${v.title}` : ""}`];
  lines.push(`    Package: ${v.pkgName} ${v.installedVersion}${v.fixedVersion ? ` (fixed in ${v.fixedVersion})` : " (no fix)"}`);
  if (image) lines.push(`    Image: ${image}`);
  if (v.cvss?.v3Score !== undefined) lines.push(`    CVSS v3: ${v.cvss.v3Score}`);
  if ("ignored" in v && v.ignored) lines.push("    Ignored: Yes");
  return lines.join("\n");
}
