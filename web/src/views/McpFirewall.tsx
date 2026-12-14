import { useState } from "react";
import type { McpAuditReport, Severity } from "@core/types";
import { Icon } from "../components/icons";
import { Bar, Card, CopyButton, DropZone, Empty, SevBadge } from "../components/ui";
import { useStore } from "../lib/store";
import { SEV, tok, usd } from "../lib/format";
import { SAMPLE_PASTE } from "../demo/mcp-fixtures";

const SEVS: Severity[] = ["critical", "high", "medium", "low", "info"];

export function McpFirewall() {
  const { overview: o, auditCustom, mode, toast } = useStore();
  const [custom, setCustom] = useState<{ report: McpAuditReport; name: string } | null>(null);
  const [paste, setPaste] = useState("");
  const [filter, setFilter] = useState<Severity | "all">("all");
  const [open, setOpen] = useState<string | null>(null);
  if (!o) return null;
  const r = custom?.report ?? o.mcp;
  const findings = r.findings.filter((f) => filter === "all" || f.severity === filter);
  const runAudit = async (text: string, name: string) => {
    try { const rep = await auditCustom(text, name); setCustom({ report: rep, name }); setFilter("all"); toast({ kind: "ok", title: "Audited " + name, body: rep.servers.length + " servers · grade " + rep.grade + " · analyzed locally" }); }
    catch (e) { toast({ kind: "err", title: "Audit failed", body: (e as Error).message }); }
  };
  const color = r.score >= 90 ? "#34d399" : r.score >= 70 ? "#fbbf24" : "#fb7185";
  const maxTax = Math.max(1, ...r.contextTax.map((c) => c.tokens));

  return (
    <div className="space-y-4">
      {custom && (
        <div className="flex items-center gap-3 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.05] px-4 py-2.5 text-[12px] text-cyan-100">
          <Icon name="lock" className="h-4 w-4 text-cyan-300" />Showing audit of <b className="font-mono">{custom.name}</b> — analyzed {mode === "live" ? "by your local daemon" : "entirely in your browser"}.
          <button className="btn ml-auto" onClick={() => setCustom(null)}>Back to {mode === "live" ? "local configs" : "demo configs"}</button>
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <Card bodyClass="p-5 flex flex-col items-center">
          <Ring score={r.score} grade={r.grade} color={color} />
          <div className="mt-3 text-center text-[12px] text-zinc-400">{r.servers.length} servers · {r.sources.length} config files · {r.rulesChecked} rules</div>
          <div className="mt-4 grid w-full grid-cols-5 gap-1">
            {SEVS.map((s) => (
              <button key={s} onClick={() => setFilter(filter === s ? "all" : s)} className={"rounded-md border px-1 py-1.5 text-center transition " + (filter === s ? SEV[s].ring + " " + SEV[s].bg : "border-white/[0.06] hover:border-white/15")}>
                <div className={"font-mono text-base font-semibold " + SEV[s].text}>{r.counts[s]}</div>
                <div className="text-[9px] uppercase tracking-wider text-zinc-500">{s === "critical" ? "crit" : s === "medium" ? "med" : s}</div>
              </button>
            ))}
          </div>
          <div className="mt-4 w-full rounded-lg border border-white/[0.06] bg-ink-950/50 p-3">
            <div className="label">Context tax</div>
            <div className="mt-1 font-mono text-xl font-semibold text-zinc-100">{tok(r.totalContextTokens)} <span className="text-xs font-normal text-zinc-500">tokens / request</span></div>
            <div className="mt-1 text-[11px] text-zinc-500">≈ {usd((r.totalContextTokens / 1e6) * 3, 3)} per Sonnet request before you type a word</div>
          </div>
        </Card>
        <Card title="Context tax by server" icon="layers" right={<span className="text-[11px] text-zinc-500">estimated tool-schema tokens</span>}>
          {r.contextTax.length ? (
            <div className="grid gap-x-8 gap-y-2.5 md:grid-cols-2">
              {r.contextTax.slice(0, 14).map((c) => (
                <div key={c.server + c.client}>
                  <div className="mb-1 flex justify-between text-[11.5px]"><span className="truncate font-mono text-zinc-300">{c.server} <span className="text-zinc-600">· {c.client}</span></span><span className="font-mono text-zinc-400">{tok(c.tokens)}</span></div>
                  <Bar value={c.tokens} max={maxTax} color={c.tokens >= 12000 ? "#fb7185" : c.tokens >= 6000 ? "#fbbf24" : "#22d3ee"} />
                </div>
              ))}
            </div>
          ) : <Empty icon="shield" title="No MCP servers found" body="Checked ~/.claude.json, ~/.cursor/mcp.json, ~/.codex/config.toml, Claude Desktop and ./.mcp.json." />}
          <div className="mt-4 border-t border-white/[0.06] pt-3">
            <div className="label mb-2">Config sources</div>
            <div className="flex flex-wrap gap-1.5">{r.sources.map((s) => <span key={s.path} className={"chip font-mono " + (s.error ? "border-rose-500/30 text-rose-300" : "border-white/10 text-zinc-400")}>{s.client} · {s.path} · {s.error ? "parse error" : s.servers}</span>)}</div>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Card title={"Security findings · " + findings.length} icon="alert" right={filter !== "all" ? <button className="text-[11px] text-zinc-400 hover:text-zinc-100" onClick={() => setFilter("all")}>clear filter ✕</button> : undefined} bodyClass="p-0">
          <ul className="divide-y divide-white/[0.05]">
            {findings.map((f) => (
              <li key={f.id}>
                <button onClick={() => setOpen(open === f.id ? null : f.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-white/[0.02]">
                  <span className={"mt-1.5 h-2 w-2 shrink-0 rounded-full " + SEV[f.severity].dot} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><SevBadge sev={f.severity} /><span className="text-[12.5px] font-semibold text-zinc-100">{f.title}</span>{f.server && <span className="font-mono text-[11px] text-zinc-500">{f.server} · {f.client}</span>}</div>
                    <div className="mt-1 break-all font-mono text-[11px] text-zinc-400">{f.evidence}</div>
                  </div>
                  <Icon name="chevron" className={"mt-1 h-3.5 w-3.5 shrink-0 text-zinc-600 transition " + (open === f.id ? "rotate-90" : "")} />
                </button>
                {open === f.id && (
                  <div className="animate-slideIn space-y-2 px-4 pb-4 pl-9">
                    <div className="text-[12px] text-emerald-200/90"><b className="text-emerald-300">Fix:</b> {f.fix}</div>
                    {f.path && <div className="font-mono text-[10.5px] text-zinc-500">{f.path}</div>}
                    {f.snippet && <div className="relative"><pre className="overflow-x-auto rounded-lg border border-white/[0.07] bg-ink-950 p-3 font-mono text-[11px] text-zinc-300">{f.snippet}</pre><div className="absolute right-2 top-2"><CopyButton text={f.snippet} /></div></div>}
                  </div>
                )}
              </li>
            ))}
            {!findings.length && <Empty icon="check" title="No findings" body="This configuration passes every rule." />}
          </ul>
        </Card>
        <div className="space-y-4">
          <Card title="Live auditor · paste or drop config" icon="shield">
            <div className="space-y-2.5">
              <DropZone compact label="Drop .mcp.json / claude_desktop_config.json / config.toml" hint="Parsed locally — nothing is uploaded" accept=".json,.toml,.jsonc" onFiles={(fs) => fs[0] && void runAudit(fs[0].text, fs[0].name)} />
              <textarea value={paste} onChange={(e) => setPaste(e.target.value)} spellCheck={false} placeholder='{ "mcpServers": { ... } }' className="input h-40 w-full resize-y font-mono text-[11px] leading-relaxed" />
              <div className="flex gap-2"><button className="btn-primary" onClick={() => paste.trim() && void runAudit(paste, "pasted config")}><Icon name="shield" className="h-3.5 w-3.5" />Audit pasted config</button><button className="btn" onClick={() => setPaste(SAMPLE_PASTE)}>Load sample</button></div>
            </div>
          </Card>
          <Card title="Remediated config" icon="check" right={<CopyButton text={JSON.stringify(r.remediation, null, 2)} label="Copy JSON" />}>
            <pre className="max-h-[300px] overflow-auto rounded-lg border border-white/[0.07] bg-ink-950 p-3 font-mono text-[10.5px] leading-relaxed text-zinc-400">{JSON.stringify(r.remediation, null, 2)}</pre>
            <p className="mt-2 text-[11px] text-zinc-500">Secrets swapped for <code className="font-mono">$&#123;ENV&#125;</code> references, versions pinned, roots narrowed, timeouts added. Review before applying.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Ring({ score, grade, color }: { score: number; grade: string; color: string }) {
  const r = 64, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 160 160" className="h-44 w-44">
      <circle cx="80" cy="80" r={r} fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="11" />
      <circle cx="80" cy="80" r={r} fill="none" stroke={color} strokeWidth="11" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} transform="rotate(-90 80 80)" style={{ transition: "stroke-dashoffset 1s ease", filter: "drop-shadow(0 0 10px " + color + "55)" }} />
      <text x="80" y="80" textAnchor="middle" className="fill-zinc-50" fontSize="40" fontWeight="700">{grade}</text>
      <text x="80" y="104" textAnchor="middle" className="fill-zinc-500 font-mono" fontSize="12">{score}/100</text>
    </svg>
  );
}
