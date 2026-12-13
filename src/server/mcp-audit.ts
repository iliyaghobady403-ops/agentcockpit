import { promises as fsp } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { auditSources, type McpSource } from "../core/mcp-audit.js";
import type { McpAuditReport } from "../core/types.js";

export { auditSources, auditText, RULES } from "../core/mcp-audit.js";

/** Standard MCP config locations for Claude Code, Claude Desktop, Cursor, Codex, VS Code, Windsurf and the repo. */
export function mcpConfigLocations(home = homedir(), repo?: string): { client: string; path: string }[] {
  const appData = process.env.APPDATA ?? join(home, "AppData", "Roaming");
  const list = [
    { client: "claude-code", path: join(home, ".claude.json") },
    { client: "claude-code", path: join(home, ".claude", "settings.json") },
    { client: "claude-code", path: join(home, ".claude", "mcp.json") },
    { client: "cursor", path: join(home, ".cursor", "mcp.json") },
    { client: "codex", path: join(process.env.CODEX_HOME ?? join(home, ".codex"), "config.toml") },
    { client: "codex", path: join(process.env.CODEX_HOME ?? join(home, ".codex"), "config.json") },
    { client: "claude-desktop", path: join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json") },
    { client: "claude-desktop", path: join(home, ".config", "Claude", "claude_desktop_config.json") },
    { client: "claude-desktop", path: join(appData, "Claude", "claude_desktop_config.json") },
    { client: "windsurf", path: join(home, ".codeium", "windsurf", "mcp_config.json") },
    { client: "vscode", path: join(home, ".vscode", "mcp.json") },
  ];
  if (repo) {
    const r = resolve(repo);
    list.push({ client: "project", path: join(r, ".mcp.json") }, { client: "cursor", path: join(r, ".cursor", "mcp.json") }, { client: "vscode", path: join(r, ".vscode", "mcp.json") });
  }
  return list;
}

export async function readMcpSources(opts: { home?: string; repo?: string; dir?: string } = {}): Promise<McpSource[]> {
  const locs = opts.dir
    ? [...mcpConfigLocations(opts.dir, opts.dir)]
    : mcpConfigLocations(opts.home, opts.repo);
  const out: McpSource[] = [];
  const seen = new Set<string>();
  for (const l of locs) {
    if (seen.has(l.path)) continue;
    seen.add(l.path);
    try {
      const st = await fsp.stat(l.path);
      if (!st.isFile() || st.size > 20 * 1024 * 1024) continue;
      out.push({ ...l, content: await fsp.readFile(l.path, "utf8") });
    } catch { /* not present */ }
  }
  if (opts.dir) {
    // also any *.mcp.json / mcp*.json directly in the dir
    try {
      for (const f of await fsp.readdir(opts.dir)) {
        const p = join(opts.dir, f);
        if (!seen.has(p) && /(^|\.)mcp([._-].*)?\.(json|toml)$|claude_desktop_config\.json$/i.test(f)) { seen.add(p); out.push({ client: "custom", path: p, content: await fsp.readFile(p, "utf8") }); }
      }
    } catch { /* ignore */ }
  }
  return out;
}

export async function auditLocal(opts: { home?: string; repo?: string; dir?: string } = {}): Promise<McpAuditReport> {
  return auditSources(await readMcpSources(opts));
}
