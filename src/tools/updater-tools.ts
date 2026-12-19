/**
 * Auto-updater management tools for Arcane MCP Server
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toolHandler } from "../utils/tool-helpers.js";
import { moduleRegistrar, type ToolRegistry } from "./registry.js";
import type { ResponseOf } from "../types/v3.js";
import type { UpdaterResult } from "../types/arcane-types.js";

export function registerUpdaterTools(server: McpServer, registry?: ToolRegistry): void {
  const register = moduleRegistrar(server, registry, "updater");

  // arcane_updater_run
  register(
    "arcane_updater_run",
    {
      title: "Run auto-updater",
      description: "Run the auto-updater to check and update all containers with available image updates",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      dryRun: z.boolean().optional().default(false).describe("Simulate without actually updating"),
    },
    },
    toolHandler(async ({ environmentId, dryRun }, client) => {
      const response = await client.post<{ data: UpdaterResult }>(
        `/environments/${environmentId}/updater/run`,
        { dryRun }
      );

      const r = response.data;
      const mode = dryRun ? " (DRY RUN)" : "";
      const lines = [
        `Updater Run${mode}:`,
        `  Updated: ${r.updated}`,
        `  Failed: ${r.failed}`,
        `  Skipped: ${r.skipped}`,
      ];

      if (r.results && r.results.length > 0) {
        lines.push("");
        for (const result of r.results) {
          lines.push(`  [${result.status.toUpperCase()}] ${result.containerName}${result.message ? `: ${result.message}` : ""}`);
        }
      }

      return lines.join("\n");
    })
  );

  // arcane_updater_update_container
  register(
    "arcane_updater_update_container",
    {
      title: "Update single container",
      description: "Update a single container to the latest image version",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      containerId: z.string().describe("Container ID to update"),
    },
    },
    toolHandler(async ({ environmentId, containerId }, client) => {
      const response = await client.post<{ data: UpdaterResult }>(
        `/environments/${environmentId}/updater/containers/${containerId}`
      );

      const r = response.data;
      if (r.results && r.results.length > 0) {
        const result = r.results[0];
        return `Container ${result.containerName}: ${result.status}${result.message ? ` — ${result.message}` : ""}`;
      }
      return `Update completed for container ${containerId}.`;
    })
  );

  // arcane_updater_get_status
  register(
    "arcane_updater_get_status",
    {
      title: "Get updater status",
      description: "Get the current auto-updater status and schedule",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
    },
    },
    toolHandler(async ({ environmentId }, client) => {
      const { data: s } = await client.get<ResponseOf<"get-updater-status">>(
        `/environments/${environmentId}/updater/status`
      );
      const busy = s.updatingContainers + s.updatingProjects > 0;
      return [
        "Updater Status:",
        `  Updating now: ${busy ? "Yes" : "No"}`,
        `  Containers updating: ${s.updatingContainers}${s.containerIds?.length ? ` (${s.containerIds.join(", ")})` : ""}`,
        `  Projects updating: ${s.updatingProjects}${s.projectIds?.length ? ` (${s.projectIds.join(", ")})` : ""}`,
      ].join("\n");
    })
  );

  // arcane_updater_get_history
  register(
    "arcane_updater_get_history",
    {
      title: "Get updater history",
      description: "Get the auto-updater history showing past update operations",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      limit: z.number().optional().default(50).describe("Number of history entries to return"),
    },
    },
    toolHandler(async ({ environmentId, limit }, client) => {
      const { data: records } = await client.get<ResponseOf<"get-updater-history">>(
        `/environments/${environmentId}/updater/history`,
        { limit }
      );
      if (!records || records.length === 0) return "No update history found.";

      const versions = (m: Record<string, unknown> | null | undefined) => {
        const parts = Object.entries(m ?? {})
          .filter(([, v]) => v !== undefined && v !== null)
          .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
        return parts.length ? parts.join(", ") : "N/A";
      };
      const lines = [`Update History (${records.length} entries):\n`];
      for (const r of records) {
        lines.push(`[${r.status.toUpperCase()}] ${r.resourceType} ${r.resourceName}`);
        lines.push(`    Applied: ${r.updateApplied ? "Yes" : "No"}`);
        lines.push(`    Old: ${versions(r.oldImageVersions)}`);
        lines.push(`    New: ${versions(r.newImageVersions)}`);
        lines.push(`    Started: ${r.startTime}${r.endTime ? `, finished ${r.endTime}` : ""}`);
        if (r.error) lines.push(`    Error: ${r.error}`);
        lines.push("");
      }
      return lines.join("\n");
    })
  );

}
