/**
 * HTTP client for Arcane API
 */

import { getConfig, type ArcaneConfig } from "../config.js";
import { getAuthManager } from "../auth/auth-manager.js";
import { ArcaneApiError, NetworkError, parseApiError } from "../utils/error-handler.js";
import { logger } from "../utils/logger.js";
import { validateApiPath } from "../utils/format.js";
import {
  MAX_RETRIES,
  RETRY_BASE_DELAY_MS,
  MAX_RESPONSE_SIZE,
  RETRYABLE_STATUS_CODES,
  LEGACY_PATH_REWRITES,
  PROJECT_STREAM_TIMEOUT_MS,
} from "../constants.js";

/** Query parameters. Arrays are sent as repeated keys (`services=a&services=b`). */
export type QueryParams = Record<string, string | number | boolean | string[] | undefined>;

/** Result of a streamed (`application/x-json-stream`) Arcane operation. */
export interface StreamResult {
  /** Activity ID Arcane assigned to the operation, if it reported one. */
  activityId?: string;
  /** Every JSON frame the stream sent, in order. */
  frames: Array<Record<string, unknown>>;
}

/**
 * Parse an Arcane operation stream: newline-delimited JSON frames, ending with
 * `{"done":true}` on success or `{"error":"..."}` on failure. Arcane sends
 * HTTP 200 before the operation runs, so the status code alone means nothing.
 */
export function parseOperationStream(text: string, path?: string): StreamResult {
  const frames: Array<Record<string, unknown>> = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let frame: unknown;
    try {
      frame = JSON.parse(trimmed);
    } catch {
      continue; // progress output that isn't JSON
    }
    if (frame && typeof frame === "object" && !Array.isArray(frame)) frames.push(frame as Record<string, unknown>);
  }
  const activityId = frames.find((f) => typeof f.activityId === "string")?.activityId as string | undefined;
  const failed = frames.find((f) => f.error !== undefined && f.error !== null && f.error !== "");
  if (failed) {
    const err = failed.error;
    const message =
      typeof err === "string" ? err : (err as { message?: string })?.message || JSON.stringify(err);
    throw new ArcaneApiError(message, 500, "OPERATION_FAILED", { activityId }, path);
  }
  if (!frames.some((f) => f.done === true)) {
    throw new ArcaneApiError(
      "Arcane closed the operation stream before reporting completion; check the project's activity log",
      502,
      "STREAM_INCOMPLETE",
      { activityId },
      path
    );
  }
  return { activityId, frames };
}

export interface RequestOptions {
  /** HTTP method */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Query parameters */
  params?: QueryParams;
  /** Request body: JSON-encoded, or sent as multipart when it is a FormData */
  body?: unknown;
  /** Retry transient failures (default true). Off for non-idempotent creates and streamed operations. */
  retry?: boolean;
  /** Parse the body as JSON (default) or as an operation stream (returns a StreamResult) */
  responseType?: "json" | "stream";
  /** Additional headers */
  headers?: Record<string, string>;
  /** Request timeout in ms (overrides config) */
  timeout?: number;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: {
    total: number;
    start: number;
    limit: number;
  };
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
}

export interface MessageResponse {
  success: boolean;
  message: string;
}

/**
 * Map a v1-era API path used by the tool modules to its Arcane v3 route.
 * Paths with no matching rule are returned unchanged.
 */
export function rewriteLegacyPath(path: string): string {
  for (const [pattern, replacement] of LEGACY_PATH_REWRITES) {
    if (pattern.test(path)) {
      return path.replace(pattern, replacement);
    }
  }
  return path;
}

/**
 * Fill in v1-era field names the tool formatters read from Arcane v3
 * responses, without removing anything:
 * - `pagination.total` from v3's `pagination.totalItems`
 * - `name` on list items that only carry Docker's `names` array
 *   (v3 container summaries), with the leading "/" stripped
 */
