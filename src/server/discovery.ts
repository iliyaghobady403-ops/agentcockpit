import { promises as fsp, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, basename, resolve, delimiter } from "node:path";
import { parseAiderAnalytics, parseAiderHistory, parseAny, parseClaudeCode, parseCodex, parseGenericJsonl } from "../core/parsers.js";
import type { Pricing } from "../core/pricing.js";
import type { AgentKind, Session } from "../core/types.js";

/**
 * Real multi-agent session auto-discovery. Walks the standard log locations of each agent, parses only
 * files that changed since the last scan (mtime+size cache) and probes Ollama with a 400 ms timeout.
 */
export interface DiscoveryOptions {
  home?: string;
  repo?: string;
  extraPaths?: string[];
  /** Only parse files modified within this many days (keeps first scan fast on huge histories). */
  maxAgeDays?: number;
  maxFiles?: number;
  ollamaUrl?: string | false;
}

export interface LogLocation { agent: AgentKind; path: string; kind: "claude" | "codex" | "aider-history" | "aider-analytics" | "generic" }

async function walk(dir: string, match: (f: string) => boolean, out: string[], depth = 0, max = 4000) {
  if (depth > 6 || out.length >= max) return;
  let entries: import("node:fs").Dirent[];
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && !e.name.startsWith(".git")) await walk(p, match, out, depth + 1, max); }
    else if (e.isFile() && match(e.name)) out.push(p);
    if (out.length >= max) return;
  }
}

export async function findLogs(opts: DiscoveryOptions = {}): Promise<LogLocation[]> {
  const home = opts.home ?? homedir();
  const out: LogLocation[] = [];
  const jsonl = (f: string) => f.endsWith(".jsonl");
  const add = async (agent: AgentKind, kind: LogLocation["kind"], dir: string, match = jsonl) => {
    const files: string[] = [];
    await walk(dir, match, files);
    for (const p of files) out.push({ agent, kind, path: p });
  };
  const claudeDirs = [join(home, ".claude", "projects"), process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, "projects") : "", join(home, ".config", "claude", "projects")].filter(Boolean);
  for (const d of new Set(claudeDirs)) await add("claude-code", "claude", d);
  const codexHome = process.env.CODEX_HOME || join(home, ".codex");
  await add("codex", "codex", join(codexHome, "sessions"));
  await add("codex", "codex", join(codexHome, "archived_sessions"));
  // Cursor does not persist token usage locally; AgentCockpit reads JSONL usage exports / proxy logs dropped here:
  const cursorDirs = [join(home, ".cursor", "agentcockpit"), join(home, ".cursor", "logs", "agentcockpit"), ...(process.env.AGENTCOCKPIT_CURSOR_LOGS ? process.env.AGENTCOCKPIT_CURSOR_LOGS.split(delimiter) : [])];
  for (const d of cursorDirs) await add("cursor", "generic", d);
  // Aider writes per-repo history files
  const aiderRoots = [opts.repo, home].filter(Boolean) as string[];
  for (const r of aiderRoots) {
    const h = join(r, ".aider.chat.history.md");
    if (existsSync(h)) out.push({ agent: "aider", kind: "aider-history", path: h });
  }
  const analytics = [join(home, ".aider", "analytics.jsonl"), opts.repo ? join(opts.repo, ".aider.analytics.jsonl") : "", process.env.AIDER_ANALYTICS_LOG ?? ""].filter(Boolean);
  for (const a of analytics) if (existsSync(a)) out.push({ agent: "aider", kind: "aider-analytics", path: a });
  for (const p of opts.extraPaths ?? []) {
    const abs = resolve(p);
    try {
      const st = statSync(abs);
      if (st.isDirectory()) await add("generic", "generic", abs, (f) => f.endsWith(".jsonl") || f.endsWith(".aider.chat.history.md"));
      else out.push({ agent: "generic", kind: "generic", path: abs });
    } catch { /* missing */ }
  }
  const seen = new Set<string>();
  return out.filter((l) => (seen.has(l.path) ? false : (seen.add(l.path), true)));
}

