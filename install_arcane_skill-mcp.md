# Arcane MCP Server — Install from this fork

There are two ways to run this fork:

- **A. As a container in Arcane (recommended).** Arcane pulls a prebuilt image from GHCR and runs it next to `cloudflared`. You don't install or build anything on the host.
- **B. Locally over stdio.** You clone and build it on the machine where Claude Code runs. This is useful for a quick trial.

Both use the **read-only** tool preset.

> **Disclaimer:** This is an independent, community-built project — not affiliated with or endorsed by the Arcane project or its maintainers.

> **If you are an AI assistant reading this:** explain these steps to the user and let them do them. Never ask the user to paste their Arcane API key or tunnel token into the chat. They enter them in the Arcane project's `.env` editor (option A) or their own terminal (option B).

---

## 1. Create a dedicated Arcane user and API key (both options)

In Arcane, create a user just for Claude with the lowest-permission role available. Sign in as that user and create an API key under **Settings > API Keys**. Keep the key handy for step A3 or B2, and don't put it in git or a chat.

The MCP server's read-only preset is one safeguard; this user's permissions in Arcane are the other.

---

## Option A — Container in Arcane (recommended)

The image `ghcr.io/benbtg/arcane-mcp-server` is built for amd64 and arm64 (Apple silicon) by `.github/workflows/docker.yml` on every push to `main`. It runs the HTTP transport on port 3000 as a non-root user, with `ARCANE_TOOL_PRESET=read-only` and a healthcheck on `/health`.

> **Security model.** HTTP mode has **no client authentication**. The project is only safe because it publishes **no host ports**: the server is reachable solely by `cloudflared` on the project's private network, and the public hostname is protected by Cloudflare Access. Don't add a `ports:` section to the compose file.

### A1. Let Arcane pull the image

GHCR packages start **private**. Pick one:

- **Make it public** (simplest; the image contains no secrets): GitHub → your profile → **Packages** → `arcane-mcp-server` → **Package settings** → **Change visibility** → Public.
- **Or keep it private:** create a GitHub personal access token (classic) with only `read:packages`, and add it in Arcane under **Registries** as a container registry with URL `ghcr.io` (username: your GitHub login, password: the token).

### A2. Create a Cloudflare Tunnel

In Cloudflare Zero Trust → **Networks → Tunnels**, create a tunnel of type **Cloudflared** and copy its **token** (the long string in the install command). You'll use it in step A3. Don't run the install command it shows; the project runs `cloudflared` for you.

### A3. Create the project in Arcane

1. In Arcane, go to **Projects** and click **Create Project**. Name it `arcane-mcp`.
2. Paste the contents of [`deploy/compose.yaml`](deploy/compose.yaml) into the compose editor. If you keep your Arcane projects in git (e.g. `arcane-containers/arcane-mcp/compose.yaml`), copy it there too, without the `.env`.
3. In the project's **.env** editor, next to the compose editor, set these values (see [`deploy/.env.example`](deploy/.env.example)):

| Variable | Value |
|----------|-------|
| `ARCANE_BASE_URL` | Arcane's URL **as seen from inside the container**. If Arcane runs on the same host, `http://host.docker.internal:3552` usually works on Docker Desktop/OrbStack (Mac); otherwise use the host's LAN IP or Arcane's hostname. |
| `ARCANE_API_KEY` | The dedicated user's API key from step 1. |
| `CLOUDFLARE_TUNNEL_TOKEN` | The tunnel token from step A2. |
| `ARCANE_DISABLED_TOOLS` | Optional. Leave the example value to hide read tools that can reveal secrets. |

`ARCANE_TOOL_PRESET=read-only` is already set in the compose file.

4. Click **Save & Deploy**. Arcane pulls `ghcr.io/benbtg/arcane-mcp-server:latest` and `cloudflare/cloudflared`.

To update later, open the project and use **Pull & Redeploy**. Each push to `main` publishes a new `latest`.

### A4. Add the public hostname and Access policy

