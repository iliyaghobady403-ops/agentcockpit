import { useEffect, useMemo, useState } from "react";
import { AGENT_LABEL, totalTokens, type AgentKind, type Session } from "@core/types";
import { Icon } from "../components/icons";
import { AgentBadge, Card, DropZone, Empty, StatusDot } from "../components/ui";
import { useStore } from "../lib/store";
import { AGENT_COLOR, ago, clock, pct, tok, usd } from "../lib/format";

const COMP = [
  { key: "input", label: "Input", color: "#22d3ee" },
  { key: "output", label: "Output", color: "#34d399" },
  { key: "cacheRead", label: "Cache read", color: "#a78bfa" },
  { key: "cacheWrite", label: "Cache write", color: "#f59e0b" },
] as const;

export function Sessions() {
  const { overview: o, focus, setFocus, ingest } = useStore();
  const [filter, setFilter] = useState<AgentKind | "all">("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | undefined>(focus.sessionId);
  useEffect(() => { if (focus.sessionId) { setSel(focus.sessionId); setFocus({}); } }, [focus.sessionId, setFocus]);
  const list = useMemo(() => (o?.sessions ?? []).filter((s) => (filter === "all" || s.agent === filter) && (!q || (s.title + s.model + s.project).toLowerCase().includes(q.toLowerCase()))), [o, filter, q]);
  if (!o) return null;
  const current = o.sessions.find((s) => s.id === sel) ?? list[0];
  const agents = [...new Set(o.sessions.map((s) => s.agent))];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-3">
        <Card bodyClass="p-3 space-y-2.5">
          <div className="relative"><Icon name="search" className="absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-600" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter sessions, models, projects…" className="input w-full pl-8" /></div>
          <div className="flex flex-wrap gap-1.5">
            <FilterChip active={filter === "all"} onClick={() => setFilter("all")} label={"All " + o.sessions.length} />
            {agents.map((a) => <FilterChip key={a} active={filter === a} onClick={() => setFilter(a)} label={AGENT_LABEL[a] + " " + o.sessions.filter((s) => s.agent === a).length} color={AGENT_COLOR[a].hex} />)}
          </div>
        </Card>
        <Card bodyClass="p-1.5">
          <ul className="max-h-[560px] space-y-0.5 overflow-y-auto">
            {list.map((s) => (
              <li key={s.id}>
                <button onClick={() => setSel(s.id)} className={"w-full rounded-lg px-3 py-2.5 text-left transition " + (current?.id === s.id ? "bg-white/[0.06] shadow-[inset_0_0_0_1px_rgba(255,255,255,.07)]" : "hover:bg-white/[0.03]")}>
                  <div className="flex items-center gap-2"><StatusDot status={s.status} /><span className={"text-[11px] font-medium " + AGENT_COLOR[s.agent].text}>{AGENT_LABEL[s.agent]}</span><span className="ml-auto font-mono text-[11.5px] tabular text-zinc-300">{usd(s.costUsd, 2)}</span></div>
                  <div className="mt-1 line-clamp-1 text-[12.5px] text-zinc-200">{s.title}</div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[10.5px] text-zinc-500"><span className="truncate">{s.model || "—"}</span><span className="ml-auto shrink-0">{ago(s.updatedAt)}</span></div>
                </button>
              </li>
            ))}
            {!list.length && <Empty title="No sessions match" body="Clear the filter, or drop a log file below." />}
          </ul>
        </Card>
        <DropZone label="Import agent logs (JSONL / .md)" hint="Claude Code · Codex CLI · Aider · OpenAI-style usage logs" accept=".jsonl,.json,.md,.log,.txt" onFiles={(fs) => fs.forEach(async (f) => { const s = await ingest(f.text, f.name); if (s) setSel(s.id.startsWith("import-") || o.mode === "live" ? s.id : "import-" + s.id); })} />
      </div>
      {current ? <SessionDetail s={current} /> : <Card><Empty icon="layers" title="No agent sessions found yet" body="AgentCockpit reads ~/.claude/projects, ~/.codex/sessions, Aider history files and Ollama. Start an agent or drop a JSONL log to inspect it." /></Card>}
    </div>
  );
}

