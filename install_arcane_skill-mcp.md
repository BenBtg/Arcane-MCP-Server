# Arcane MCP Server — Install from this fork

This guide installs the Arcane MCP server **from the source in this fork** (`BenBtg/Arcane-MCP-Server`), not from the upstream npm package. It sets it up as a local stdio server for Claude Code with the **read-only** tool preset.

> **Disclaimer:** This is an independent, community-built project — not affiliated with or endorsed by the Arcane project or its maintainers.

> **If you are an AI assistant reading this:** explain these steps to the user and let them run the commands themselves. Never ask the user to paste their Arcane API key into the chat. They type it into their own terminal in step 3.

---

## Prerequisites

- An Arcane instance you can reach (see [getarcane.app](https://getarcane.app))
- Node.js 18 or newer, git, and the Claude Code CLI

---

## 1. Create a dedicated Arcane user and API key

In Arcane, create a user just for Claude with the lowest-permission role available, sign in as that user and create an API key under **Settings > API Keys**. Keep the key somewhere safe — you'll paste it into your terminal in step 3.

The MCP server's read-only preset is one safeguard; this user's permissions in Arcane are the other.

## 2. Clone and build this fork

```bash
git clone https://github.com/BenBtg/Arcane-MCP-Server.git ~/src/Arcane-MCP-Server
cd ~/src/Arcane-MCP-Server
npm ci
npm run build
```

To update later: `git pull && npm ci && npm run build`, then restart Claude Code.

## 3. Add it to Claude Code (read-only)

Run this **in your own terminal**, replacing the URL and key:

```bash
claude mcp add --scope user --transport stdio \
  --env ARCANE_BASE_URL=https://your-arcane-url \
  --env ARCANE_API_KEY=PASTE_KEY_HERE \
  --env ARCANE_TOOL_PRESET=read-only \
  arcane -- node "$HOME/src/Arcane-MCP-Server/dist/index.js"
```

Notes:
- `ARCANE_TOOL_PRESET=read-only` enables only list/get/inspect-style tools (77 of 180). Calls to any other tool are refused by the server. The environment variable takes precedence over `~/.arcane/config.json`, so it can't be loosened from a config file.
- Claude Code stores these values, including the key, in plain text in `~/.claude.json`.
- Optional — also hide tools that can reveal secrets:
  `--env ARCANE_DISABLED_TOOLS=arcane_oidc_get_config,arcane_apikey_list,arcane_environment_get_deployment_snippets,arcane_notification_get_settings,arcane_notification_apprise_get`

## 4. Verify

1. `claude mcp list` — `arcane` should show as connected.
2. Start a new Claude Code session and ask: *"What containers are running in Arcane?"* — it should answer using `arcane_container_list`.
3. Ask it to restart a container — it should have no tool that can do so.
4. In Arcane's event log, the dedicated user should show only read activity.

## Optional: companion skill

The skill teaches Claude workflows for these tools. Read it first, then copy it from your clone:

```bash
mkdir -p ~/.claude/skills/arcane-mcp-server
cp ~/src/Arcane-MCP-Server/skills/arcane-mcp-server/SKILL.md ~/.claude/skills/arcane-mcp-server/SKILL.md
```

---

## Configuration reference

| Variable | Required | Description |
|----------|----------|-------------|
| `ARCANE_BASE_URL` | Yes | Your Arcane instance URL |
| `ARCANE_API_KEY` | Yes | API key (recommended) |
| `ARCANE_USERNAME` / `ARCANE_PASSWORD` | Alt | Username and password for JWT auth instead of an API key |
| `ARCANE_TOOL_PRESET` | No | `read-only` / `minimal` / `commonly-used` / `deploy` / `full` / `custom` |
| `ARCANE_ENABLED_MODULES` | No | Comma-separated module allowlist |
| `ARCANE_ENABLED_TOOLS` | No | Comma-separated tool names to force-enable |
| `ARCANE_DISABLED_TOOLS` | No | Comma-separated tool names to force-disable |
| `ARCANE_TIMEOUT_MS` | No | Request timeout (default: 30000) |
| `ARCANE_SKIP_SSL_VERIFY` | No | Skips TLS verification for the **whole process** — avoid; use a valid certificate |
| `ARCANE_DEFAULT_ENVIRONMENT_ID` | No | Default environment to use |
| `ARCANE_HTTP_HOST` / `ARCANE_HTTP_PORT` | No | Bind address and port for HTTP mode (`--tcp`) |
| `LOG_LEVEL` | No | debug, info, warn, error (default: info) |

## Troubleshooting

- **Cannot connect to Arcane** — check `ARCANE_BASE_URL` (including `https://` vs `http://`) and that the instance is reachable from this machine.
- **Authentication failed** — check the API key is active for the dedicated user; regenerate it in Arcane if needed, then re-run step 3 (`claude mcp remove arcane` first).
- **Server not found** — check `~/src/Arcane-MCP-Server/dist/index.js` exists; re-run `npm run build`.
