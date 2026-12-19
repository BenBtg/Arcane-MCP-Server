/**
 * Docker Compose Project/Stack management tools for Arcane MCP Server
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toolHandler } from "../utils/tool-helpers.js";
import { moduleRegistrar, type ToolRegistry } from "./registry.js";
import type { ResponseOf } from "../types/v3.js";
import { MAX_DISPLAY_SERVICES } from "../constants.js";
import type { Project } from "../types/arcane-types.js";
import type { StreamResult } from "../client/arcane-client.js";

/** Fields Arcane v3 adds to projects. v3 `services` are compose configs with no status; live state is in `runtimeServices`. */
interface V3ProjectFields {
  runtimeServices?: Array<{ name?: string; status?: string; health?: string; containerCount?: number }>;
  serviceCount?: number;
  runningCount?: number;
}

type DisplayService = { name?: string; status?: string; health?: string; containerCount?: number };

export function projectServices(p: Project & V3ProjectFields): DisplayService[] {
  if (Array.isArray(p.runtimeServices) && p.runtimeServices.length > 0) return p.runtimeServices;
  return (p.services as DisplayService[] | undefined) || [];
}

export function formatService(svc: DisplayService): string {
  const name = svc.name || "(unnamed)";
  const state = [svc.status, svc.health].filter(Boolean).join(", ");
  return state ? `${name}: ${state}` : name;
}

/** Fields of the JSON `project` part of create-project (Arcane types.CreateProject). */
export interface CreateProjectInput {
  name: string;
  composeContent: string;
  envContent?: string;
  directory?: string;
  tags?: string[];
}

/**
 * Build the multipart body for POST /agents/{id}/projects. Arcane requires
 * exactly one `project` and one `manifest` part, both JSON strings. No workspace
 * files are uploaded, so the manifest has no file changes.
 */
export function buildCreateProjectForm(input: CreateProjectInput): FormData {
  const project: Record<string, unknown> = { name: input.name, composeContent: input.composeContent };
  if (input.envContent?.trim()) project.envContent = input.envContent;
  if (input.directory) project.directory = input.directory;
  if (input.tags?.length) project.tags = input.tags;

  const form = new FormData();
  form.append("project", JSON.stringify(project));
  form.append("manifest", JSON.stringify({ fileChanges: [] }));
  return form;
}

const deployOptionsSchema = {
  forceRecreate: z.boolean().optional().describe("Recreate containers even if their config is unchanged"),
  removeOrphans: z.boolean().optional().describe("Remove containers for services no longer in the compose file"),
  build: z.boolean().optional().describe("Build images before starting"),
};

/** ProjectDeployOptions body: only the options that were set. */
export function deployOptions(opts: { forceRecreate?: boolean; removeOrphans?: boolean; build?: boolean }): Record<string, boolean> {
  return Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) as Record<string, boolean>;
}

function activityNote(result: StreamResult | undefined): string {
  return result?.activityId ? ` (activity ${result.activityId})` : "";
}

