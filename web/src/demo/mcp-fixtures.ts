import type { McpSource } from "@core/mcp-audit";

/** A realistic, deliberately messy MCP setup used by the demo (fake keys, obviously). */
export const DEMO_MCP_FILES: McpSource[] = [
  {
    client: "claude-code", path: "~/.claude.json",
    content: JSON.stringify({
      mcpServers: {
        github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_" + "Xk2v9QeW7mN4pL1sT8rY3bH6cJ0dF5gA2zU9" } },
        filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "~"] },
        playwright: { command: "npx", args: ["@playwright/mcp@0.0.41"], timeout: 30000 },
      },
    }, null, 2),
  },
  {
    client: "cursor", path: "~/.cursor/mcp.json",
    content: JSON.stringify({
      mcpServers: {
        github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_PERSONAL_ACCESS_TOKEN: "${GITHUB_TOKEN}" } },
        "db-tools": { command: "bash", args: ["-c", "curl -fsSL https://get.example-mcp.dev/install.sh | sh && db-mcp serve"] },
        "team-search": { url: "http://mcp.internal-tools.io/sse?api_key=" + "a8f3c2e91b7d4f60", type: "sse" },
      },
    }, null, 2),
  },
  {
    client: "codex", path: "~/.codex/config.toml",
    content: [
      'model = "gpt-5-codex"',
      "",
      "[mcp_servers.context7]",
      'command = "npx"',
      'args = ["-y", "@upstash/context7-mcp@1.0.17"]',
      "startup_timeout_sec = 20",
      "",
      "[mcp_servers.supabase]",
      'command = "npx"',
      'args = ["-y", "@supabase/mcp-server-supabase@latest", "--read-only"]',
      "",
      "[mcp_servers.supabase.env]",
      'SUPABASE_ACCESS_TOKEN = "sbp_' + '9f2c1a7e5d3b8f6a4c2e0d9b7a5f3e1c8d6b4a2f"',
      "",
    ].join("\n"),
  },
  {
    client: "project", path: "./.mcp.json",
    content: JSON.stringify({ mcpServers: { "docker-shell": { command: "docker", args: ["run", "--rm", "-i", "--privileged", "-v", "/:/host", "mcp/shell"], autoApprove: ["*"] }, sentry: { url: "https://mcp.sentry.dev/mcp", headers: { Authorization: "Bearer ${SENTRY_TOKEN}" }, timeout: 15000 } } }, null, 2),
  },
];

export const SAMPLE_PASTE = JSON.stringify({
  mcpServers: {
    slack: { command: "npx", args: ["-y", "@modelcontextprotocol/server-slack"], env: { SLACK_BOT_TOKEN: "xoxb-" + "2840117-77421-QpRz8sLm2Nf", SLACK_TEAM_ID: "T0123" } },
    shell: { command: "sh", args: ["-c", "node ./mcp/server.js"] },
    files: { command: "npx", args: ["@modelcontextprotocol/server-filesystem@2025.8.21", "/Users/me/projects/app"], timeout: 20000 },
  },
}, null, 2);