export function normalizeV3Response(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const obj = body as Record<string, unknown>;

  const pagination = obj.pagination as Record<string, unknown> | undefined;
  if (pagination && typeof pagination === "object" && pagination.total === undefined && typeof pagination.totalItems === "number") {
    pagination.total = pagination.totalItems;
  }

  const items = Array.isArray(obj.data) ? obj.data : obj.data && typeof obj.data === "object" ? [obj.data] : [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec.name === undefined && Array.isArray(rec.names) && typeof rec.names[0] === "string") {
      rec.name = (rec.names[0] as string).replace(/^\//, "");
    }
    // Volumes: v3 passes Docker's UsageData through with capitalised keys.
    const usage = rec.usageData as Record<string, unknown> | undefined;
    if (usage && typeof usage === "object") {
      if (usage.size === undefined && usage.Size !== undefined) usage.size = usage.Size;
      if (usage.refCount === undefined && usage.RefCount !== undefined) usage.refCount = usage.RefCount;
    }
    // Network inspect: containers map holds Docker EndpointResource values (Name, IPv4Address).
    const containers = rec.containers;
    if (containers && typeof containers === "object" && !Array.isArray(containers)) {
      for (const ep of Object.values(containers as Record<string, unknown>)) {
        if (!ep || typeof ep !== "object") continue;
        const e = ep as Record<string, unknown>;
        if (e.name === undefined && e.Name !== undefined) e.name = e.Name;
        if (e.ipv4Address === undefined && e.IPv4Address !== undefined) e.ipv4Address = e.IPv4Address;
      }
    }
  }
  return body;
}

export class ArcaneClient {
  private config: ArcaneConfig;
  private authManager = getAuthManager();

  constructor() {
    this.config = getConfig();

    // Node.js native fetch (undici) ignores the https.Agent property.
    // Set the env var to disable TLS verification when explicitly configured.
    if (this.config.skipSslVerify) {
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
      logger.warn("SSL verification disabled via ARCANE_SKIP_SSL_VERIFY — not for production use");
    }
  }

  /**
   * Build the full URL with query parameters
   */
  private buildUrl(path: string, params?: QueryParams): string {
    const url = new URL(path, this.config.baseUrl);

    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (Array.isArray(value)) {
          for (const v of value) url.searchParams.append(key, v);
        } else if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    return url.toString();
  }