export function registerProjectTools(server: McpServer, registry?: ToolRegistry): void {
  const register = moduleRegistrar(server, registry, "project");

  // arcane_project_list
  register(
    "arcane_project_list",
    {
      title: "List projects",
      description: "List Docker Compose projects/stacks in an environment",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      search: z.string().optional().describe("Search query to filter projects"),
      sort: z.string().optional().describe("Column to sort by"),
      order: z.enum(["asc", "desc"]).optional().default("asc").describe("Sort direction"),
      start: z.number().optional().default(0).describe("Pagination start index"),
      limit: z.number().optional().default(20).describe("Items per page"),
    },
    },
    toolHandler(async ({ environmentId, search, sort, order, start, limit }, client) => {
      const response = await client.get<{
        data: Project[];
        pagination: { total: number; start: number; limit: number };
      }>(`/environments/${environmentId}/projects`, { search, sort, order, start, limit });

      if (!response.data || response.data.length === 0) {
        return "No projects found.";
      }

      const lines = [`Found ${response.pagination.total} projects:\n`];
      for (const project of response.data) {
        const p = project as Project & V3ProjectFields;
        const status = `[${(project.status || "unknown").toUpperCase()}]`;
        const services = projectServices(p);
        const total = p.serviceCount ?? services.length;
        lines.push(`${status} ${project.name}`);
        lines.push(`    ID: ${project.id}`);
        lines.push(
          p.runningCount !== undefined
            ? `    Services: ${p.runningCount}/${total} running`
            : `    Services: ${total}`
        );
        if (services.length > 0) {
          for (const svc of services.slice(0, MAX_DISPLAY_SERVICES)) {
            lines.push(`      - ${formatService(svc)}`);
          }
          if (services.length > MAX_DISPLAY_SERVICES) {
            lines.push(`      ... and ${services.length - MAX_DISPLAY_SERVICES} more`);
          }
        }
        lines.push("");
      }

      return lines.join("\n");
    })
  );

  // arcane_project_get
  register(
    "arcane_project_get",
    {
      title: "Get project details",
      description: "Get detailed information about a Docker Compose project",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      projectId: z.string().describe("Project ID"),
    },
    },
    toolHandler(async ({ environmentId, projectId }, client) => {
      const response = await client.get<{ data: Project & { config?: string } }>(
        `/environments/${environmentId}/projects/${projectId}`
      );

      const proj = response.data;
      const lines = [
        `Project: ${proj.name}`,
        `  ID: ${proj.id}`,
        `  Status: ${proj.status}`,
        `  Path: ${proj.path || "N/A"}`,
        `  Created: ${proj.createdAt || "N/A"}`,
        `  Updated: ${proj.updatedAt || "N/A"}`,
        "",
        "Services:",
      ];

      const p = proj as Project & V3ProjectFields;
      if (p.runningCount !== undefined) {
        lines.splice(3, 0, `  Running: ${p.runningCount}/${p.serviceCount ?? projectServices(p).length} services`);
      }
      for (const svc of projectServices(p)) {
        const count = svc.containerCount !== undefined ? ` (${svc.containerCount} containers)` : "";
        lines.push(`  - ${formatService(svc)}${count}`);
      }

      return lines.join("\n");
    })
  );

  // arcane_project_create
  // v3: multipart/form-data with a JSON `project` part (types.CreateProject) and a
  // JSON `manifest` part (types.CreateProjectWorkspaceManifest). Same shape the
  // Arcane web UI sends (frontend/src/lib/services/project-service.ts, v3.4.0).
  register(
    "arcane_project_create",
    {
      title: "Create project",
      description:
        "Create a new Docker Compose project from compose YAML (and optional .env). Creates the project files only; it does not start anything. Use arcane_project_up to deploy it. Returns the new project's name, ID and path.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      name: z.string().min(1).describe("Project name"),
      composeContent: z.string().min(1).describe("Docker Compose YAML content"),
      envContent: z.string().optional().describe("Environment variables content (.env format)"),
      directory: z.string().optional().describe("Projects directory to create the project in, if Arcane has more than one enabled (default: the main projects directory)"),
      tags: z.array(z.string()).optional().describe("Project tags"),
    },
    },
    toolHandler(async ({ environmentId, name, composeContent, envContent, directory, tags }, client) => {
      const form = buildCreateProjectForm({ name, composeContent, envContent, directory, tags });
      const { data } = await client.postForm<ResponseOf<"create-project">>(
        `/environments/${environmentId}/projects`,
        form
      );

      return [
        "Project created successfully (not started; use arcane_project_up to deploy).",
        `  Name: ${data.name}`,
        `  ID: ${data.id}`,
        `  Path: ${data.path}`,
        `  Status: ${data.status}`,
      ].join("\n");
    })
  );

  // arcane_project_update
  register(
    "arcane_project_update",
    {
      title: "Update project config",
      description:
        "Update a Docker Compose project's compose file, .env file or name. Only the fields you pass are changed. Does not redeploy; use arcane_project_redeploy to apply the change to running containers.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      projectId: z.string().describe("Project ID"),
      composeContent: z.string().optional().describe("New Docker Compose YAML content"),
      envContent: z.string().optional().describe("New environment variables content (empty string clears it)"),
      name: z.string().min(1).optional().describe("New project name"),
    },
    },
    toolHandler(async ({ environmentId, projectId, composeContent, envContent, name }, client) => {
      const body: Record<string, string> = {};
      if (composeContent !== undefined) body.composeContent = composeContent;
      if (envContent !== undefined) body.envContent = envContent;
      if (name !== undefined) body.name = name;
      if (Object.keys(body).length === 0) {
        throw new Error("Nothing to update: pass composeContent, envContent or name.");
      }

      const { data } = await client.patch<ResponseOf<"update-project">>(
        `/environments/${environmentId}/projects/${projectId}`,
        body
      );
      return `Project ${data.name} (${data.id}) updated: ${Object.keys(body).join(", ")}. Redeploy to apply it to running containers.`;
    })
  );

  // arcane_project_up
  register(
    "arcane_project_up",
    {
      title: "Deploy project",
      description: "Deploy a Docker Compose project (docker compose up -d) and wait for it to finish. Use arcane_project_pull_images first to pull latest images.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      projectId: z.string().describe("Project ID"),
      ...deployOptionsSchema,
    },
    },
    toolHandler(async ({ environmentId, projectId, forceRecreate, removeOrphans, build }, client) => {
      const result = await client.postStream(
        `/environments/${environmentId}/projects/${projectId}/deploy`,
        { action: "up" },
        deployOptions({ forceRecreate, removeOrphans, build })
      );
      return `Project ${projectId} deployed successfully.${activityNote(result)}`;
    })
  );

  // arcane_project_down
  register(
    "arcane_project_down",
    {
      title: "Stop project",
      description: "Stop and remove containers for a Docker Compose project (docker compose down). Volumes and project files are kept. Use arcane_project_destroy to remove the project itself.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      projectId: z.string().describe("Project ID"),
    },
    },
    toolHandler(async ({ environmentId, projectId }, client) => {
      await client.post(`/environments/${environmentId}/projects/${projectId}`, undefined, { action: "down" });
      return `Project ${projectId} stopped and removed.`;
    })
  );

  // arcane_project_restart
  register(
    "arcane_project_restart",
    {
      title: "Restart project",
      description: "Restart the services of a Docker Compose project (all services unless you name some)",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      projectId: z.string().describe("Project ID"),
      services: z.array(z.string()).optional().describe("Service names to restart (default: all)"),
    },
    },
    toolHandler(async ({ environmentId, projectId, services }, client) => {
      await client.post(`/environments/${environmentId}/projects/${projectId}`, undefined, {
        action: "restart",
        services: services?.length ? services : undefined,
      });
      return `Project ${projectId} restarted${services?.length ? ` (${services.join(", ")})` : ""}.`;
    })
  );

  // arcane_project_redeploy
  register(
    "arcane_project_redeploy",
    {
      title: "Redeploy project",
      description: "Redeploy a project (pull + down + up) and wait for it to finish. Useful for applying configuration changes.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      projectId: z.string().describe("Project ID"),
      ...deployOptionsSchema,
    },
    },
    toolHandler(async ({ environmentId, projectId, forceRecreate, removeOrphans, build }, client) => {
      const result = await client.postStream(
        `/environments/${environmentId}/projects/${projectId}/deploy`,
        { action: "redeploy" },
        deployOptions({ forceRecreate, removeOrphans, build })
      );
      return `Project ${projectId} redeployed successfully.${activityNote(result)}`;
    })
  );

  // arcane_project_destroy
  register(
    "arcane_project_destroy",
    {
      title: "Destroy project",
      description: "[CRITICAL RISK] Destroy a project: brings it down and removes it from Arcane. Optionally deletes its files and volumes. This cannot be undone!",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      projectId: z.string().describe("Project ID"),
      removeFiles: z.boolean().optional().default(false).describe("Also delete the project's directory (compose file, .env and anything else in it)"),
      removeVolumes: z.boolean().optional().default(false).describe("Also remove volumes (DATA LOSS!)"),
    },
    },
    toolHandler(async ({ environmentId, projectId, removeFiles, removeVolumes }, client) => {
      await client.delete(`/environments/${environmentId}/projects/${projectId}`, undefined, {
        removeFiles,
        removeVolumes,
      });
      const extras = [removeFiles && "project files", removeVolumes && "volumes"].filter(Boolean);
      return `Project ${projectId} destroyed.${extras.length ? ` Also removed: ${extras.join(" and ")}.` : ""}`;
    })
  );

  // arcane_project_pull_images
  register(
    "arcane_project_pull_images",
    {
      title: "Pull project images",
      description: "Pull all images for a Docker Compose project and wait for the pull to finish",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      projectId: z.string().describe("Project ID"),
    },
    },
    toolHandler(async ({ environmentId, projectId }, client) => {
      const result = await client.postStream(
        `/environments/${environmentId}/projects/${projectId}/deploy`,
        { action: "pull" }
      );
      return `Images pulled for project ${projectId}.${activityNote(result)}`;
    })
  );

  // arcane_project_get_counts
  register(
    "arcane_project_get_counts",
    {
      title: "Get project counts",
      description: "Get project status counts for an environment",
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
      const { data: c } = await client.get<ResponseOf<"get-project-status-counts">>(
        `/environments/${environmentId}/projects/counts`
      );
      return [
        "Project Counts:",
        `  Total: ${c.totalProjects}`,
        `  Running: ${c.runningProjects}`,
        `  Stopped: ${c.stoppedProjects}`,
        `  Archived: ${c.archivedProjects}`,
        `  Updates available: ${c.updatesAvailable}`,
      ].join("\n");
    })
  );

  // arcane_project_build
  register(
    "arcane_project_build",
    {
      title: "Build project images",
      description: "Build images for the services with build directives in a Docker Compose project, and wait for the build to finish",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        environmentId: z.string().describe("Environment ID"),
        projectId: z.string().describe("Project ID"),
        services: z.array(z.string()).optional().describe("Service names to build (default: all with a build directive)"),
      },
    },
    toolHandler(async ({ environmentId, projectId, services }, client) => {
      const result = await client.postStream(
        `/environments/${environmentId}/projects/${projectId}/build`,
        undefined,
        services?.length ? { services } : {}
      );
      return `Built images for project ${projectId}${services?.length ? ` (${services.join(", ")})` : ""}.${activityNote(result)}`;
    })
  );

}
