import { buildSpend, slimSession } from "@core/aggregate";
import { detectAnomalies } from "@core/anomalies";
import { auditSources } from "@core/mcp-audit";
import { Pricing } from "@core/pricing";
import { DEFAULT_BUDGET, addUsage, emptyUsage, type AgentKind, type BudgetConfig, type Checkpoint, type CheckpointFile, type McpAuditReport, type Overview, type PriceRow, type Session, type TokenUsage, type Turn } from "@core/types";
import { DEMO_MCP_FILES } from "./mcp-fixtures";

/**
 * Deterministic-ish, live-ticking multi-agent simulation used on GitHub Pages and with --demo.
 * Every number on screen is produced by the SAME core engines the daemon uses (pricing, anomaly
 * detector, MCP auditor, spend aggregation) — only the raw agent events are synthetic.
 */
type Script = { tool: string; input: string; ok?: boolean; file?: string; text?: string }[];

interface Actor {
  session: Session;
  script: Script;
  step: number;
  every: number; // ticks between events
  promptBase: number;
  promptGrowth: number;
  out: [number, number];
  cacheRatio: number;
}

let seed = 1337;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const between = (a: number, b: number) => Math.round(a + rnd() * (b - a));

const CLAUDE: Script = [
  { tool: "Read", input: "src/auth/oauth2.ts" },
  { tool: "Grep", input: "refreshToken|rotateRefresh" },
  { tool: "Read", input: "src/middleware/session.ts" },
  { tool: "Edit", input: "src/auth/oauth2.ts", file: "src/auth/oauth2.ts", text: "Extracting PKCE verifier handling into its own module." },
  { tool: "Write", input: "src/auth/pkce.ts", file: "src/auth/pkce.ts" },
  { tool: "Edit", input: "src/middleware/session.ts", file: "src/middleware/session.ts", text: "Middleware now validates rotated refresh tokens." },
  { tool: "Bash", input: "npm run typecheck" },
  { tool: "Edit", input: "src/auth/tokens.ts", file: "src/auth/tokens.ts" },
  { tool: "Bash", input: "npx vitest run src/auth" },
  { tool: "TodoWrite", input: "update OAuth2 docs + changelog" },
  { tool: "Edit", input: "docs/auth.md", file: "docs/auth.md" },
];
const CODEX: Script = [
  { tool: "shell", input: "pytest tests/test_billing.py -x -q", ok: false },
  { tool: "apply_patch", input: "billing/proration.py", file: "billing/proration.py", text: "Adjusting proration rounding to banker's rounding." },
  { tool: "shell", input: "pytest tests/test_billing.py -x -q", ok: false },
  { tool: "apply_patch", input: "billing/proration.py", file: "billing/proration.py" },
  { tool: "shell", input: "pytest tests/test_billing.py -x -q", ok: false },
  { tool: "shell", input: "pytest tests/test_billing.py -x -q", ok: false },
];
const CURSOR: Script = [
  { tool: "read_file", input: "app/checkout/page.tsx" },
  { tool: "edit_file", input: "app/checkout/page.tsx", file: "app/checkout/page.tsx", text: "Polishing the order summary and sticky CTA." },
  { tool: "edit_file", input: "components/PriceBreakdown.tsx", file: "components/PriceBreakdown.tsx" },
  { tool: "run_terminal_cmd", input: "pnpm lint --fix" },
  { tool: "edit_file", input: "components/ui/Button.tsx", file: "components/ui/Button.tsx" },
  { tool: "codebase_search", input: "useCart hook usages" },
];
const AIDER: Script = [
  { tool: "edit", input: "migrations/20261213_add_invoices.sql", file: "migrations/20261213_add_invoices.sql", text: "Created invoices table with FK to customers + partial index." },
  { tool: "shell", input: "psql -f migrations/20261213_add_invoices.sql" },
  { tool: "edit", input: "db/schema.sql", file: "db/schema.sql" },
  { tool: "edit", input: "migrations/20261213_backfill_invoices.sql", file: "migrations/20261213_backfill_invoices.sql" },
];
const OLLAMA: Script = [
  { tool: "embed", input: "nomic-embed-text · docs/ chunk batch" },
  { tool: "embed", input: "nomic-embed-text · src/ chunk batch" },
];