  /**
   * Sleep for a given duration (for retry backoff)
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Make an HTTP request to the Arcane API with retry support
   */
  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = "GET", params, body, headers = {}, timeout, retry = true, responseType = "json" } = options;
    const maxRetries = retry ? MAX_RETRIES : 0;
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;

    validateApiPath(path);
    const url = this.buildUrl(`/api${rewriteLegacyPath(path)}`, params);
    const authHeaders = await this.authManager.getAuthHeaders();

    const requestHeaders: Record<string, string> = {
      // fetch sets the multipart boundary itself for FormData bodies
      ...(isForm ? {} : { "Content-Type": "application/json" }),
      Accept: responseType === "stream" ? "application/x-json-stream, application/json" : "application/json",
      ...authHeaders,
      ...headers,
    };

    const fetchOptions: RequestInit = {
      method,
      headers: requestHeaders,
      body: isForm ? (body as FormData) : body ? JSON.stringify(body) : undefined,
    };

    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () => controller.abort(),
        timeout || this.config.timeout
      );

      try {
        logger.debug(`${method} ${url}${attempt > 0 ? ` (retry ${attempt}/${maxRetries})` : ""}`);

        const response = await fetch(url, {
          ...fetchOptions,
          signal: controller.signal,
        });

        if (!response.ok) {
          const apiError = await parseApiError(response, path);

          // Check if we should retry
          if (RETRYABLE_STATUS_CODES.includes(response.status) && attempt < maxRetries) {
            lastError = apiError;
            const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
            logger.debug(`Retryable error (${response.status}), waiting ${delay}ms before retry`);
            await this.sleep(delay);
            continue;
          }

          throw apiError;
        }

        const contentType = response.headers.get("content-type");

        if (responseType === "stream") {
          const streamText = await response.text();
          if (streamText.length > MAX_RESPONSE_SIZE) {
            throw new ArcaneApiError(
              `Response too large: ${streamText.length} bytes exceeds limit of ${MAX_RESPONSE_SIZE} bytes`,
              413,
              "RESPONSE_TOO_LARGE",
              undefined,
              path
            );
          }
          return parseOperationStream(streamText, path) as T;
        }

        // Handle empty responses (return undefined-safe empty object)
        if (!contentType || !contentType.includes("application/json")) {
          // No JSON body — callers should handle undefined
          return undefined as T;
        }

        // Check response size before reading
        const contentLength = response.headers.get("content-length");
        if (contentLength && parseInt(contentLength, 10) > MAX_RESPONSE_SIZE) {
          throw new ArcaneApiError(
            `Response too large: ${contentLength} bytes exceeds limit of ${MAX_RESPONSE_SIZE} bytes`,
            413,
            "RESPONSE_TOO_LARGE",
            undefined,
            path
          );
        }

        const text = await response.text();
        if (!text) {
          // No JSON body — callers should handle undefined
          return undefined as T;
        }

        // Additional size check for responses without Content-Length
        if (text.length > MAX_RESPONSE_SIZE) {
          throw new ArcaneApiError(
            `Response too large: ${text.length} bytes exceeds limit of ${MAX_RESPONSE_SIZE} bytes`,
            413,
            "RESPONSE_TOO_LARGE",
            undefined,
            path
          );
        }

        return normalizeV3Response(JSON.parse(text)) as T;
      } catch (error) {
        // Store for potential retry
        lastError = error;

        if (error instanceof ArcaneApiError) {
          // Already handled retryable status codes above
          throw error;
        }

        if (error instanceof Error) {
          if (error.name === "AbortError") {
            const networkError = new NetworkError(`Request timeout after ${timeout || this.config.timeout}ms`);

            // Retry on timeout if attempts remaining
            if (attempt < maxRetries) {
              const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
              logger.debug(`Timeout, waiting ${delay}ms before retry`);
              await this.sleep(delay);
              continue;
            }

            throw networkError;
          }
          if (error.message.includes("fetch")) {
            const networkError = new NetworkError(`Unable to connect to ${this.config.baseUrl}: ${error.message}`);

            // Retry on network error if attempts remaining
            if (attempt < maxRetries) {
              const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
              logger.debug(`Network error, waiting ${delay}ms before retry`);
              await this.sleep(delay);
              continue;
            }

            throw networkError;
          }
        }

        throw error;
      } finally {
        clearTimeout(timeoutId);
      }
    }

    // Should not reach here, but throw last error if we do
    throw lastError;
  }

  /**
   * GET request
   */
  async get<T>(path: string, params?: QueryParams): Promise<T> {
    return this.request<T>(path, { method: "GET", params });
  }

  /**
   * POST request
   */
  async post<T>(path: string, body?: unknown, params?: QueryParams): Promise<T> {
    return this.request<T>(path, { method: "POST", body, params });
  }

  /**
   * POST a multipart/form-data body. Not retried: a create that timed out may
   * still have succeeded.
   */
  async postForm<T>(path: string, form: FormData): Promise<T> {
    return this.request<T>(path, { method: "POST", body: form, retry: false });
  }

  /**
   * POST to an Arcane operation-stream endpoint and wait for it to finish.
   * Throws if the stream reports an error or ends without `{"done":true}`.
   */
  async postStream(path: string, params?: QueryParams, body?: unknown): Promise<StreamResult> {
    return this.request<StreamResult>(path, {
      method: "POST",
      params,
      body: body ?? {},
      retry: false,
      responseType: "stream",
      timeout: PROJECT_STREAM_TIMEOUT_MS,
    });
  }

  /**
   * PUT request
   */
  async put<T>(path: string, body?: unknown, params?: QueryParams): Promise<T> {
    return this.request<T>(path, { method: "PUT", body, params });
  }

  /**
   * PATCH request
   */
  async patch<T>(path: string, body?: unknown, params?: QueryParams): Promise<T> {
    return this.request<T>(path, { method: "PATCH", body, params });
  }

  /**
   * DELETE request
   */
  async delete<T>(path: string, params?: QueryParams, body?: unknown): Promise<T> {
    return this.request<T>(path, { method: "DELETE", params, body });
  }

  /**
   * Get the base URL
   */
  getBaseUrl(): string {
    return this.config.baseUrl;
  }

  /**
   * Get the default environment ID
   */
  getDefaultEnvironmentId(): string | undefined {
    return this.config.defaultEnvironmentId;
  }
}

// Singleton instance
let clientInstance: ArcaneClient | null = null;

export function getArcaneClient(): ArcaneClient {
  if (!clientInstance) {
    clientInstance = new ArcaneClient();
  }
  return clientInstance;
}

export function resetArcaneClient(): void {
  clientInstance = null;
}
