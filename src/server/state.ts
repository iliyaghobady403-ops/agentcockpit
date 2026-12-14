import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { buildSpend, slimSession } from "../core/aggregate.js";
import { detectAnomalies } from "../core/anomalies.js";
import { auditSources } from "../core/mcp-audit.js";
import { parseAny } from "../core/parsers.js";
import { Pricing } from "../core/pricing.js";
import { DEFAULT_BUDGET, totalTokens, type Alert, type BudgetConfig, type Checkpoint, type McpAuditReport, type Overview, type PriceRow, type Session } from "../core/types.js";
import { Discovery, type OllamaStatus } from "./discovery.js";
import { GitCheckpoints } from "./git-checkpoints.js";
import { readMcpSources } from "./mcp-audit.js";

export const VERSION = "1.0.1";

export interface CockpitOptions {
  repo?: string;
  home?: string;
  configDir?: string;
  demo?: boolean;
  extraPaths?: string[];
  ollama?: boolean;
  maxAgeDays?: number;
}

interface Config { budget: BudgetConfig; pricing: Partial<PriceRow>[] }

/** The daemon's single source of truth: sessions, alerts, checkpoints, MCP audit, budget & pricing. */
export class Cockpit extends EventEmitter {
  readonly repo: string;
  readonly git: GitCheckpoints;
  readonly demo: boolean;
  private home: string;
  private configPath: string;
  private config: Config;
  pricing: Pricing;
  private discovery: Discovery;
  private discovered: Session[] = [];
  private ingested = new Map<string, Session>();
  private ollama: OllamaStatus = { up: false, models: [] };
  private checkpoints: Checkpoint[] = [];
  private mcp: McpAuditReport = auditSources([]);
  private lastMcpScan = 0;
  private alertIds = new Set<string>();
  private timer?: NodeJS.Timeout;
  private scanning: Promise<void> | null = null;
  private lastSignature = "";

  constructor(opts: CockpitOptions = {}) {
    super();
    this.repo = resolve(opts.repo ?? process.cwd());
    this.home = opts.home ?? homedir();
    this.demo = !!opts.demo;
    const dir = opts.configDir ?? process.env.AGENTCOCKPIT_HOME ?? join(this.home, ".agentcockpit");
    this.configPath = join(dir, "config.json");
    this.config = this.loadConfig();
    this.pricing = new Pricing(this.config.pricing);
    this.git = new GitCheckpoints(this.repo);
    this.discovery = new Discovery(this.pricing, { home: this.home, repo: this.repo, extraPaths: opts.extraPaths, ollamaUrl: opts.ollama === false ? false : undefined, maxAgeDays: opts.maxAgeDays });
  }

  private loadConfig(): Config {
    try {
      if (existsSync(this.configPath)) {
        const j = JSON.parse(readFileSync(this.configPath, "utf8"));
        return { budget: { ...DEFAULT_BUDGET, ...(j.budget ?? {}) }, pricing: Array.isArray(j.pricing) ? j.pricing : [] };
      }
    } catch { /* fall through */ }
    return { budget: { ...DEFAULT_BUDGET }, pricing: [] };
  }
  private saveConfig() {
    mkdirSync(join(this.configPath, ".."), { recursive: true });
    writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
  }

  get budget(): BudgetConfig { return this.config.budget; }

  updateBudget(patch: Partial<BudgetConfig> & { pricing?: Partial<PriceRow>[] }): BudgetConfig {
    const b = { ...this.config.budget };
    for (const k of Object.keys(DEFAULT_BUDGET) as (keyof BudgetConfig)[]) {
      const v = Number((patch as any)[k]);
      if ((patch as any)[k] !== undefined && Number.isFinite(v) && v >= 0) b[k] = v;
    }
    this.config.budget = b;
    if (Array.isArray(patch.pricing)) {
      const byId = new Map(this.config.pricing.map((p) => [p.id, p]));
      for (const p of patch.pricing) if (p && typeof p.id === "string") byId.set(p.id, { ...(byId.get(p.id) ?? {}), ...p });
      this.config.pricing = [...byId.values()];
      this.pricing = new Pricing(this.config.pricing);
      this.discovery.setPricing(this.pricing);
    }
    this.saveConfig();
    this.emit("update", "budget");
    return b;
  }

