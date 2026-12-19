/**
 * Image build management tools for Arcane MCP Server
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toolHandler } from "../utils/tool-helpers.js";
import { moduleRegistrar, type ToolRegistry } from "./registry.js";
import type { ResponseOf } from "../types/v3.js";
import { totalOf } from "../utils/format.js";
import { validatePath } from "../utils/format.js";
import type { Build, WorkspaceFile } from "../types/arcane-types.js";

export function registerBuildTools(server: McpServer, registry?: ToolRegistry): void {
  const register = moduleRegistrar(server, registry, "build");

  // arcane_build_image
  register(
    "arcane_build_image",
    {
      title: "Build image",
      description: "Build a Docker image from a Dockerfile or Git URL with support for build args and multi-platform builds",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      inputSchema: {
        environmentId: z.string().describe("Environment ID"),
        dockerfile: z.string().optional().describe("Dockerfile content to build from"),
        gitUrl: z.string().optional().describe("Git repository URL to build from"),
        tag: z.string().describe("Image tag (e.g., myapp:latest)"),
        buildArgs: z.record(z.string(), z.string()).optional().describe("Build arguments as key-value pairs"),
        platform: z.string().optional().describe("Target platform (e.g., linux/amd64, linux/arm64)"),
      },
    },
    toolHandler(async ({ environmentId, dockerfile, gitUrl, tag, buildArgs, platform }, client) => {
      const body: Record<string, unknown> = { tag };
      if (dockerfile) body.dockerfile = dockerfile;
      if (gitUrl) body.gitUrl = gitUrl;
      if (buildArgs) body.buildArgs = buildArgs;
      if (platform) body.platform = platform;

      const response = await client.post<{ data: Build }>(
        `/environments/${environmentId}/images/build`,
        body
      );

      const build = response.data;
      const lines = [
        `Build started:`,
        `  Build ID: ${build.id}`,
        `  Tag: ${build.tag || tag}`,
        `  Status: ${build.status}`,
      ];
      if (build.platform) lines.push(`  Platform: ${build.platform}`);

      return lines.join("\n");
    })
  );

  // arcane_build_list
  register(
    "arcane_build_list",
    {
      title: "List builds",
      description: "List image builds for an environment with optional filtering by status or search query",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        environmentId: z.string().describe("Environment ID"),
        status: z.string().optional().describe("Filter by build status (e.g., running, completed, failed)"),
        search: z.string().optional().describe("Search query"),
        start: z.number().optional().default(0).describe("Pagination start index"),
        limit: z.number().optional().default(20).describe("Items per page"),
      },
    },
    toolHandler(async ({ environmentId, status, search, start, limit }, client) => {
      const response = await client.get<ResponseOf<"list-image-builds">>(
        `/environments/${environmentId}/images/builds`,
        { status, search, start, limit, includeTotal: true }
      );
      const builds = response.data ?? [];
      if (builds.length === 0) return "No builds found.";

      const lines = [`Found ${totalOf(response.pagination, builds.length)} builds:\n`];
      for (const b of builds) {
        lines.push(`[${b.status.toUpperCase()}] ${b.tags?.join(", ") || b.id}`);
        lines.push(`    Build ID: ${b.id}`);
        if (b.provider) lines.push(`    Provider: ${b.provider}`);
        lines.push(`    Created: ${b.createdAt}`);
        if (b.completedAt) lines.push(`    Completed: ${b.completedAt}${b.durationMs ? ` (${Math.round(b.durationMs / 1000)}s)` : ""}`);
        if (b.errorMessage) lines.push(`    Error: ${b.errorMessage}`);
        lines.push("");
      }
      return lines.join("\n");
    })
  );

  // arcane_build_get
  register(
    "arcane_build_get",
    {
      title: "Get build details",
      description: "Get detailed information about a specific image build including logs",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        environmentId: z.string().describe("Environment ID"),
        buildId: z.string().describe("Build ID"),
      },
    },
    toolHandler(async ({ environmentId, buildId }, client) => {
      const { data: b } = await client.get<ResponseOf<"get-image-build">>(
        `/environments/${environmentId}/images/builds/${buildId}`
      );
      const lines = [
        "Build Details:",
        `  Build ID: ${b.id}`,
        `  Status: ${b.status}`,
        `  Tags: ${b.tags?.join(", ") || "N/A"}`,
        `  Platforms: ${b.platforms?.join(", ") || "default"}`,
        `  Context: ${b.contextDir}${b.dockerfile ? ` (${b.dockerfile})` : ""}`,
        `  Created: ${b.createdAt}${b.username ? ` by ${b.username}` : ""}`,
      ];
      if (b.completedAt) lines.push(`  Completed: ${b.completedAt}`);
      if (b.digest) lines.push(`  Digest: ${b.digest}`);
      if (b.errorMessage) lines.push(`  Error: ${b.errorMessage}`);
      if (b.buildArgs && Object.keys(b.buildArgs).length > 0) {
        lines.push("  Build Args:");
        for (const [key, value] of Object.entries(b.buildArgs)) lines.push(`    ${key}=${String(value)}`);
      }
      if (b.output) {
        lines.push("", `Build Output${b.outputTruncated ? " (truncated)" : ""}:`, b.output);
      }
      return lines.join("\n");
    })
  );

  // arcane_build_workspace_browse
  register(
    "arcane_build_workspace_browse",
    {
      title: "Browse build workspace",
      description: "Browse files in the build workspace directory",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        environmentId: z.string().describe("Environment ID"),
        path: z.string().optional().describe("Directory path to browse (default: root)"),
      },
    },
    toolHandler(async ({ environmentId, path }, client) => {
      if (path) validatePath(path);

      const response = await client.get<{ data: WorkspaceFile[] }>(
        `/environments/${environmentId}/builds/browse`,
        { path }
      );

      if (!response.data || response.data.length === 0) {
        return "No files found in workspace.";
      }

      const lines = [`Workspace files${path ? ` in ${path}` : ""}:\n`];
      for (const file of response.data) {
        const type = file.isDirectory ? "[DIR]" : "[FILE]";
        const size = file.size !== undefined ? ` (${file.size} bytes)` : "";
        lines.push(`${type} ${file.name}${size}`);
      }

      return lines.join("\n");
    })
  );

  // arcane_build_workspace_get_content
  register(
    "arcane_build_workspace_get_content",
    {
      title: "Get workspace file content",
      description: "Get the content of a file from the build workspace",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        environmentId: z.string().describe("Environment ID"),
        path: z.string().describe("File path in the workspace"),
      },
    },
    toolHandler(async ({ environmentId, path }, client) => {
      validatePath(path);

      const { data: file } = await client.get<ResponseOf<"get-build-workspace-file">>(
        `/environments/${environmentId}/builds/browse/content`,
        { relativePath: path }
      );

      return `File: ${file.path}\n\n${file.content ?? "(no text content)"}`;
    })
  );

  // arcane_build_workspace_upload
  register(
    "arcane_build_workspace_upload",
    {
      title: "Upload workspace file",
      description: "Upload a file to the build workspace",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        environmentId: z.string().describe("Environment ID"),
        path: z.string().describe("Destination path in the workspace"),
        content: z.string().describe("File content to upload"),
      },
    },
    toolHandler(async ({ environmentId, path, content }, client) => {
      validatePath(path);

      await client.post(
        `/environments/${environmentId}/builds/browse/upload`,
        { path, content }
      );

      return `File uploaded to workspace: ${path}`;
    })
  );

}
