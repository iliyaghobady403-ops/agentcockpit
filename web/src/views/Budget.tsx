import { useEffect, useState } from "react";
import { reportMarkdown } from "@core/aggregate";
import type { BudgetConfig, PriceRow } from "@core/types";
import { AGENT_LABEL } from "@core/types";
import { Icon } from "../components/icons";
import { Bar, Card } from "../components/ui";
import { useStore } from "../lib/store";
import { AGENT_COLOR, download, pct, tok, usd } from "../lib/format";

const FIELDS: { key: keyof BudgetConfig; label: string; hint: string; step: number; min: number; max: number; fmt: (n: number) => string }[] = [
  { key: "dailyUsd", label: "Daily budget", hint: "Combined spend across all agents per day", step: 1, min: 0, max: 500, fmt: (n) => usd(n, 0) },
  { key: "sessionUsd", label: "Per-session cap", hint: "Alert when a single session crosses this", step: 0.5, min: 0, max: 100, fmt: (n) => usd(n, 2) },
  { key: "burnRateUsdPerHour", label: "Burn-rate alert", hint: "USD/hour velocity over the trailing 10 min", step: 1, min: 1, max: 200, fmt: (n) => usd(n, 0) + "/h" },
  { key: "contextWarnRatio", label: "Context warning", hint: "Warn when prompt fills this share of the window", step: 0.05, min: 0.5, max: 0.99, fmt: (n) => pct(n) },
  { key: "loopThreshold", label: "Loop threshold", hint: "Identical tool calls before a Loop Alert fires", step: 1, min: 2, max: 10, fmt: (n) => n + "×" },
];

export function Budget() {
  const { overview: o, updateBudget, toast } = useStore();
  const [draft, setDraft] = useState<BudgetConfig | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => { if (o && !draft) setDraft(o.budget); }, [o, draft]);
  if (!o || !draft) return null;
  const dirty = FIELDS.some((f) => draft[f.key] !== o.budget[f.key]);
  const ratio = o.spend.todayUsd / Math.max(0.01, o.budget.dailyUsd);
  const rows = o.pricing.filter((p) => !q || (p.label + p.id + p.provider).toLowerCase().includes(q.toLowerCase()));

  const setPrice = (row: PriceRow, key: "input" | "output" | "cacheRead" | "cacheWrite", v: string) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return;
    void updateBudget({ pricing: [{ id: row.id, [key]: n }] });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card title="Budget caps & alert thresholds" icon="wallet" right={<div className="flex gap-2">{dirty && <button className="btn" onClick={() => setDraft(o.budget)}>Reset</button>}<button className="btn-primary" disabled={!dirty} onClick={async () => { await updateBudget(draft); toast({ kind: "ok", title: "Budget saved", body: o.mode === "live" ? "Written to ~/.agentcockpit/config.json" : "Applied to the simulation" }); }}><Icon name="check" className="h-3.5 w-3.5" />Save</button></div>}>
          <div className="grid gap-5 md:grid-cols-2">
            {FIELDS.map((f) => (
              <label key={f.key} className="block">
                <div className="flex items-baseline justify-between"><span className="text-[12.5px] font-medium text-zinc-200">{f.label}</span><span className="font-mono text-sm font-semibold text-emerald-300">{f.fmt(draft[f.key])}</span></div>
                <input type="range" min={f.min} max={f.max} step={f.step} value={draft[f.key]} onChange={(e) => setDraft({ ...draft, [f.key]: Number(e.target.value) })} className="mt-2 w-full accent-emerald-400" />
                <div className="text-[11px] text-zinc-500">{f.hint}</div>
              </label>
            ))}
          </div>
        </Card>
        <Card title="Today vs budget" icon="flame">
          <div className="font-mono text-3xl font-semibold tabular text-zinc-50">{usd(o.spend.todayUsd, 2)}<span className="ml-2 text-sm font-normal text-zinc-500">/ {usd(o.budget.dailyUsd, 0)}</span></div>
          <Bar className="mt-3 h-2" value={o.spend.todayUsd} max={o.budget.dailyUsd} color={ratio >= 1 ? "#fb7185" : ratio >= 0.8 ? "#fbbf24" : "linear-gradient(90deg,#34d399,#22d3ee)"} />
          <div className="mt-4 space-y-2">
            {o.spend.byAgent.map((a) => (
              <div key={a.agent} className="flex items-center gap-2 text-[12px]"><span className="h-2 w-2 rounded-sm" style={{ background: AGENT_COLOR[a.agent].hex }} /><span className="text-zinc-300">{AGENT_LABEL[a.agent]}</span><span className="ml-auto font-mono text-zinc-400">{usd(a.usd, 2)}</span><span className="w-14 text-right font-mono text-[11px] text-zinc-600">{tok(a.tokens)}</span></div>
            ))}
          </div>
          <div className="mt-5 border-t border-white/[0.06] pt-4">
            <div className="label mb-2">Export report</div>
            <div className="flex gap-2">
              <button className="btn" onClick={() => download("agentcockpit-report-" + new Date().toISOString().slice(0, 10) + ".md", reportMarkdown(o), "text/markdown")}><Icon name="download" className="h-3.5 w-3.5" />Markdown</button>
              <button className="btn" onClick={() => download("agentcockpit-report-" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify({ ...o, mcp: { ...o.mcp, servers: o.mcp.servers.map(({ raw, ...s }) => s) } }, null, 2), "application/json")}><Icon name="download" className="h-3.5 w-3.5" />JSON</button>
            </div>
          </div>
        </Card>
      </div>

      <Card title="Model pricing · USD per 1M tokens" icon="cpu" right={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter models…" className="input w-48" />} bodyClass="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead><tr className="border-b border-white/[0.06] text-left text-[10.5px] uppercase tracking-wider text-zinc-500">
              <th className="px-4 py-2.5 font-medium">Model</th><th className="px-3 py-2.5 font-medium">Provider</th><th className="px-3 py-2.5 text-right font-medium">Input</th><th className="px-3 py-2.5 text-right font-medium">Output</th><th className="px-3 py-2.5 text-right font-medium">Cache read</th><th className="px-3 py-2.5 text-right font-medium">Cache write</th><th className="px-4 py-2.5 text-right font-medium">Context</th>
            </tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="border-b border-white/[0.035] hover:bg-white/[0.015]">
                  <td className="px-4 py-2"><div className="font-medium text-zinc-200">{p.label}{p.overridden && <span className="ml-2 chip border-cyan-400/30 text-cyan-300">custom</span>}</div><div className="font-mono text-[10.5px] text-zinc-600">{p.id}</div></td>
                  <td className="px-3 py-2 text-zinc-400">{p.provider}</td>
                  {(["input", "output", "cacheRead", "cacheWrite"] as const).map((k) => (
                    <td key={k} className="px-3 py-2 text-right"><input defaultValue={p[k]} onBlur={(e) => Number(e.target.value) !== p[k] && setPrice(p, k, e.target.value)} className="w-20 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-right font-mono text-zinc-200 hover:border-white/10 focus:border-cyan-400/40 focus:bg-ink-950 focus:outline-none" /></td>
                  ))}
                  <td className="px-4 py-2 text-right font-mono text-zinc-500">{tok(p.contextWindow)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 text-[11px] text-zinc-500">Click any price to override it. Live mode persists overrides to <code className="font-mono">~/.agentcockpit/config.json</code>.</div>
      </Card>
    </div>
  );
}