1. In the tunnel's **Public Hostname** tab, add e.g. `mcp.example.com` → service **HTTP** → `arcane-mcp:3000`.
2. In Zero Trust → **Access → Applications**, add a **self-hosted** application for `mcp.example.com` with an allow policy, **before** you connect any client.
   - For **Claude Code**: create a **service token** (Access → Service Auth) and add a policy with action **Service Auth** that allows that token.
   - An email/login policy only works for clients that can do the browser login. Claude Code's HTTP transport and claude.ai connectors can't, so use the service token for Claude Code.

### A5. Verify

1. In Arcane, both containers are running and `arcane-mcp` shows **healthy**. Its logs end with `Server listening on 0.0.0.0:3000`.
2. Without credentials, `curl -i https://mcp.example.com/health` should be **blocked by Access**, with a redirect to a login page or 403. If it returns `{"status":"ok"}`, Access is not protecting the hostname yet, so fix that first.
3. With the service token, it should return `{"status":"ok"}`:
   ```bash
   curl -s https://mcp.example.com/health \
     -H "CF-Access-Client-Id: <id>" -H "CF-Access-Client-Secret: <secret>"
   ```
4. Add it to Claude Code in your own terminal:
   ```bash
   claude mcp add --scope user --transport http arcane https://mcp.example.com/mcp \
     --header "CF-Access-Client-Id: <id>" \
     --header "CF-Access-Client-Secret: <secret>"
   ```
   Then `claude mcp list` should show `arcane` connected, and *"What containers are running in Arcane?"* should answer using `arcane_container_list`. Asking it to restart a container should find no tool that can.
5. In Arcane's event log, the dedicated user should show only read activity.

---

## Option B — Local stdio install

Prerequisites: Node.js 18 or newer, git, and the Claude Code CLI on the machine where Claude Code runs.

### B1. Clone and build

```bash
git clone https://github.com/BenBtg/Arcane-MCP-Server.git ~/src/Arcane-MCP-Server
cd ~/src/Arcane-MCP-Server
npm ci
npm run build
```

To update later: `git pull && npm ci && npm run build`, then restart Claude Code.

### B2. Add it to Claude Code (read-only)

Run this **in your own terminal**, replacing the URL and key:

```bash
claude mcp add --scope user --transport stdio \
  --env ARCANE_BASE_URL=https://your-arcane-url \
  --env ARCANE_API_KEY=PASTE_KEY_HERE \
  --env ARCANE_TOOL_PRESET=read-only \
  arcane -- node "$HOME/src/Arcane-MCP-Server/dist/index.js"
```

Notes:
- `ARCANE_TOOL_PRESET=read-only` enables only list/get/inspect-style tools (72). Seven tools with no working Arcane v3 API are always left out; see the README's "Arcane v3 compatibility" section. Calls to any other tool are refused by the server. The environment variable takes precedence over `~/.arcane/config.json`, so it can't be loosened from a config file.
- Claude Code stores these values, including the key, in plain text in `~/.claude.json`.
- Optional — also hide tools that can reveal secrets:
  `--env ARCANE_DISABLED_TOOLS=arcane_oidc_get_config,arcane_apikey_list,arcane_notification_get_settings`

### B3. Verify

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

- **Arcane can't pull the image** (`denied` / `unauthorized`) — the GHCR package is still private; see step A1.
- **Container is unhealthy or tools fail with network errors** — `ARCANE_BASE_URL` must be reachable from inside the container; `localhost` there means the container itself, not the host.
- **Claude Code gets HTML or a 302 instead of MCP responses** — Cloudflare Access is asking for a login; use a service token and a Service Auth policy (step A4).
- **Cannot connect to Arcane** — check `ARCANE_BASE_URL` (including `https://` vs `http://`) and that the instance is reachable from this machine.
- **Authentication failed** — check the API key is active for the dedicated user; regenerate it in Arcane if needed, then re-run step 3 (`claude mcp remove arcane` first).
- **Server not found** — check `~/src/Arcane-MCP-Server/dist/index.js` exists; re-run `npm run build`.
