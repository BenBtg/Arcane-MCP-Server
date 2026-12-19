/**
 * Shared formatting utilities for Arcane MCP Server
 */

import {
  BYTES_PER_GB,
  BYTES_PER_MB,
  BYTES_PER_KB,
  PATH_PARAM_KEY_PATTERN,
  UNSAFE_PATH_SEGMENT_CHARS,
} from "../constants.js";

/**
 * Format bytes into a human-readable size string.
 * Returns "unknown" for undefined/null/zero values when allowUnknown is true.
 *
 * Examples: "1.23 GB", "456.78 MB", "12.34 KB"
 */
export function formatSize(bytes: number | undefined | null, allowUnknown = false): string {
  if (bytes === undefined || bytes === null || (allowUnknown && !bytes)) {
    return "unknown";
  }
  if (bytes >= BYTES_PER_GB) return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
  if (bytes >= BYTES_PER_MB) return `${(bytes / BYTES_PER_MB).toFixed(2)} MB`;
  if (bytes >= BYTES_PER_KB) return `${(bytes / BYTES_PER_KB).toFixed(2)} KB`;
  return `${bytes} B`;
}

/**
 * Format bytes into a compact size string (for directory listings, etc.).
 *
 * Examples: "1.2G", "456.8M", "12.3K", "789B"
 */
export function formatSizeCompact(bytes: number): string {
  if (bytes >= BYTES_PER_GB) return `${(bytes / BYTES_PER_GB).toFixed(1)}G`;
  if (bytes >= BYTES_PER_MB) return `${(bytes / BYTES_PER_MB).toFixed(1)}M`;
  if (bytes >= BYTES_PER_KB) return `${(bytes / BYTES_PER_KB).toFixed(1)}K`;
  return `${bytes}B`;
}

/**
 * Format bytes as MB only (for simple size displays).
 *
 * Example: "12.34 MB"
 */
export function formatSizeMB(bytes: number): string {
  return `${(bytes / BYTES_PER_MB).toFixed(2)} MB`;
}

/**
 * Format bytes as GB only (for large size displays).
 *
 * Example: "1.23 GB"
 */
export function formatSizeGB(bytes: number): string {
  return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
}

/**
 * Validate a file path parameter to prevent path traversal attacks.
 * Rejects paths containing ".." sequences.
 */
export function validatePath(path: string): string {
  if (path.includes("..")) {
    throw new Error("Path traversal not allowed: path cannot contain '..'");
  }
  return path;
}

/**
 * Validate a value that will be interpolated as a single URL path segment
 * (e.g. a container or environment ID). Rejects anything that could change
 * which API endpoint is called: "/", "\\", "?", "#", "%", and "." / "..".
 */
export function validatePathSegment(value: string, name = "id"): string {
  if (value === "" || value === "." || value === ".." || UNSAFE_PATH_SEGMENT_CHARS.test(value)) {
    throw new Error(
      `Invalid ${name}: must be a single path segment without '/', '\\', '?', '#', '%' or '..'`
    );
  }
  return value;
}

/**
 * Validate every tool parameter that is used as a URL path segment
 * (keys matching PATH_PARAM_KEY_PATTERN, e.g. environmentId, containerId, volumeName).
 */
export function validatePathParams(params: unknown): void {
  if (!params || typeof params !== "object") return;
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (typeof value === "string" && PATH_PARAM_KEY_PATTERN.test(key)) {
      validatePathSegment(value, key);
    }
  }
}

/**
 * Validate a full API path before it is sent. Defence in depth for paths
 * built outside toolHandler: rejects ".", ".." and empty segments, and any
 * query, fragment, backslash or percent-encoding inside the path.
 */
export function validateApiPath(path: string): string {
  if (!path.startsWith("/") || /[\\?#%]/.test(path)) {
    throw new Error(`Invalid API path: ${path}`);
  }
  const segments = path.slice(1).split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new Error(`Invalid API path: ${path}`);
  }
  return path;
}

/**
 * Format a timestamp that may be Unix seconds (Docker / Arcane v3 summaries) or a date string.
 */
export function formatTimestamp(value: unknown): string {
  if (value === undefined || value === null || value === "") return "N/A";
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 1e12 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  return String(value);
}

/**
 * Total for a "Found N ..." line from an Arcane v3 pagination block. Endpoints
 * that skip counting report totalItems as -1; fall back to the rows returned.
 */
export function totalOf(pagination: { totalItems?: number } | undefined, returned: number): number {
  const t = pagination?.totalItems;
  return typeof t === "number" && t >= 0 ? t : returned;
}
