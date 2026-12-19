/**
 * Job and scheduling tools for Arcane MCP Server
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toolHandler } from "../utils/tool-helpers.js";
import { moduleRegistrar, type ToolRegistry } from "./registry.js";
import type { ResponseOf } from "../types/v3.js";

export function registerJobTools(server: McpServer, registry?: ToolRegistry): void {
  const register = moduleRegistrar(server, registry, "job");
  // arcane_job_list
  register(
    "arcane_job_list",
    {
      title: "List jobs",
      description: "List scheduled jobs in an environment",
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
      const res = await client.get<ResponseOf<"list-jobs">>(`/environments/${environmentId}/jobs`);
      const jobs = res.jobs ?? [];
      if (jobs.length === 0) return res.offline ? "Environment is offline; no job status available." : "No jobs found.";

      const lines = [`Jobs (${jobs.length}${res.timezone ? `, times in ${res.timezone}` : ""}):\n`];
      for (const job of jobs) {
        lines.push(`${job.enabled ? "[ENABLED]" : "[DISABLED]"} ${job.name}`);
        lines.push(`    ID: ${job.id}`);
        lines.push(`    Category: ${job.category}`);
        lines.push(`    Schedule: ${job.schedule || "manual"}`);
        if (job.lastRun) lines.push(`    Last Run: ${job.lastRun.finishedAt || job.lastRun.startedAt || job.lastRun.createdAt} (${job.lastRun.status})`);
        else lines.push("    Last Run: never");
        lines.push(`    Next Run: ${job.nextRun || "N/A"}`);
        if (job.lastError) lines.push(`    Last Error: ${job.lastError}`);
        lines.push("");
      }
      return lines.join("\n");
    })
  );

  // arcane_job_run
  register(
    "arcane_job_run",
    {
      title: "Run job",
      description: "Run a job immediately",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      jobId: z.string().describe("Job ID to run"),
    },
    },
    toolHandler(async ({ environmentId, jobId }, client) => {
      await client.post(`/environments/${environmentId}/jobs/${jobId}/run`);
      return `Job ${jobId} started.`;
    })
  );

  // arcane_job_schedule_get
  register(
    "arcane_job_schedule_get",
    {
      title: "Get job schedules",
      description: "Get job schedules for an environment",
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
      const cfg = await client.get<ResponseOf<"get-job-schedules">>(
        `/environments/${environmentId}/job-schedules`
      );
      const intervals: Array<[string, string | undefined]> = [
        ["Environment health", cfg.environmentHealthInterval],
        ["Event cleanup", cfg.eventCleanupInterval],
        ["Expired sessions cleanup", cfg.expiredSessionsCleanupInterval],
        ["Auto update", cfg.autoUpdateInterval],
        ["Docker client refresh", cfg.dockerClientRefreshInterval],
        ["Polling", cfg.pollingInterval],
        ["Scheduled prune", cfg.scheduledPruneInterval],
        ["Vulnerability scan", cfg.vulnerabilityScanInterval],
        ["Image auto-patch", cfg.imageAutoPatchInterval],
        ["Auto heal", cfg.autoHealInterval],
      ];
      const set = intervals.filter(([, v]) => v);
      if (set.length === 0) return "No job schedules configured.";
      return ["Job Schedules:", ...set.map(([k, v]) => `  ${k}: ${v}`)].join("\n");
    })
  );

  // arcane_job_schedule_update
  register(
    "arcane_job_schedule_update",
    {
      title: "Update job schedules",
      description: "Update job schedules for an environment",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        environmentId: z.string().describe("Environment ID"),
        schedules: z.array(z.object({
          jobId: z.string().describe("Job ID"),
          schedule: z.string().optional().describe("Cron schedule expression"),
          enabled: z.boolean().optional().describe("Enable or disable"),
        })).describe("Schedule updates"),
      },
    },
    toolHandler(async ({ environmentId, schedules }, client) => {
      await client.put(`/environments/${environmentId}/job-schedules`, { schedules });
      return "Job schedules updated.";
    })
  );

}
