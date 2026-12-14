/**
 * Shared, platform-neutral types used by the daemon (Node) and the Cockpit UI (browser).
 * Nothing in src/core may import Node built-ins so the same analysis runs 100% client-side.
 */
export type AgentKind = "claude-code" | "codex" | "cursor" | "aider" | "ollama" | "generic";

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ToolCall {
  name: string;
  /** Short normalized summary of the arguments (used for loop signatures). */
  input: string;
  ok: boolean;
  error?: string;
  id?: string;
}

export interface Turn {
  ts: number;
  role: "user" | "assistant" | "tool" | "system";
  model?: string;
  tokens?: TokenUsage;
  costUsd?: number;
  text?: string;
  tool?: ToolCall;
  /** Prompt size of this request (input + cache) — drives context pressure. */
  contextTokens?: number;
}

export interface Session {
  id: string;
  agent: AgentKind;
  title: string;
  project: string;
  model: string;
  models: string[];
  startedAt: number;
  updatedAt: number;
  status: "active" | "idle" | "error";
  turns: Turn[];
  tokens: TokenUsage;
  costUsd: number;
  toolCalls: number;
  failedToolCalls: number;
  fileEdits: string[];
  errors: number;
  contextWindow: number;
  contextUsed: number;
  source: string;
}

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export interface Alert {
  id: string;
  kind: "loop" | "context" | "burn-rate" | "budget-daily" | "budget-session";
  severity: Severity;
  sessionId?: string;
  agent?: AgentKind;
  title: string;
  detail: string;
  suggestion: string;
  ts: number;
}

export interface BudgetConfig {
  dailyUsd: number;
  sessionUsd: number;
  burnRateUsdPerHour: number;
  contextWarnRatio: number;
  loopThreshold: number;
}

export interface PriceRow {
  id: string;
  label: string;
  provider: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  contextWindow: number;
  overridden?: boolean;
}

export interface CheckpointFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface Checkpoint {
  id: string;
  ref: string;
  commit: string;
  tree: string;
  parent?: string;
  label: string;
  agent: string;
  createdAt: number;
  head?: string;
  branch?: string;
  files: CheckpointFile[];
  additions: number;
  deletions: number;
  safety?: boolean;
}

export interface McpServer {
  name: string;
  client: string;
  path: string;
  transport: "stdio" | "http" | "sse" | "unknown";
  command?: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  headers: Record<string, string>;
  timeout?: number;
  autoApprove: string[];
  disabled?: boolean;
  estimatedTokens: number;
  raw: unknown;
}

export interface McpFinding {
  id: string;
  rule: string;
  title: string;
  severity: Severity;
  server?: string;
  client?: string;
  path?: string;
  evidence: string;
  fix: string;
  snippet?: string;
}

export interface McpAuditReport {
  scannedAt: number;
  sources: { client: string; path: string; servers: number; error?: string }[];
  servers: McpServer[];
  findings: McpFinding[];
  score: number;
  grade: string;
  counts: Record<Severity, number>;
  contextTax: { server: string; client: string; tokens: number }[];
  totalContextTokens: number;
  remediation: Record<string, unknown>;
  rulesChecked: number;
}

export interface SpendBucket { label: string; ts: number; usd: number; tokens: number }

export interface Overview {
  mode: "live" | "demo";
  version: string;
  generatedAt: number;
  repo: { path: string; isGit: boolean; branch?: string; name: string };
  sessions: Session[];
  alerts: Alert[];
  spend: {
    todayUsd: number;
    todayTokens: number;
    byAgent: { agent: AgentKind; usd: number; tokens: number }[];
    byModel: { model: string; usd: number; tokens: number }[];
    timeline: SpendBucket[];
  };
  checkpoints: Checkpoint[];
  mcp: McpAuditReport;
  pricing: PriceRow[];
  budget: BudgetConfig;
  /** Models seen in sessions that match no price row, so their cost shows as $0. */
  unpricedModels?: { model: string; tokens: number; sessions: number }[];
  ollama: { up: boolean; models: { name: string; sizeVram: number; expiresAt?: string }[] };
}

export const emptyUsage = (): TokenUsage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
export const totalTokens = (u: TokenUsage) => u.input + u.output + u.cacheRead + u.cacheWrite;
export const addUsage = (a: TokenUsage, b: Partial<TokenUsage>): TokenUsage => ({
  input: a.input + (b.input || 0),
  output: a.output + (b.output || 0),
  cacheRead: a.cacheRead + (b.cacheRead || 0),
  cacheWrite: a.cacheWrite + (b.cacheWrite || 0),
});
export const DEFAULT_BUDGET: BudgetConfig = {
  dailyUsd: 25,
  sessionUsd: 8,
  burnRateUsdPerHour: 15,
  contextWarnRatio: 0.8,
  loopThreshold: 3,
};
export const AGENT_LABEL: Record<AgentKind, string> = {
  "claude-code": "Claude Code",
  codex: "Codex CLI",
  cursor: "Cursor",
  aider: "Aider",
  ollama: "Ollama",
  generic: "Agent",
};