  ingest(text: string, filename = "upload.jsonl"): Session {
    const s = parseAny(text, { pricing: this.pricing, filename, source: "upload:" + filename });
    if (!s) throw new Error("Unrecognized log format (expected Claude Code / Codex / Aider / OpenAI-style JSONL)");
    this.ingested.set(s.id, s);
    this.emit("update", "ingest");
    return s;
  }

  sessions(): Session[] {
    const map = new Map<string, Session>();
    for (const s of this.discovered) map.set(s.id, s);
    for (const s of this.ingested.values()) map.set(s.id, s);
    return [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  alerts(now = Date.now()): Alert[] { return detectAnomalies(this.sessions(), this.config.budget, now); }

  async refreshCheckpoints() {
    try { this.checkpoints = await this.git.list(); } catch { this.checkpoints = []; }
  }

  async refreshMcp(force = false) {
    if (!force && Date.now() - this.lastMcpScan < 30_000) return this.mcp;
    this.mcp = auditSources(await readMcpSources({ home: this.home, repo: this.repo }));
    this.lastMcpScan = Date.now();
    return this.mcp;
  }

  async refresh(): Promise<void> {
    if (this.scanning) return this.scanning;
    this.scanning = (async () => {
      const r = await this.discovery.scan();
      this.discovered = r.sessions;
      this.ollama = r.ollama;
      await Promise.all([this.refreshCheckpoints(), this.refreshMcp()]);
      const sig = this.sessions().map((s) => s.id + ":" + s.updatedAt + ":" + s.turns.length).join("|") + "#" + this.checkpoints.map((c) => c.id).join(",") + "#" + this.mcp.score;
      if (sig !== this.lastSignature) { this.lastSignature = sig; this.emit("update", "scan"); }
      for (const a of this.alerts()) if (!this.alertIds.has(a.id)) { this.alertIds.add(a.id); this.emit("alert", a); }
    })().finally(() => { this.scanning = null; });
    return this.scanning;
  }

  start(intervalMs = 4000) {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), intervalMs);
    this.timer.unref?.();
  }
  stop() { if (this.timer) clearInterval(this.timer); }

  async createCheckpoint(label?: string, agent?: string) {
    const cp = await this.git.create({ label, agent });
    await this.refreshCheckpoints();
    this.emit("checkpoint", cp);
    this.emit("update", "checkpoint");
    return cp;
  }
  async rollback(id: string) {
    const r = await this.git.rollback(id);
    await this.refreshCheckpoints();
    this.emit("rollback", { id, safety: r.safety.id });
    this.emit("update", "rollback");
    return r;
  }

  /** Models with tokens but no matching price row (e.g. newly released models). */
  unpricedModels(sessions: Session[]): { model: string; tokens: number; sessions: number }[] {
    const m = new Map<string, { model: string; tokens: number; sessions: number }>();
    for (const s of sessions) {
      const models = s.models?.length ? s.models : s.model ? [s.model] : [];
      for (const name of models) {
        if (!name || this.pricing.resolve(name)) continue;
        const tok = totalTokens(s.tokens);
        if (!tok) continue;
        const e = m.get(name) ?? { model: name, tokens: 0, sessions: 0 };
        e.tokens += tok; e.sessions++;
        m.set(name, e);
      }
    }
    return [...m.values()].sort((a, b) => b.tokens - a.tokens);
  }

  async overview(): Promise<Overview> {
    const now = Date.now();
    const sessions = this.sessions();
    const isGit = await this.git.isRepo();
    return {
      mode: this.demo ? "demo" : "live",
      version: VERSION,
      generatedAt: now,
      repo: { path: this.repo, isGit, branch: isGit ? await this.git.branch() : undefined, name: basename(this.repo) },
      sessions: sessions.map((s) => slimSession(s)),
      alerts: this.alerts(now),
      spend: buildSpend(sessions, now),
      checkpoints: this.checkpoints,
      mcp: this.mcp,
      pricing: this.pricing.list(),
      budget: this.config.budget,
      unpricedModels: this.unpricedModels(sessions),
      ollama: this.ollama,
    };
  }
}
