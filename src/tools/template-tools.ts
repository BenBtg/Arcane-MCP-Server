/**
 * Template management tools for Arcane MCP Server
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toolHandler } from "../utils/tool-helpers.js";
import { moduleRegistrar, type ToolRegistry } from "./registry.js";
import type { ResponseOf } from "../types/v3.js";
import { totalOf } from "../utils/format.js";

export function registerTemplateTools(server: McpServer, registry?: ToolRegistry): void {
  const register = moduleRegistrar(server, registry, "template");
  // arcane_template_list
  register(
    "arcane_template_list",
    {
      title: "List templates",
      description: "List available Docker Compose templates",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      search: z.string().optional().describe("Search query"),
      source: z.enum(["local", "remote"]).optional().describe("Only local (custom) or only remote (registry) templates"),
      start: z.number().optional().default(0).describe("Pagination start"),
      limit: z.number().optional().default(20).describe("Items per page"),
    },
    },
    toolHandler(async ({ search, source, start, limit }, client) => {
      const type = source === undefined ? undefined : source === "remote" ? "true" : "false";
      const response = await client.get<ResponseOf<"listTemplatesPaginated">>("/templates", { search, type, start, limit });
      const templates = response.data ?? [];
      if (templates.length === 0) return "No templates found.";

      const lines = [`Found ${totalOf(response.pagination, templates.length)} templates:\n`];
      for (const t of templates) {
        lines.push(`${t.name || t.id}`);
        lines.push(`    ID: ${t.id}`);
        lines.push(`    Source: ${t.isRemote ? `remote${t.registry?.name ? ` (${t.registry.name})` : ""}` : "local"}`);
        if (t.metadata?.tags?.length) lines.push(`    Tags: ${t.metadata.tags.join(", ")}`);
        if (t.description) lines.push(`    Description: ${t.description.length > 80 ? `${t.description.substring(0, 80)}...` : t.description}`);
        lines.push("");
      }
      return lines.join("\n");
    })
  );

  // arcane_template_get
  register(
    "arcane_template_get",
    {
      title: "Get template details",
      description: "Get details of a Docker Compose template",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      templateId: z.string().describe("Template ID"),
    },
    },
    toolHandler(async ({ templateId }, client) => {
      const { data: t } = await client.get<ResponseOf<"getTemplate">>(`/templates/${templateId}`);
      const lines = [
        `Template: ${t.name || t.id}`,
        `  ID: ${t.id}`,
        `  Source: ${t.isRemote ? `remote${t.registry?.name ? ` (${t.registry.name})` : ""}` : t.isCustom ? "custom" : "local"}`,
        `  Description: ${t.description || "N/A"}`,
      ];
      const m = t.metadata;
      if (m?.version) lines.push(`  Version: ${m.version}`);
      if (m?.author) lines.push(`  Author: ${m.author}`);
      if (m?.tags?.length) lines.push(`  Tags: ${m.tags.join(", ")}`);
      if (m?.documentationUrl) lines.push(`  Docs: ${m.documentationUrl}`);
      return lines.join("\n");
    })
  );

  // arcane_template_get_content
  register(
    "arcane_template_get_content",
    {
      title: "Get template content",
      description: "Get the Docker Compose YAML content of a template",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      templateId: z.string().describe("Template ID"),
    },
    },
    toolHandler(async ({ templateId }, client) => {
      const response = await client.get<{ data: { content: string } }>(
        `/templates/${templateId}/content`
      );

      return response.data.content;
    })
  );

  // arcane_template_create
  register(
    "arcane_template_create",
    {
      title: "Create template",
      description: "Create a new Docker Compose template",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      name: z.string().describe("Template name"),
      description: z.string().optional().describe("Template description"),
      category: z.string().optional().describe("Category"),
      content: z.string().describe("Docker Compose YAML content"),
    },
    },
    toolHandler(async ({ name, description, category, content }, client) => {
      const response = await client.post<{ data: { id: string; name: string } }>(
        "/templates",
        { name, description, category, content }
      );

      return `Template created: ${response.data.name} (ID: ${response.data.id})`;
    })
  );

  // arcane_template_update
  register(
    "arcane_template_update",
    {
      title: "Update template",
      description: "Update a Docker Compose template",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      templateId: z.string().describe("Template ID"),
      name: z.string().optional().describe("New name"),
      description: z.string().optional().describe("New description"),
      category: z.string().optional().describe("New category"),
      content: z.string().optional().describe("New YAML content"),
    },
    },
    toolHandler(async ({ templateId, name, description, category, content }, client) => {
      const body: Record<string, unknown> = {};
      if (name) body.name = name;
      if (description) body.description = description;
      if (category) body.category = category;
      if (content) body.content = content;

      await client.put(`/templates/${templateId}`, body);
      return `Template ${templateId} updated.`;
    })
  );

  // arcane_template_delete
  register(
    "arcane_template_delete",
    {
      title: "Delete template",
      description: "Delete a Docker Compose template",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      templateId: z.string().describe("Template ID"),
    },
    },
    toolHandler(async ({ templateId }, client) => {
      await client.delete(`/templates/${templateId}`);
      return `Template ${templateId} deleted.`;
    })
  );

  // arcane_template_get_variables
  register(
    "arcane_template_get_variables",
    {
      title: "Get template variables",
      description: "Get global template variables",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    toolHandler(async (_params, client) => {
      const { data: vars } = await client.get<ResponseOf<"listVariables">>("/templates/variables");
      if (!vars || vars.length === 0) return "No global variables configured.";
      const lines = ["Global Variables:\n"];
      for (const v of vars) {
        const value = v.isSecret ? "<secret>" : (v.value ?? "");
        const scope = v.allEnvironments ? "all environments" : `${v.environmentIds?.length ?? 0} environment(s)`;
        lines.push(`  ${v.key ?? v.id}: ${value} (${scope})`);
      }
      return lines.join("\n");
    })
  );

  // arcane_template_update_variables
  register(
    "arcane_template_update_variables",
    {
      title: "Update template variables",
      description: "Update global template variables",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      variables: z.record(z.string(), z.string()).describe("Variables to set (key-value pairs)"),
    },
    },
    toolHandler(async ({ variables }, client) => {
      await client.put("/templates/variables", { variables });
      return "Global variables updated.";
    })
  );

}