function mkSession(id: string, agent: AgentKind, title: string, project: string, model: string, ctx: number, startedAgoMin: number, now: number): Session {
  return {
    id, agent, title, project, model, models: [model], startedAt: now - startedAgoMin * 60_000, updatedAt: now, status: "active", turns: [],
    tokens: emptyUsage(), costUsd: 0, toolCalls: 0, failedToolCalls: 0, fileEdits: [], errors: 0, contextWindow: ctx, contextUsed: 0, source: "demo",
  };
}

const DIFF_SNIPPETS: Record<string, string> = {
  "src/auth/oauth2.ts": "@@ -41,14 +41,11 @@ export async function exchangeCode(req: Request) {\n-  const verifier = req.session.pkceVerifier;\n-  if (!verifier) throw new AuthError(\"missing verifier\");\n-  const challenge = base64url(sha256(verifier));\n+  const verifier = await pkce.consume(req.session);\n   const res = await fetch(TOKEN_URL, {\n     method: \"POST\",\n-    body: form({ code, verifier, challenge }),\n+    body: form({ code, code_verifier: verifier }),\n   });\n-  return res.json();\n+  return tokens.persist(await res.json(), { rotate: true });\n }",
  "src/auth/pkce.ts": "@@ -0,0 +1,18 @@\n+import { randomBytes, createHash } from \"node:crypto\";\n+\n+export const pkce = {\n+  create(session: Session) {\n+    const verifier = randomBytes(32).toString(\"base64url\");\n+    session.pkceVerifier = verifier;\n+    return createHash(\"sha256\").update(verifier).digest(\"base64url\");\n+  },\n+  async consume(session: Session) {\n+    const v = session.pkceVerifier;\n+    delete session.pkceVerifier;\n+    if (!v) throw new AuthError(\"missing PKCE verifier\");\n+    return v;\n+  },\n+};",
  "src/middleware/session.ts": "@@ -12,7 +12,12 @@ export function requireSession() {\n   return async (req, res, next) => {\n-    if (!req.session?.user) return res.status(401).end();\n+    const s = req.session;\n+    if (!s?.user) return res.status(401).json({ error: \"unauthenticated\" });\n+    if (tokens.isExpired(s.access)) {\n+      s.access = await tokens.refresh(s.refresh); // rotates refresh token\n+    }\n     next();\n   };\n }",
  "billing/proration.py": "@@ -18,9 +18,9 @@ def prorate(amount_cents: int, days_used: int, days_in_period: int) -> int:\n-    ratio = days_used / days_in_period\n-    return round(amount_cents * ratio)\n+    ratio = Decimal(days_used) / Decimal(days_in_period)\n+    return int((Decimal(amount_cents) * ratio).quantize(Decimal(\"1\"), ROUND_HALF_EVEN))\n \n def credit_for_downgrade(old, new, days_left):\n-    return prorate(old - new, days_left, 30)\n+    return prorate(old - new, days_left, period_days(old))",
  "app/checkout/page.tsx": "@@ -64,12 +64,16 @@ export default function Checkout() {\n-      <div className=\"mt-4 space-y-2\">\n-        <OrderLines items={cart.items} />\n-        <button className=\"btn\">Pay {total}</button>\n-      </div>\n+      <section className=\"mt-6 grid gap-6 lg:grid-cols-[1fr_380px]\">\n+        <OrderLines items={cart.items} />\n+        <aside className=\"sticky top-6 rounded-2xl border p-5\">\n+          <PriceBreakdown cart={cart} />\n+          <Button size=\"lg\" className=\"w-full\">Pay {formatMoney(total)}</Button>\n+        </aside>\n+      </section>",
  "migrations/20261213_add_invoices.sql": "@@ -0,0 +1,14 @@\n+CREATE TABLE invoices (\n+  id           BIGSERIAL PRIMARY KEY,\n+  customer_id  BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,\n+  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),\n+  status       TEXT NOT NULL DEFAULT 'open',\n+  issued_at    TIMESTAMPTZ NOT NULL DEFAULT now()\n+);\n+\n+CREATE INDEX invoices_open_idx ON invoices (customer_id) WHERE status = 'open';",
};

