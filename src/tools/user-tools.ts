/**
 * User management tools for Arcane MCP Server
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { toolHandler } from "../utils/tool-helpers.js";
import { moduleRegistrar, type ToolRegistry } from "./registry.js";
import type { ResponseOf } from "../types/v3.js";
import { formatUser } from "./formatters.js";
import { totalOf } from "../utils/format.js";

export function registerUserTools(server: McpServer, registry?: ToolRegistry): void {
  const register = moduleRegistrar(server, registry, "user");
  // arcane_user_list
  register(
    "arcane_user_list",
    {
      title: "List users",
      description: "List all users in Arcane",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      search: z.string().optional().describe("Search query"),
      start: z.number().optional().default(0).describe("Pagination start"),
      limit: z.number().optional().default(20).describe("Items per page"),
    },
    },
    toolHandler(async ({ search, start, limit }, client) => {
      const response = await client.get<ResponseOf<"listUsers">>("/users", { search, start, limit });
      const users = response.data ?? [];
      if (users.length === 0) return "No users found.";

      const lines = [`Found ${totalOf(response.pagination, users.length)} users:\n`];
      for (const user of users) lines.push(formatUser(user, "    "), "");
      return lines.join("\n");
    })
  );

  // arcane_user_get
  register(
    "arcane_user_get",
    {
      title: "Get user details",
      description: "Get details of a specific user",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      userId: z.string().describe("User ID"),
    },
    },
    toolHandler(async ({ userId }, client) => {
      const { data: user } = await client.get<ResponseOf<"getUser">>(`/users/${userId}`);
      return formatUser(user, "  ");
    })
  );

  // arcane_user_create
  register(
    "arcane_user_create",
    {
      title: "Create user",
      description: "Create a new user",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      username: z.string().describe("Username"),
      password: z.string().min(8).describe("Password (minimum 8 characters)"),
      role: z.enum(["admin", "user", "readonly"]).optional().default("user").describe("User role"),
    },
    },
    toolHandler(async ({ username, password, role }, client) => {
      const response = await client.post<{ data: { id: string; username: string } }>("/users", {
        username,
        password,
        role,
      });

      return `User created: ${response.data.username} (ID: ${response.data.id})`;
    })
  );

  // arcane_user_update
  register(
    "arcane_user_update",
    {
      title: "Update user",
      description: "Update a user's settings",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
      userId: z.string().describe("User ID"),
      username: z.string().optional().describe("New username"),
      role: z.enum(["admin", "user", "readonly"]).optional().describe("New role"),
    },
    },
    toolHandler(async ({ userId, username, role }, client) => {
      const body: Record<string, unknown> = {};
      if (username) body.username = username;
      if (role) body.role = role;

      await client.put(`/users/${userId}`, body);
      return `User ${userId} updated.`;
    })
  );

  // arcane_user_delete
  register(
    "arcane_user_delete",
    {
      title: "Delete user",
      description: "[HIGH RISK] Delete a user account permanently",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
      userId: z.string().describe("User ID to delete"),
    },
    },
    toolHandler(async ({ userId }, client) => {
      await client.delete(`/users/${userId}`);
      return `User ${userId} deleted.`;
    })
  );

}
