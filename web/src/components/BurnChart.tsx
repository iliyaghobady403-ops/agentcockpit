import { useMemo, useState } from "react";
import type { AgentKind, Overview } from "@core/types";
import { AGENT_LABEL } from "@core/types";
import { AGENT_COLOR, tok, usd } from "../lib/format";

/** Stacked cost / token burn per agent over the last 6h (30-min buckets), pure SVG. */
export function BurnChart({ o, metric }: { o: Overview; metric: "usd" | "tokens" }) {
  const [hover, setHover] = useState<number | null>(null);
  const { buckets, agents, max } = useMemo(() => {
    const tl = o.spend.timeline;
    const size = tl.length > 1 ? tl[1].ts - tl[0].ts : 30 * 60_000;
    const start = tl[0]?.ts ?? 0;
    const agents = new Set<AgentKind>();
    const buckets = tl.map((b) => ({ ...b, by: {} as Partial<Record<AgentKind, number>>, total: 0 }));
    for (const s of o.sessions) for (const t of s.turns) {
      if (!t.tokens) continue;
      const i = Math.floor((t.ts - start) / size);
      if (i < 0 || i >= buckets.length) continue;
      const v = metric === "usd" ? t.costUsd ?? 0 : t.tokens.input + t.tokens.output + t.tokens.cacheRead + t.tokens.cacheWrite;
      if (!v) continue;
      agents.add(s.agent);
      buckets[i].by[s.agent] = (buckets[i].by[s.agent] ?? 0) + v;
      buckets[i].total += v;
    }
    const max = Math.max(...buckets.map((b) => b.total), metric === "usd" ? 0.5 : 1000);
    return { buckets, agents: [...agents], max };
  }, [o, metric]);

  const W = 760, H = 220, padL = 44, padB = 22, padT = 10;
  const bw = (W - padL) / Math.max(1, buckets.length);
  const y = (v: number) => H - padB - (v / max) * (H - padB - padT);
  const fmt = metric === "usd" ? (v: number) => usd(v, v < 1 ? 2 : 1) : tok;
  const order: AgentKind[] = ["claude-code", "codex", "cursor", "aider", "ollama", "generic"];

  return (
    <div className="relative">
      <svg viewBox={"0 0 " + W + " " + H} className="h-[220px] w-full" preserveAspectRatio="none" onMouseLeave={() => setHover(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={padL} x2={W} y1={y(max * f)} y2={y(max * f)} stroke="rgba(255,255,255,.05)" strokeDasharray={f === 0 ? "" : "3 4"} />
            <text x={padL - 6} y={y(max * f) + 3} textAnchor="end" className="fill-zinc-600 font-mono" fontSize="9.5">{fmt(max * f)}</text>
          </g>
        ))}
        {buckets.map((b, i) => {
          let acc = 0;
          const x = padL + i * bw + bw * 0.18;
          return (
            <g key={b.ts} onMouseEnter={() => setHover(i)}>
              <rect x={padL + i * bw} y={padT} width={bw} height={H - padB - padT} fill={hover === i ? "rgba(255,255,255,.035)" : "transparent"} />
              {order.filter((a) => b.by[a]).map((a, k, arr) => {
                const v = b.by[a]!;
                const y1 = y(acc + v), y0 = y(acc);
                acc += v;
                return <rect key={a} x={x} y={y1} width={bw * 0.64} height={Math.max(0.5, y0 - y1)} rx={k === arr.length - 1 ? 2.5 : 0} fill={AGENT_COLOR[a].hex} opacity={hover === null || hover === i ? 0.9 : 0.45} className="transition-opacity" />;
              })}
              {i % 2 === 0 && <text x={padL + i * bw + bw / 2} y={H - 6} textAnchor="middle" className="fill-zinc-600 font-mono" fontSize="9.5">{b.label}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && buckets[hover] && (
        <div className="pointer-events-none absolute top-1 rounded-md border border-white/10 bg-ink-950/95 px-3 py-2 text-[11px] shadow-xl" style={{ left: Math.min(78, (hover / buckets.length) * 100) + "%" }}>
          <div className="mb-1 font-mono text-zinc-400">{buckets[hover].label} · {fmt(buckets[hover].total)}</div>
          {order.filter((a) => buckets[hover].by[a]).map((a) => <div key={a} className="flex items-center gap-2"><span className="h-2 w-2 rounded-sm" style={{ background: AGENT_COLOR[a].hex }} /><span className="text-zinc-300">{AGENT_LABEL[a]}</span><span className="ml-auto pl-4 font-mono text-zinc-400">{fmt(buckets[hover].by[a]!)}</span></div>)}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-3 pl-11">
        {agents.map((a) => <span key={a} className="flex items-center gap-1.5 text-[11px] text-zinc-400"><span className="h-2 w-2 rounded-sm" style={{ background: AGENT_COLOR[a].hex }} />{AGENT_LABEL[a]}</span>)}
      </div>
    </div>
  );
}