function diffFor(path: string): string {
  const body = DIFF_SNIPPETS[path] ?? "@@ -1,4 +1,6 @@\n // " + path + "\n-export const version = 1;\n+export const version = 2;\n+// updated by agent\n export default {};";
  return "diff --git a/" + path + " b/" + path + "\n--- a/" + path + "\n+++ b/" + path + "\n" + body + "\n";
}
function statFor(path: string): CheckpointFile {
  const d = diffFor(path).split("\n");
  const add = d.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
  const del = d.filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
  return { path, status: /pkce|migrations\//.test(path) ? "A" : "M", additions: add, deletions: del };
}

export class DemoSim {
  pricing = new Pricing();
  budget: BudgetConfig = { ...DEFAULT_BUDGET, dailyUsd: 40, sessionUsd: 12 };
  actors: Actor[] = [];
  extra: Session[] = [];
  checkpoints: Checkpoint[] = [];
  diffs = new Map<string, string>();
  mcp: McpAuditReport;
  tickN = 0;
  private overrides: Partial<PriceRow>[] = [];
  private pendingFiles = new Set<string>();

  constructor(now = Date.now()) {
    seed = 1337;
    const mk = (s: Session, script: Script, every: number, promptBase: number, promptGrowth: number, out: [number, number], cacheRatio: number): Actor => ({ session: s, script, step: 0, every, promptBase, promptGrowth, out, cacheRatio });
    this.actors = [
      mk(mkSession("demo-claude-oauth", "claude-code", "Refactor OAuth2 middleware to PKCE + refresh rotation", "~/code/api-gateway", "claude-sonnet-4-5-20250929", 200_000, 96, now), CLAUDE, 2, 61_000, 2_100, [350, 2_400], 0.86),
      mk(mkSession("demo-codex-billing", "codex", "Fix failing proration tests in billing", "~/code/billing-service", "gpt-5-codex", 400_000, 41, now), CODEX, 3, 38_000, 900, [180, 1_600], 0.7),
      mk(mkSession("demo-cursor-checkout", "cursor", "Polish checkout UI + sticky order summary", "~/code/storefront", "gpt-5", 400_000, 63, now), CURSOR, 4, 22_000, 380, [250, 1_900], 0.6),
      mk(mkSession("demo-aider-sql", "aider", "Write invoice SQL migrations + backfill", "~/code/billing-service", "deepseek-chat", 128_000, 27, now), AIDER, 5, 14_000, 520, [300, 1_400], 0.4),
      mk(mkSession("demo-ollama-embed", "ollama", "Local embeddings for docs search (nomic-embed-text)", "localhost:11434", "nomic-embed-text", 8_192, 180, now), OLLAMA, 3, 2_048, 0, [0, 0], 0),
    ];
    // backfill ~6h of history so charts have shape
    for (const a of this.actors) {
      const span = now - a.session.startedAt;
      const n = Math.max(6, Math.round(span / 60_000 / (a.every * 0.9)));
      for (let i = 0; i < n; i++) this.emit(a, a.session.startedAt + (span * i) / n, true);
    }
    // older idle sessions from earlier today
    const older = mkSession("demo-claude-docs", "claude-code", "Generate API reference docs from OpenAPI spec", "~/code/api-gateway", "claude-opus-4-5", 200_000, 330, now);
    for (let i = 0; i < 26; i++) this.addTurn(older, now - 330 * 60_000 + i * 6 * 60_000, { input: 900, output: between(800, 3000), cacheRead: 40_000 + i * 1800, cacheWrite: 1200 }, { name: i % 3 ? "Read" : "Write", input: "docs/reference/" + ["auth", "billing", "orders", "webhooks"][i % 4] + ".md", ok: true });
    older.status = "idle"; older.updatedAt = now - 174 * 60_000;
    const codexOld = mkSession("demo-codex-ci", "codex", "Speed up CI: cache pnpm store + shard tests", "~/code/storefront", "gpt-5-codex", 400_000, 260, now);
    for (let i = 0; i < 18; i++) this.addTurn(codexOld, now - 260 * 60_000 + i * 5 * 60_000, { input: 3000, output: between(400, 1600), cacheRead: 30_000 + i * 1200, cacheWrite: 0 }, { name: "shell", input: i % 2 ? "pnpm test --shard=" + (i % 4 + 1) + "/4" : "apply_patch .github/workflows/ci.yml", ok: true });
    codexOld.status = "idle"; codexOld.updatedAt = now - 170 * 60_000;
    this.extra.push(older, codexOld);
    // seed checkpoints
    const seedCps: [number, string, string, string[]][] = [
      [300, "Baseline before agent session", "manual", ["README.md"]],
      [190, "OAuth2: extract token store", "claude-code", ["src/auth/tokens.ts", "src/auth/oauth2.ts"]],
      [120, "Checkout: new layout grid", "cursor", ["app/checkout/page.tsx", "components/PriceBreakdown.tsx"]],
      [62, "Invoices table migration", "aider", ["migrations/20261213_add_invoices.sql", "db/schema.sql"]],
      [24, "PKCE module + middleware rotation", "claude-code", ["src/auth/pkce.ts", "src/middleware/session.ts", "src/auth/oauth2.ts"]],
      [9, "Billing proration attempt #2 (tests still red)", "codex", ["billing/proration.py"]],
    ];
    for (const [minAgo, label, agent, filesList] of seedCps) this.addCheckpoint(label, agent, filesList, now - minAgo * 60_000);
    this.mcp = auditSources(DEMO_MCP_FILES, now);
  }

  private addTurn(s: Session, ts: number, u: TokenUsage, tool?: { name: string; input: string; ok: boolean }, text?: string) {
    const cost = s.agent === "ollama" ? 0 : this.pricing.cost(s.model, u);
    const t: Turn = { ts, role: "assistant", model: s.model, tokens: u, costUsd: cost, contextTokens: u.input + u.cacheRead + u.cacheWrite, text };
    s.turns.push(t);
    s.tokens = addUsage(s.tokens, u);
    s.costUsd += cost;
    s.contextUsed = t.contextTokens ?? 0;
    if (tool) {
      s.turns.push({ ts: ts + 400, role: "tool", model: s.model, tool: { ...tool, error: tool.ok ? undefined : "FAILED tests/test_billing.py::test_prorate_mid_cycle - AssertionError: 1667 != 1666" } });
      s.toolCalls++;
      if (!tool.ok) { s.failedToolCalls++; s.errors++; }
    }
    if (s.turns.length > 400) s.turns.splice(0, s.turns.length - 400);
    s.updatedAt = ts + 400;
  }

  private emit(a: Actor, ts: number, backfill = false) {
    const st = a.script[a.step % a.script.length];
    a.step++;
    const s = a.session;
    const loopPhase = s.agent === "codex" && !backfill;
    const prompt = Math.min(a.promptBase + a.step * a.promptGrowth, s.contextWindow * (s.agent === "claude-code" ? 0.88 : 0.7));
    const cacheRead = Math.round(prompt * a.cacheRatio);
    const cacheWrite = s.agent === "claude-code" ? between(400, 2600) : 0;
    const input = Math.max(0, Math.round(prompt - cacheRead - cacheWrite));
    const u: TokenUsage = s.agent === "ollama" ? { input: between(6_000, 24_000), output: 0, cacheRead: 0, cacheWrite: 0 } : { input, output: between(a.out[0], a.out[1]), cacheRead, cacheWrite };
    const ok = loopPhase || s.agent === "codex" ? (st.ok ?? true) : st.ok === false ? rnd() > 0.5 : true;
    this.addTurn(s, ts, u, { name: st.tool, input: st.input, ok }, st.text);
    if (st.file) { s.fileEdits = [...new Set([...s.fileEdits, st.file])]; if (!backfill) this.pendingFiles.add(st.file); }
    if (s.agent === "ollama") s.contextUsed = 2048;
  }

  setPricingOverrides(rows: Partial<PriceRow>[]) { this.overrides = rows; this.pricing = new Pricing(rows); }

  tick(now = Date.now()) {
    this.tickN++;
    for (const a of this.actors) if (this.tickN % a.every === 0) this.emit(a, now);
  }

  addCheckpoint(label: string, agent: string, filesList: string[], ts = Date.now(), safety = false): Checkpoint {
    const id = "cp-" + ts.toString(36) + "-" + Math.floor(rnd() * 1e4).toString(36);
    const files = filesList.map(statFor);
    const parent = this.checkpoints[0];
    const cp: Checkpoint = {
      id, ref: "refs/agentcockpit/checkpoints/" + id, commit: hex(40), tree: hex(40), parent: parent?.commit, label, agent, createdAt: ts, branch: "main",
      files, additions: files.reduce((x, f) => x + f.additions, 0), deletions: files.reduce((x, f) => x + f.deletions, 0), safety,
    };
    this.checkpoints.unshift(cp);
    this.checkpoints.sort((x, y) => y.createdAt - x.createdAt);
    this.diffs.set(id, filesList.map(diffFor).join(""));
    return cp;
  }

  snapshot(label: string): Checkpoint {
    const files = this.pendingFiles.size ? [...this.pendingFiles] : ["src/auth/oauth2.ts"];
    this.pendingFiles.clear();
    return this.addCheckpoint(label || "Snapshot", "cockpit-ui", files.slice(0, 8));
  }

  rollback(id: string): { safety: Checkpoint; restored: Checkpoint } {
    const target = this.checkpoints.find((c) => c.id === id);
    if (!target) throw new Error("Unknown checkpoint");
    const touched = new Set<string>();
    for (const c of this.checkpoints) { if (c.createdAt > target.createdAt) c.files.forEach((f) => touched.add(f.path)); }
    const safety = this.addCheckpoint("pre-rollback-safety (before restoring " + id + ")", "agentcockpit", touched.size ? [...touched] : target.files.map((f) => f.path), Date.now(), true);
    // the looping agent gets interrupted by the rollback
    const codex = this.actors.find((a) => a.session.agent === "codex");
    if (codex && target.createdAt < Date.now() - 60_000) { codex.session.turns = codex.session.turns.filter((t) => t.ts < target.createdAt || !t.tool || t.tool.ok); codex.step = 1; }
    return { safety, restored: target };
  }

  diff(id: string, against: "parent" | "working") {
    const cp = this.checkpoints.find((c) => c.id === id);
    if (!cp) return { diff: "", files: [], truncated: false };
    if (against === "working") {
      const newer = this.checkpoints.filter((c) => c.createdAt > cp.createdAt);
      const paths = [...new Set(newer.flatMap((c) => c.files.map((f) => f.path)))];
      return { diff: paths.map(diffFor).join("") || "", files: paths.map(statFor), truncated: false };
    }
    return { diff: this.diffs.get(id) ?? "", files: cp.files, truncated: false };
  }

  sessions(): Session[] {
    const all = [...this.actors.map((a) => a.session), ...this.extra];
    const now = Date.now();
    for (const s of all) {
      if (s.agent === "ollama") { s.status = "active"; continue; }
      const recent = now - s.updatedAt < 5 * 60_000;
      const last = s.turns.filter((t) => t.tool).slice(-3);
      s.status = !recent ? "idle" : last.length === 3 && last.every((t) => !t.tool!.ok) ? "error" : "active";
    }
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  overview(now = Date.now()): Overview {
    const sessions = this.sessions();
    return {
      mode: "demo", version: "1.0.0", generatedAt: now,
      repo: { path: "~/code/api-gateway", isGit: true, branch: "feat/oauth-pkce", name: "api-gateway" },
      sessions: sessions.map((s) => slimSession(s, 120)),
      alerts: detectAnomalies(sessions, this.budget, now),
      spend: buildSpend(sessions, now),
      checkpoints: this.checkpoints,
      mcp: this.mcp,
      pricing: this.pricing.list(),
      budget: this.budget,
      ollama: { up: true, models: [{ name: "nomic-embed-text:latest", sizeVram: 580_000_000 }, { name: "qwen2.5-coder:7b", sizeVram: 5_400_000_000 }] },
    };
  }
  get overridesList() { return this.overrides; }
}

function hex(n: number) { let s = ""; for (let i = 0; i < n; i++) s += Math.floor(rnd() * 16).toString(16); return s; }
