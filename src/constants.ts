/**
 * Shared constants for Arcane MCP Server
 */

// ============= Timing Constants =============

/** Token refresh buffer - refresh 1 minute before expiry */
export const TOKEN_REFRESH_BUFFER_MS = 60 * 1000;

/** Default HTTP request timeout */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30000;

/**
 * Timeout for streamed project operations (deploy, redeploy, image pull, build).
 * Arcane holds the response open until the operation finishes.
 */
export const PROJECT_STREAM_TIMEOUT_MS = 10 * 60 * 1000;

/** Session timeout - 30 minutes of inactivity */
export const SESSION_TIMEOUT_MS = 30 * 60 * 1000;

/** Session cleanup interval - check every minute */
export const SESSION_CLEANUP_INTERVAL_MS = 60 * 1000;

// ============= Limits =============

/** Maximum concurrent sessions */
export const MAX_SESSIONS = 100;

/** Maximum response body size (10MB) */
export const MAX_RESPONSE_SIZE = 10 * 1024 * 1024;

/** Maximum retries for transient failures */
export const MAX_RETRIES = 3;

/** Base delay for exponential backoff retry (1 second) */
export const RETRY_BASE_DELAY_MS = 1000;

// ============= Time Conversions =============

/** Seconds per hour */
export const SECONDS_PER_HOUR = 3600;

// ============= Size Formatting =============

/** Bytes per gigabyte */
export const BYTES_PER_GB = 1e9;

/** Bytes per megabyte */
export const BYTES_PER_MB = 1e6;

/** Bytes per kilobyte */
export const BYTES_PER_KB = 1e3;

// ============= Docker Display =============

/** Docker short ID length (standard 12-char truncation) */
export const DOCKER_SHORT_ID_LENGTH = 12;

/** Length of "sha256:" prefix in Docker image IDs */
export const DOCKER_DIGEST_PREFIX_LENGTH = 7;

// ============= Display Limits =============

/** Maximum labels to show in detail views */
export const MAX_DISPLAY_LABELS = 10;

/** Maximum events to show in list views */
export const MAX_DISPLAY_EVENTS = 20;

/** Maximum services to show in project previews */
export const MAX_DISPLAY_SERVICES = 5;

// ============= HTTP Status Codes =============

/** HTTP status codes that should trigger automatic retry */
export const RETRYABLE_STATUS_CODES = [429, 502, 503, 504];

// ============= MCP Protocol =============

/** Current MCP protocol version */
export const MCP_PROTOCOL_VERSION = "2025-11-25";

/** Supported MCP protocol versions */
export const SUPPORTED_MCP_VERSIONS = ["2025-11-25", "2025-03-26"] as const;

// ============= Defaults =============

/** Default pagination limit */
export const DEFAULT_PAGINATION_LIMIT = 20;

/** Default pagination start */
export const DEFAULT_PAGINATION_START = 0;

/** Default sort order */
export const DEFAULT_SORT_ORDER = "asc" as const;


// ============= Path Safety =============

/**
 * Tool parameter names whose values are interpolated into API URL paths.
 * Any key ending in "Id", plus a few named exceptions.
 */
export const PATH_PARAM_KEY_PATTERN = /(Id|^volumeName|^provider)$/;

/** Characters that must never appear in a single URL path segment taken from tool input. */
export const UNSAFE_PATH_SEGMENT_CHARS = /[/\\?#%]/;

// ============= Arcane API compatibility =============

/**
 * The tools were written against Arcane API v1.x. Arcane v3 renamed and moved
 * routes (e.g. /environments/{id}/... became /agents/{id}/...). ArcaneClient
 * rewrites legacy paths to their v3 equivalents before sending, so the tool
 * modules stay identical to upstream. Rules are tried in order; the first
 * match wins. Checked against Arcane commit 576a007 (2026-12-18).
 */
export const LEGACY_PATH_REWRITES: ReadonlyArray<readonly [RegExp, string]> = [
  // Specific routes that moved within an environment (checked first)
  [/^\/environments\/([^/]+)\/vulnerabilities\/image-options$/, "/agents/$1/vulnerabilities/images"],
  [/^\/environments\/([^/]+)\/builds\/browse\/content$/, "/agents/$1/builds/workspace/file"],
  [/^\/environments\/([^/]+)\/volumes\/[^/]+\/backups\/([^/]+)\/files$/, "/agents/$1/volumes/backups/$2/files"],
  [/^\/environments\/([^/]+)\/gitops-syncs\/([^/]+)\/status$/, "/agents/$1/gitops/syncs/$2"],
  [/^\/environments\/[^/]+\/notifications\/settings$/, "/notifications/settings"],
  [/^\/environments\/([^/]+)\/system\/docker-info$/, "/agents/$1/system/docker/info"],
  [/^\/environments\/([^/]+)\/image-updates\/(summary|check)$/, "/agents/$1/images/updates/$2"],
  [/^\/environments\/([^/]+)\/job-schedules$/, "/agents/$1/jobs/schedules"],
  [/^\/environments\/([^/]+)\/vulnerabilities\/scanner-status$/, "/agents/$1/vulnerabilities/scanner"],
  [/^\/environments\/([^/]+)\/images\/([^/]+)\/vulnerabilities\/result$/, "/agents/$1/images/$2/vulnerabilities"],
  [/^\/environments\/([^/]+)\/gitops-syncs(\/[^/]+)?$/, "/agents/$1/gitops/syncs$2"],
  // Global routes that moved
  [/^\/settings\/public$/, "/agents/0/settings/public"],
  // v3 materialized variables need sudo; the manager lists them (secrets redacted) at /variables.
  [/^\/templates\/variables$/, "/variables"],
  [/^\/events\/environment\/([^/]+)$/, "/events/agent/$1"],
  [/^\/customize\/(categories|search)$/, "/settings/$1"],
  [/^\/customize\/git-repositories(\/.*)?$/, "/gitops/repositories$1"],
  // Prefix renames
  [/^\/environments(\/.*)?$/, "/agents$1"],
  [/^\/container-registries(\/.*)?$/, "/registries$1"],
  [/^\/api-keys(\/.*)?$/, "/apikeys$1"],
  [/^\/git-repositories(\/.*)?$/, "/gitops/repositories$1"],
];

/**
 * Tools whose Arcane API no longer exists in v3 (or, for deployment
 * snippets, now mints a single-use enrollment token on every call).
 * They are left out of every preset; force one on with `enabled` /
 * ARCANE_ENABLED_TOOLS if you run an older Arcane.
 */
export const ARCANE_V3_UNAVAILABLE_TOOLS: ReadonlySet<string> = new Set([
  "arcane_dashboard_get", // dashboard API removed in v3
  "arcane_dashboard_get_action_items", // dashboard API removed in v3
  "arcane_notification_apprise_get", // Apprise support removed in v3
  "arcane_notification_apprise_update", // Apprise support removed in v3
  "arcane_notification_apprise_test", // Apprise support removed in v3
  "arcane_swarm_get_service_logs", // v3 streams service logs over websocket only
  "arcane_environment_get_deployment_snippets", // v3: POST that mints an enrollment token
]);

/**
 * Arcane release this server's routes, parameters and response types are written against.
 * The vendored spec in _docs/arcane-openapi.json is generated from this tag by
 * .github/workflows/arcane-spec.yml (Arcane's own `arcane openapi` command).
 */
export const ARCANE_API_TARGET = "v3.4.0";
