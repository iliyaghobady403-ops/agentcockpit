import { useState } from "react";
import { AGENT_LABEL, totalTokens, type Session, type Turn } from "@core/types";
import { BurnChart } from "../components/BurnChart";
import { Icon } from "../components/icons";
import { AgentBadge, Bar, Card, Segmented, SevBadge, StatusDot } from "../components/ui";
import { useStore } from "../lib/store";
import { AGENT_COLOR, SEV, ago, clock, pct, tok, usd } from "../lib/format";
import type { View } from "../App";

export function MissionControl({ go }: { go: (v: View) => void }) {
  const { overview: o, setFocus, snapshot } = useStore();
  const [metric, setMetric] = useState<"usd" | "tokens">("usd");
  if (!o) return null;
  const active = o.sessions.filter((s) => s.status !== "idle");
  const ctxTop = [...active].filter((s) => s.contextWindow > 0).sort((a, b) => b.contextUsed / b.contextWindow - a.contextUsed / a.contextWindow)[0];
  const ctxRatio = ctxTop ? ctxTop.contextUsed / ctxTop.contextWindow : 0;
  const budgetRatio = o.spend.todayUsd / Math.max(0.01, o.budget.dailyUsd);
  const latestCp = o.checkpoints.find((c) => !c.safety) ?? o.checkpoints[0];
  const alerts = o.alerts.slice(0, 3);
  const gradeColor = o.mcp.score >= 90 ? "text-emerald-300" : o.mcp.score >= 70 ? "text-amber-300" : "text-rose-300";

  const jumpRollback = (ts: number) => {
    const before = o.checkpoints.find((c) => c.createdAt < ts - 1000 && !c.safety) ?? latestCp;
    setFocus({ checkpointId: before?.id });
    go("timetravel");
  };

  return (
    <div className="space-y-4">
      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((a) => (
            <div key={a.id} className={"flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 " + SEV[a.severity].ring + " " + SEV[a.severity].bg}>
              <span className={"rounded-lg border p-1.5 " + SEV[a.severity].ring + " " + SEV[a.severity].text}><Icon name={a.kind === "loop" ? "refresh" : a.kind === "context" ? "gauge" : a.kind === "burn-rate" ? "flame" : "wallet"} className="h-4 w-4" /></span>
              <div className="min-w-[13rem] flex-1">
                <div className="flex flex-wrap items-center gap-2"><SevBadge sev={a.severity} /><span className="text-[13px] font-semibold text-zinc-100">{a.title}</span>{a.agent && <AgentBadge agent={a.agent} compact />}</div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-400">{a.detail}</div>
                <div className="mt-0.5 text-[11px] text-zinc-500">↳ {a.suggestion}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {a.sessionId && <button className="btn" onClick={() => { setFocus({ sessionId: a.sessionId }); go("sessions"); }}>Inspect</button>}
                {(a.kind === "loop" || a.kind === "context") && latestCp && <button className="btn-danger" onClick={() => jumpRollback(a.ts)}><Icon name="undo" className="h-3.5 w-3.5" />Jump to rollback</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {!!o.unpricedModels?.length && (
        <div role="status" className="mb-3 border-l-2 border-amber-400/70 bg-ink-900/60 px-3 py-2 text-xs text-zinc-300">
          <span className="font-medium text-amber-300">Unpriced models:</span>{" "}
          {o.unpricedModels.map((u) => u.model + " (" + tok(u.tokens) + " tok)").join(", ")}
          <span className="text-zinc-500">. No price row matches, so their cost is counted as $0. Add prices in Budget &amp; Reports.</span>
        </div>
      )}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Active agents" icon="cpu" value={String(active.length)} sub={o.sessions.length + " sessions today"}>
          <div className="mt-2 flex -space-x-1">{active.slice(0, 6).map((s) => <span key={s.id} title={AGENT_LABEL[s.agent]} className="h-2.5 w-2.5 rounded-full ring-2 ring-ink-900" style={{ background: AGENT_COLOR[s.agent].hex }} />)}</div>
        </Kpi>
        <Kpi label="Today's spend" icon="wallet" value={usd(o.spend.todayUsd, 2)} sub={pct(budgetRatio) + " of " + usd(o.budget.dailyUsd, 0) + " · " + tok(o.spend.todayTokens) + " tok"} tone={budgetRatio >= 1 ? "rose" : budgetRatio >= 0.8 ? "amber" : "emerald"}>
          <Bar className="mt-2 h-1" value={o.spend.todayUsd} max={o.budget.dailyUsd} color={budgetRatio >= 1 ? "#fb7185" : budgetRatio >= 0.8 ? "#fbbf24" : "linear-gradient(90deg,#34d399,#22d3ee)"} />
        </Kpi>
        <Kpi label="Context pressure" icon="gauge" value={pct(ctxRatio)} sub={ctxTop ? AGENT_LABEL[ctxTop.agent] + " · " + tok(ctxTop.contextUsed) + " / " + tok(ctxTop.contextWindow) : "no active sessions"} tone={ctxRatio >= 0.95 ? "rose" : ctxRatio >= 0.8 ? "amber" : "emerald"}>
          <Bar className="mt-2 h-1" value={ctxRatio} max={1} color={ctxRatio >= 0.95 ? "#fb7185" : ctxRatio >= 0.8 ? "#fbbf24" : "#34d399"} />
        </Kpi>
        <Kpi label="Git checkpoints" icon="history" value={String(o.checkpoints.length)} sub={latestCp ? "latest " + ago(latestCp.createdAt) : o.repo.isGit ? "none yet" : "not a git repo"}>
          <button className="mt-1.5 text-[11px] font-medium text-emerald-300 hover:underline" onClick={() => void snapshot("Snapshot from Mission Control")}>+ Snapshot now</button>
        </Kpi>
        <Kpi label="MCP health" icon="shield" value={o.mcp.grade} valueClass={gradeColor} sub={o.mcp.score + "/100 · " + o.mcp.servers.length + " servers · " + tok(o.mcp.totalContextTokens) + " tok tax"}>
          <div className="mt-2 flex gap-1">{(["critical", "high", "medium", "low"] as const).map((s) => o.mcp.counts[s] > 0 && <span key={s} className={"chip " + SEV[s].text + " " + SEV[s].bg + " " + SEV[s].ring}>{o.mcp.counts[s]} {s}</span>)}</div>
        </Kpi>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card title="Cost & token burn · last 6h" icon="flame" right={<Segmented value={metric} onChange={setMetric} options={[{ value: "usd", label: "USD" }, { value: "tokens", label: "Tokens" }]} />}>
          <BurnChart o={o} metric={metric} />
        </Card>
        <Card title="Live multi-agent feed" icon="zap" right={<span className="flex items-center gap-1.5 text-[10.5px] text-zinc-500"><span className="h-1.5 w-1.5 animate-pulseDot rounded-full bg-emerald-400" />streaming</span>} bodyClass="p-0">
          <Feed sessions={o.sessions} />
        </Card>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Card title="Agent roster" icon="cpu" right={<button className="text-[11px] text-zinc-500 hover:text-zinc-200" onClick={() => go("sessions")}>All sessions →</button>} bodyClass="grid gap-3 p-3 sm:grid-cols-2 2xl:grid-cols-3">
          {o.sessions.slice(0, 6).map((s) => <AgentCard key={s.id} s={s} onClick={() => { setFocus({ sessionId: s.id }); go("sessions"); }} />)}
        </Card>
        <Card title="Spend by model · today" icon="wallet">
          <div className="space-y-3">
            {o.spend.byModel.slice(0, 7).map((m) => (
              <div key={m.model}>
                <div className="mb-1 flex items-center justify-between text-[11.5px]"><span className="truncate font-mono text-zinc-300">{m.model}</span><span className="font-mono tabular text-zinc-400">{usd(m.usd, 2)} <span className="text-zinc-600">· {tok(m.tokens)}</span></span></div>
                <Bar value={m.usd} max={o.spend.byModel[0]?.usd || 1} color="linear-gradient(90deg,#22d3ee,#34d399)" />
              </div>
            ))}
            {!o.spend.byModel.length && <div className="text-xs text-zinc-500">No spend recorded today.</div>}
          </div>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ label, icon, value, sub, children, tone, valueClass }: { label: string; icon: Parameters<typeof Icon>[0]["name"]; value: string; sub: string; children?: React.ReactNode; tone?: "emerald" | "amber" | "rose"; valueClass?: string }) {
  const toneCls = tone === "rose" ? "text-rose-300" : tone === "amber" ? "text-amber-300" : "text-zinc-50";
  return (
    <div className="card relative overflow-hidden p-4">
      <div className="flex items-center justify-between"><span className="label">{label}</span><Icon name={icon} className="h-3.5 w-3.5 text-zinc-600" /></div>
      <div className={"mt-2 font-mono text-[26px] font-semibold leading-none tabular tracking-tight " + (valueClass ?? toneCls)}>{value}</div>
      <div className="mt-1.5 truncate text-[11px] text-zinc-500">{sub}</div>
      {children}
    </div>
  );
}

function Feed({ sessions }: { sessions: Session[] }) {
  const events: { s: Session; t: Turn }[] = [];
  for (const s of sessions) for (const t of s.turns.slice(-30)) if (t.tool || (t.role === "assistant" && t.costUsd)) events.push({ s, t });
  events.sort((a, b) => b.t.ts - a.t.ts);
  return (
    <ul className="max-h-[262px] divide-y divide-white/[0.04] overflow-y-auto">
      {events.slice(0, 40).map(({ s, t }, i) => (
        <li key={s.id + t.ts + i} className={"flex items-start gap-2.5 px-4 py-2 " + (i < 2 ? "animate-slideIn" : "")}>
          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: AGENT_COLOR[s.agent].hex }} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[11px]">
              <span className={AGENT_COLOR[s.agent].text}>{AGENT_LABEL[s.agent]}</span>
              {t.tool ? <span className={"font-mono " + (t.tool.ok ? "text-zinc-300" : "text-rose-300")}>{t.tool.name}{!t.tool.ok && " ✗"}</span> : <span className="font-mono text-zinc-500">{t.model}</span>}
              <span className="ml-auto font-mono text-[10px] text-zinc-600">{clock(t.ts)}</span>
            </div>
            <div className="truncate font-mono text-[11px] text-zinc-500">{t.tool ? t.tool.input : "+" + tok(t.tokens ? totalTokens(t.tokens) : 0) + " tok · " + usd(t.costUsd ?? 0, 4)}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function AgentCard({ s, onClick }: { s: Session; onClick: () => void }) {
  const ratio = s.contextWindow ? s.contextUsed / s.contextWindow : 0;
  const lastTool = [...s.turns].reverse().find((t) => t.tool)?.tool;
  return (
    <button onClick={onClick} className="group rounded-lg border border-white/[0.06] bg-ink-950/50 p-3 text-left transition hover:border-white/15 hover:bg-ink-950">
      <div className="flex items-center gap-2"><StatusDot status={s.status} /><AgentBadge agent={s.agent} compact /><span className="ml-auto font-mono text-[12px] font-semibold tabular text-zinc-100">{usd(s.costUsd, 2)}</span></div>
      <div className="mt-2 line-clamp-1 text-[12.5px] font-medium text-zinc-200">{s.title}</div>
      <div className="mt-0.5 truncate font-mono text-[10.5px] text-zinc-500">{s.model} · {tok(totalTokens(s.tokens))} tok · {ago(s.updatedAt)}</div>
      {s.contextWindow > 0 && <div className="mt-2.5"><div className="mb-1 flex justify-between text-[10px] text-zinc-500"><span>context</span><span className="font-mono">{pct(ratio)}</span></div><Bar className="h-1" value={ratio} max={1} color={ratio >= 0.95 ? "#fb7185" : ratio >= 0.8 ? "#fbbf24" : AGENT_COLOR[s.agent].hex} /></div>}
      {lastTool && <div className={"mt-2 truncate font-mono text-[10.5px] " + (lastTool.ok ? "text-zinc-500" : "text-rose-300")}>$ {lastTool.name} {lastTool.input}</div>}
    </button>
  );
}