function FilterChip({ active, onClick, label, color }: { active: boolean; onClick: () => void; label: string; color?: string }) {
  return <button onClick={onClick} className={"chip transition " + (active ? "border-white/20 bg-white/[0.08] text-zinc-100" : "border-white/[0.08] text-zinc-500 hover:text-zinc-300")}>{color && <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />}{label}</button>;
}

function SessionDetail({ s }: { s: Session }) {
  const total = totalTokens(s.tokens);
  const ratio = s.contextWindow ? Math.min(1, s.contextUsed / s.contextWindow) : 0;
  const tools = s.turns.filter((t) => t.tool);
  const toolCounts = new Map<string, { n: number; fail: number }>();
  for (const t of tools) { const c = toolCounts.get(t.tool!.name) ?? { n: 0, fail: 0 }; c.n++; if (!t.tool!.ok) c.fail++; toolCounts.set(t.tool!.name, c); }
  const timeline = [...s.turns].reverse().slice(0, 80);
  const cacheHit = s.tokens.cacheRead / Math.max(1, s.tokens.input + s.tokens.cacheRead + s.tokens.cacheWrite);

  return (
    <div className="min-w-0 space-y-4">
      <Card bodyClass="p-5">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><AgentBadge agent={s.agent} /><span className="chip border-white/10 text-zinc-400"><StatusDot status={s.status} />{s.status}</span>{s.models.slice(0, 3).map((m) => <span key={m} className="chip border-white/10 font-mono text-zinc-400">{m}</span>)}</div>
            <h2 className="mt-2.5 text-lg font-semibold tracking-tight text-zinc-50">{s.title}</h2>
            <div className="mt-1 truncate font-mono text-[11px] text-zinc-500">{s.project || "—"} · started {ago(s.startedAt)} · {s.source}</div>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-right sm:grid-cols-4">
            <Stat label="Cost" value={usd(s.costUsd, 2)} />
            <Stat label="Tokens" value={tok(total)} />
            <Stat label="Tool calls" value={String(s.toolCalls)} sub={s.failedToolCalls ? s.failedToolCalls + " failed" : undefined} bad={s.failedToolCalls > 0} />
            <Stat label="Files edited" value={String(s.fileEdits.length)} />
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <Card title="Token composition" icon="layers" right={<span className="font-mono text-[11px] text-zinc-500">cache hit {pct(cacheHit)}</span>}>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-white/[0.05]">
            {COMP.map((c) => { const v = s.tokens[c.key]; return v > 0 ? <div key={c.key} title={c.label + ": " + tok(v)} style={{ width: (v / Math.max(1, total)) * 100 + "%", background: c.color }} className="h-full transition-[width] duration-700 first:rounded-l-full last:rounded-r-full" /> : null; })}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {COMP.map((c) => (
              <div key={c.key} className="rounded-lg border border-white/[0.06] bg-ink-950/50 p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-500"><span className="h-2 w-2 rounded-sm" style={{ background: c.color }} />{c.label}</div>
                <div className="mt-1 font-mono text-[15px] font-semibold tabular text-zinc-100">{tok(s.tokens[c.key])}</div>
                <div className="font-mono text-[10px] text-zinc-600">{pct(s.tokens[c.key] / Math.max(1, total))}</div>
              </div>
            ))}
          </div>
          {toolCounts.size > 0 && (
            <div className="mt-4">
              <div className="label mb-2">Tool usage</div>
              <div className="flex flex-wrap gap-1.5">{[...toolCounts.entries()].sort((a, b) => b[1].n - a[1].n).map(([n, c]) => <span key={n} className={"chip font-mono " + (c.fail ? "border-rose-500/30 bg-rose-500/[0.06] text-rose-200" : "border-white/10 text-zinc-300")}>{n} <span className="text-zinc-500">×{c.n}</span>{c.fail > 0 && <span className="text-rose-300">· {c.fail}✗</span>}</span>)}</div>
            </div>
          )}
        </Card>
        <Card title="Context window" icon="gauge">
          <Gauge ratio={ratio} />
          <div className="mt-1 text-center font-mono text-[11px] text-zinc-500">{tok(s.contextUsed)} / {s.contextWindow ? tok(s.contextWindow) : "—"} tokens</div>
          <div className={"mt-3 rounded-md border px-3 py-2 text-[11px] " + (ratio >= 0.8 ? "border-amber-500/30 bg-amber-500/[0.06] text-amber-200" : "border-white/[0.06] text-zinc-500")}>
            {ratio >= 0.95 ? "Critical — the agent will auto-compact or start forgetting instructions. Start a fresh session." : ratio >= 0.8 ? "High pressure — compact now and strip large tool outputs." : "Healthy headroom."}
          </div>
        </Card>
      </div>

      <Card title="Turn-by-turn timeline" icon="terminal" right={<span className="font-mono text-[11px] text-zinc-500">latest {timeline.length} of {s.turns.length} events</span>} bodyClass="p-0">
        <ol className="max-h-[480px] overflow-y-auto">
          {timeline.map((t, i) => (
            <li key={i} className="grid grid-cols-[70px_18px_minmax(0,1fr)_auto] items-start gap-2 border-b border-white/[0.035] px-4 py-2 text-[11.5px] last:border-0">
              <span className="font-mono text-[10.5px] text-zinc-600">{clock(t.ts)}</span>
              <span className={"mt-1 h-2 w-2 rounded-full " + (t.tool ? (t.tool.ok ? "bg-zinc-500" : "bg-rose-400") : t.role === "user" ? "bg-cyan-400" : "bg-emerald-400")} />
              <div className="min-w-0">
                {t.tool ? (
                  <><span className={"font-mono font-medium " + (t.tool.ok ? "text-zinc-200" : "text-rose-300")}>{t.tool.name}</span> <span className="font-mono text-zinc-500">{t.tool.input}</span>{t.tool.error && <div className="mt-0.5 truncate font-mono text-[10.5px] text-rose-300/80">{t.tool.error}</div>}</>
                ) : t.role === "user" ? <span className="text-cyan-200/90">› {t.text}</span> : <span className="text-zinc-400">{t.text ?? <span className="font-mono text-zinc-500">{t.model} response</span>}</span>}
              </div>
              <span className="whitespace-nowrap text-right font-mono text-[10.5px] text-zinc-500">{t.tokens ? tok(totalTokens(t.tokens)) + " · " + usd(t.costUsd ?? 0, 4) : ""}</span>
            </li>
          ))}
          {!timeline.length && <Empty title="No events" />}
        </ol>
      </Card>
      {s.fileEdits.length > 0 && (
        <Card title="Files touched" icon="file"><div className="flex flex-wrap gap-1.5">{s.fileEdits.slice(0, 60).map((f) => <span key={f} className="chip border-white/10 font-mono text-zinc-300">{f}</span>)}</div></Card>
      )}
    </div>
  );
}

