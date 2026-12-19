/**
 * Event tracking tools for Arcane MCP Server
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toolHandler } from "../utils/tool-helpers.js";
import { moduleRegistrar, type ToolRegistry } from "./registry.js";
import type { ResponseOf } from "../types/v3.js";
import { MAX_DISPLAY_EVENTS } from "../constants.js";
import type { Schemas } from "../types/v3.js";
import { totalOf } from "../utils/format.js";

export function formatEvents(
  events: Schemas["Event"][] | null | undefined,
  pagination: Schemas["PaginationResponse"] | undefined,
  empty: string
): string {
  if (!events || events.length === 0) return empty;
  const lines = [`Found ${totalOf(pagination, events.length)} events:\n`];
  for (const event of events.slice(0, MAX_DISPLAY_EVENTS)) {
    const time = new Date(event.timestamp || event.createdAt).toLocaleString();
    lines.push(`[${time}] ${event.severity.toUpperCase()} ${event.type}: ${event.title}`);
    if (event.description) lines.push(`    ${event.description}`);
    if (event.resourceName) lines.push(`    Resource: ${event.resourceType ?? "resource"}/${event.resourceName}`);
    if (event.username) lines.push(`    User: ${event.username}`);
    lines.push("");
  }
  if (events.length > MAX_DISPLAY_EVENTS) {
    lines.push(`... and ${events.length - MAX_DISPLAY_EVENTS} more events`);
  }
  return lines.join("\n");
}

export function registerEventTools(server: McpServer, registry?: ToolRegistry): void {
  const register = moduleRegistrar(server, registry, "event");

  // arcane_event_list
  register(
    "arcane_event_list",
    {
      title: "List events",
      description: "List events across all environments",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      type: z.string().optional().describe("Filter by event type (exact type or category prefix, comma-separated)"),
      severity: z.string().optional().describe("Filter by severity (info, success, warning, error)"),
      search: z.string().optional().describe("Search event titles and resources"),
      start: z.number().optional().default(0).describe("Pagination start"),
      limit: z.number().optional().default(50).describe("Items per page"),
    },
    },
    toolHandler(async ({ type, severity, search, start, limit }, client) => {
      const response = await client.get<ResponseOf<"listEvents">>("/events", {
        type, severity, search, start, limit, includeTotal: true,
      });
      return formatEvents(response.data, response.pagination, "No events found.");
    })
  );

  // arcane_event_list_by_environment
  register(
    "arcane_event_list_by_environment",
    {
      title: "List environment events",
      description: "List events for a specific environment",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      environmentId: z.string().describe("Environment ID"),
      type: z.string().optional().describe("Filter by event type"),
      start: z.number().optional().default(0).describe("Pagination start"),
      limit: z.number().optional().default(50).describe("Items per page"),
    },
    },
    toolHandler(async ({ environmentId, type, start, limit }, client) => {
      const response = await client.get<ResponseOf<"getEventsByEnvironment">>(
        `/events/environment/${environmentId}`,
        { type, start, limit, includeTotal: true }
      );
      return formatEvents(response.data, response.pagination, "No events found for this environment.");
    })
  );

  // arcane_event_create
  register(
    "arcane_event_create",
    {
      title: "Create event",
      description: "Create a custom event for tracking",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      type: z.string().describe("Event type"),
      message: z.string().describe("Event message"),
      resourceType: z.string().optional().describe("Resource type"),
      resourceId: z.string().optional().describe("Resource ID"),
      resourceName: z.string().optional().describe("Resource name"),
      metadata: z.record(z.string(), z.unknown()).optional().describe("Additional metadata"),
    },
    },
    toolHandler(async ({ type, message, resourceType, resourceId, resourceName, metadata }, client) => {
      const response = await client.post<{ data: { id: string } }>("/events", {
        type,
        message,
        resourceType,
        resourceId,
        resourceName,
        metadata,
      });

      return `Event created: ${response.data.id}`;
    })
  );

  // arcane_event_delete
  register(
    "arcane_event_delete",
    {
      title: "Delete event",
      description: "Delete an event from the history",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      eventId: z.string().describe("Event ID to delete"),
    },
    },
    toolHandler(async ({ eventId }, client) => {
      await client.delete(`/events/${eventId}`);
      return `Event ${eventId} deleted.`;
    })
  );

}