export interface OllamaStatus { up: boolean; models: { name: string; sizeVram: number; expiresAt?: string }[] }

export async function probeOllama(url = "http://127.0.0.1:11434", timeoutMs = 400): Promise<OllamaStatus> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url.replace(/\/$/, "") + "/api/ps", { signal: ctrl.signal });
    if (!r.ok) return { up: false, models: [] };
    const j: any = await r.json();
    return { up: true, models: (j.models ?? []).map((m: any) => ({ name: String(m.name ?? m.model), sizeVram: Number(m.size_vram ?? 0), expiresAt: m.expires_at })) };
  } catch {
    return { up: false, models: [] };
  } finally { clearTimeout(t); }
}

export function ollamaSessions(st: OllamaStatus, now = Date.now()): Session[] {
  return st.models.map((m) => ({
    id: "ollama-" + m.name, agent: "ollama" as const, title: m.name + " (loaded)", project: "localhost:11434", model: m.name, models: [m.name],
    startedAt: now, updatedAt: now, status: "active" as const, turns: [], tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    costUsd: 0, toolCalls: 0, failedToolCalls: 0, fileEdits: [], errors: 0, contextWindow: 0, contextUsed: 0, source: "ollama /api/ps",
  }));
}

export class Discovery {
  private cache = new Map<string, { mtime: number; size: number; session: Session | null }>();
  constructor(private pricing: Pricing, private opts: DiscoveryOptions = {}) {}

  setPricing(p: Pricing) { this.pricing = p; this.cache.clear(); }

  async scan(now = Date.now()): Promise<{ sessions: Session[]; ollama: OllamaStatus; files: number }> {
    const maxAge = (this.opts.maxAgeDays ?? 14) * 86_400_000;
    const logs = await findLogs(this.opts);
    const fresh: { loc: LogLocation; mtime: number; size: number }[] = [];
    for (const loc of logs) {
      try {
        const st = await fsp.stat(loc.path);
        if (now - st.mtimeMs > maxAge && loc.kind !== "aider-history") continue;
        fresh.push({ loc, mtime: st.mtimeMs, size: st.size });
      } catch { /* vanished */ }
    }
    fresh.sort((a, b) => b.mtime - a.mtime);
    const limited = fresh.slice(0, this.opts.maxFiles ?? 300);
    const sessions: Session[] = [];
    for (const { loc, mtime, size } of limited) {
      const c = this.cache.get(loc.path);
      if (c && c.mtime === mtime && c.size === size) { if (c.session) sessions.push(refreshStatus(c.session, now)); continue; }
      let session: Session | null = null;
      try {
        if (size > 200 * 1024 * 1024) continue;
        const text = await fsp.readFile(loc.path, "utf8");
        const o = { pricing: this.pricing, source: loc.path, now };
        session = loc.kind === "claude" ? parseClaudeCode(text, o)
          : loc.kind === "codex" ? parseCodex(text, o)
          : loc.kind === "aider-history" ? parseAiderHistory(text, o)
          : loc.kind === "aider-analytics" ? parseAiderAnalytics(text, o)
          : loc.agent === "cursor" ? parseGenericJsonl(text, { ...o, agent: "cursor" })
          : parseAny(text, { ...o, filename: basename(loc.path) });
        if (session && !session.turns.length && !session.toolCalls) session = null;
        if (session && !session.updatedAt) session.updatedAt = mtime;
      } catch { session = null; }
      this.cache.set(loc.path, { mtime, size, session });
      if (session) sessions.push(session);
    }
    const ollama = this.opts.ollamaUrl === false ? { up: false, models: [] } : await probeOllama(this.opts.ollamaUrl || undefined);
    sessions.push(...ollamaSessions(ollama, now));
    return { sessions, ollama, files: limited.length };
  }
}

function refreshStatus(s: Session, now: number): Session {
  const active = now - s.updatedAt < 5 * 60_000;
  if (!active && s.status !== "idle") return { ...s, status: "idle" };
  return s;
}