function Stat({ label, value, sub, bad }: { label: string; value: string; sub?: string; bad?: boolean }) {
  return <div><div className="label">{label}</div><div className="font-mono text-base font-semibold tabular text-zinc-100">{value}</div>{sub && <div className={"text-[10.5px] " + (bad ? "text-rose-300" : "text-zinc-500")}>{sub}</div>}</div>;
}

function Gauge({ ratio }: { ratio: number }) {
  const r = 70, c = Math.PI * r;
  const color = ratio >= 0.95 ? "#fb7185" : ratio >= 0.8 ? "#fbbf24" : "#34d399";
  return (
    <svg viewBox="0 0 180 104" className="mx-auto w-full max-w-[220px]">
      <path d="M20 94 A70 70 0 0 1 160 94" fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="12" strokeLinecap="round" />
      <path d="M20 94 A70 70 0 0 1 160 94" fill="none" stroke={color} strokeWidth="12" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - ratio)} style={{ transition: "stroke-dashoffset .8s ease" }} />
      <path d="M20 94 A70 70 0 0 1 160 94" fill="none" stroke="rgba(251,191,36,.5)" strokeWidth="2" strokeDasharray={"1 " + c} strokeDashoffset={-c * 0.8} />
      <text x="90" y="84" textAnchor="middle" className="fill-zinc-50 font-mono" fontSize="26" fontWeight="600">{Math.round(ratio * 100)}%</text>
    </svg>
  );
}
