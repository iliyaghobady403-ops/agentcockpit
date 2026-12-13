import { AGENT_LABEL, type Alert, type BudgetConfig, type Session } from "./types.js";

/**
 * Runaway Loop & Burn-Rate Detector.
 *  - loop: the same tool call (name + normalized args) repeated >= threshold times in a row or within the
 *    last 8 calls; escalates to critical when the repeats are failing (classic "fix test → fail → retry" spiral).
 *  - context: prompt size >= contextWarnRatio of the model's window (critical at 95%).
 *  - burn-rate: USD/hour velocity over the trailing 10 minutes above the configured threshold.
 *  - budget-daily / budget-session: spend caps reached (warning at 80%).
 */
export function normalizeSignature(name: string, input: string): string {
  return (name + "|" + input)
    .toLowerCase()
    .replace(/0x[0-9a-f]+/g, "#")
    .replace(/\b\d{2,}\b/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

export interface LoopHit { signature: string; tool: string; input: string; count: number; failing: number; lastTs: number }

export function detectLoop(session: Session, threshold = 3, window = 8): LoopHit | null {
  const tools = session.turns.filter((t) => t.tool).slice(-window);
  if (tools.length < threshold) return null;
  const groups = new Map<string, LoopHit>();
  for (const t of tools) {
    const sig = normalizeSignature(t.tool!.name, t.tool!.input);
    const g = groups.get(sig) ?? { signature: sig, tool: t.tool!.name, input: t.tool!.input, count: 0, failing: 0, lastTs: 0 };
    g.count++;
    if (!t.tool!.ok) g.failing++;
    g.lastTs = t.ts;
    groups.set(sig, g);
  }
  // consecutive run at the tail
  let tail = 1;
  const last = tools[tools.length - 1];
  const lastSig = normalizeSignature(last.tool!.name, last.tool!.input);
  for (let i = tools.length - 2; i >= 0; i--) {
    if (normalizeSignature(tools[i].tool!.name, tools[i].tool!.input) === lastSig) tail++; else break;
  }
  const best = [...groups.values()].sort((a, b) => b.failing - a.failing || b.count - a.count)[0];
  if (tail >= threshold) return groups.get(lastSig)!;
  if (best && best.count >= threshold && best.failing >= Math.min(2, threshold)) return best;
  if (best && best.count >= threshold + 2) return best;
  return null;
}

export function burnRatePerHour(session: Session, now: number, windowMs = 10 * 60_000): number {
  const from = now - windowMs;
  let usd = 0;
  let first = Infinity;
  for (const t of session.turns) {
    if (t.ts >= from && t.costUsd) { usd += t.costUsd; first = Math.min(first, t.ts); }
  }
  if (usd === 0) return 0;
  const span = Math.max(now - first, 60_000);
  return (usd / span) * 3_600_000;
}

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function spendSince(sessions: Session[], since: number): { usd: number; tokens: number } {
  let usd = 0, tokens = 0;
  for (const s of sessions) for (const t of s.turns) {
    if (t.ts >= since && t.costUsd !== undefined) {
      usd += t.costUsd;
      if (t.tokens) tokens += t.tokens.input + t.tokens.output + t.tokens.cacheRead + t.tokens.cacheWrite;
    }
  }
  return { usd, tokens };
}

const usd = (n: number) => "$" + n.toFixed(n < 10 ? 2 : 0);

export function detectAnomalies(sessions: Session[], budget: BudgetConfig, now = Date.now()): Alert[] {
  const alerts: Alert[] = [];
  for (const s of sessions) {
    const label = AGENT_LABEL[s.agent] + " · " + s.title;
    const recent = now - s.updatedAt < 30 * 60_000;
    const loop = detectLoop(s, budget.loopThreshold);
    if (loop && recent) {
      alerts.push({
        id: "loop:" + s.id, kind: "loop", severity: loop.failing >= budget.loopThreshold ? "critical" : "high",
        sessionId: s.id, agent: s.agent,
        title: "Runaway loop: " + loop.tool + " repeated " + loop.count + "×" + (loop.failing ? " (" + loop.failing + " failing)" : ""),
        detail: label + " keeps running `" + loop.input.slice(0, 120) + "`",
        suggestion: "Interrupt the agent, roll back to the last good checkpoint, and give it the failing output plus a narrower instruction.",
        ts: loop.lastTs,
      });
    }
    if (s.contextWindow > 0 && s.contextUsed > 0 && recent) {
      const ratio = s.contextUsed / s.contextWindow;
      if (ratio >= budget.contextWarnRatio) {
        alerts.push({
          id: "ctx:" + s.id, kind: "context", severity: ratio >= 0.95 ? "critical" : "medium", sessionId: s.id, agent: s.agent,
          title: "Context saturation " + Math.round(ratio * 100) + "%",
          detail: label + " is using " + s.contextUsed.toLocaleString("en-US") + " of " + s.contextWindow.toLocaleString("en-US") + " tokens.",
          suggestion: "Compact or start a fresh session; drop large tool outputs and lockfiles from context.",
          ts: s.updatedAt,
        });
      }
    }
    const rate = burnRatePerHour(s, now);
    if (rate > budget.burnRateUsdPerHour && recent) {
      alerts.push({
        id: "burn:" + s.id, kind: "burn-rate", severity: rate > budget.burnRateUsdPerHour * 2 ? "high" : "medium", sessionId: s.id, agent: s.agent,
        title: "Burn rate " + usd(rate) + "/h",
        detail: label + " is spending faster than your " + usd(budget.burnRateUsdPerHour) + "/h threshold.",
        suggestion: "Switch to a cheaper model for mechanical steps or check for a retry loop.",
        ts: now,
      });
    }
    if (budget.sessionUsd > 0 && s.costUsd >= budget.sessionUsd * 0.8 && recent) {
      const over = s.costUsd >= budget.sessionUsd;
      alerts.push({
        id: "bsess:" + s.id, kind: "budget-session", severity: over ? "high" : "low", sessionId: s.id, agent: s.agent,
        title: (over ? "Session cap exceeded: " : "Session at " + Math.round((s.costUsd / budget.sessionUsd) * 100) + "% of cap: ") + usd(s.costUsd) + " / " + usd(budget.sessionUsd),
        detail: label,
        suggestion: "Raise the per-session cap in Budget or wrap up this session.",
        ts: s.updatedAt,
      });
    }
  }
  const today = spendSince(sessions, startOfDay(now)).usd;
  if (budget.dailyUsd > 0 && today >= budget.dailyUsd * 0.8) {
    const over = today >= budget.dailyUsd;
    alerts.push({
      id: "bday", kind: "budget-daily", severity: over ? "critical" : "medium",
      title: (over ? "Daily budget exceeded: " : "Daily budget at " + Math.round((today / budget.dailyUsd) * 100) + "%: ") + usd(today) + " / " + usd(budget.dailyUsd),
      detail: "Combined spend across all agents today.",
      suggestion: "Pause non-critical agents or raise the daily cap.",
      ts: now,
    });
  }
  const rank = { critical: 0, high: 1, medium: 2, low: 3, info: 4 } as const;
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || b.ts - a.ts);
}
