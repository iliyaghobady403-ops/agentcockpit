import { useEffect, useMemo, useState } from "react";
import { Icon, type IconName } from "./components/icons";
import { Modal } from "./components/ui";
import { useStore } from "./lib/store";
import { clock, download, usd } from "./lib/format";
import { reportMarkdown } from "@core/aggregate";
import { MissionControl } from "./views/MissionControl";
import { Sessions } from "./views/Sessions";
import { TimeTravel } from "./views/TimeTravel";
import { McpFirewall } from "./views/McpFirewall";
import { Budget } from "./views/Budget";

export type View = "mission" | "sessions" | "timetravel" | "mcp" | "budget";
const NAV: { id: View; label: string; icon: IconName; key: string; desc: string }[] = [
  { id: "mission", label: "Mission Control", icon: "radar", key: "1", desc: "Live overview of every agent" },
  { id: "sessions", label: "Sessions & X-Ray", icon: "layers", key: "2", desc: "Turn timelines, token composition, context" },
  { id: "timetravel", label: "Git Time-Travel", icon: "history", key: "3", desc: "Checkpoints, diffs, one-click rollback" },
  { id: "mcp", label: "MCP Firewall", icon: "shield", key: "4", desc: "Security findings & context tax" },
  { id: "budget", label: "Budget & Reports", icon: "wallet", key: "5", desc: "Caps, pricing, exports" },
];
const REPO = "https://github.com/iliyaghobady403-ops/agentcockpit";

function initialView(): View {
  const h = location.hash.replace("#", "") as View;
  return NAV.some((n) => n.id === h) ? h : "mission";
}

export function App() {
  const { mode, overview, paused, setPaused, wsState, toasts, dismiss, snapshot } = useStore();
  const [view, setViewState] = useState<View>(initialView);
  const [palette, setPalette] = useState(false);
  const [about, setAbout] = useState(false);
  const [now, setNow] = useState(Date.now());
  const setView = (v: View) => { setViewState(v); history.replaceState(null, "", "#" + v); window.scrollTo({ top: 0 }); };

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); return; }
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      const n = NAV.find((x) => x.key === e.key);
      if (n) setView(n.id);
      if (e.key === " " && mode === "demo") { e.preventDefault(); setPaused(!paused); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [mode, paused, setPaused]);

  const critical = overview?.alerts.filter((a) => a.severity === "critical" || a.severity === "high").length ?? 0;

  return (
    <div className="flex min-h-full">
      {/* Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col border-r border-white/[0.06] bg-ink-900/60 backdrop-blur md:flex">
        <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
          <Logo />
          <div>
            <div className="text-[13.5px] font-semibold tracking-tight text-zinc-100">AgentCockpit</div>
            <div className="font-mono text-[10px] text-zinc-500">v{overview?.version ?? "1.0.0"} · mission control</div>
          </div>
        </div>
        <button onClick={() => setPalette(true)} className="mx-3 mb-3 flex items-center gap-2 rounded-md border border-white/[0.08] bg-ink-950/70 px-2.5 py-1.5 text-left text-xs text-zinc-500 hover:border-white/15">
          <Icon name="search" className="h-3.5 w-3.5" /> Jump to…
          <kbd className="ml-auto rounded border border-white/10 px-1 font-mono text-[10px] text-zinc-500">⌘K</kbd>
        </button>
        <nav className="flex flex-col gap-0.5 px-2">
          {NAV.map((n) => (
            <button key={n.id} onClick={() => setView(n.id)} className={"group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[12.5px] font-medium transition " + (view === n.id ? "bg-white/[0.07] text-zinc-50 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)]" : "text-zinc-400 hover:bg-white/[0.035] hover:text-zinc-200")}>
              <Icon name={n.icon} className={"h-4 w-4 " + (view === n.id ? "text-emerald-300" : "text-zinc-500 group-hover:text-zinc-300")} />
              {n.label}
              {n.id === "mission" && critical > 0 && <span className="ml-auto rounded-full bg-rose-500/15 px-1.5 font-mono text-[10px] text-rose-300">{critical}</span>}
              {n.id === "mcp" && overview && <span className="ml-auto font-mono text-[10px] text-zinc-500">{overview.mcp.grade}</span>}
              {n.id !== "mission" && n.id !== "mcp" && <kbd className="ml-auto hidden font-mono text-[10px] text-zinc-600 group-hover:inline">{n.key}</kbd>}
            </button>
          ))}
        </nav>
        <div className="mt-auto space-y-3 p-3">
          <div className="rounded-lg border border-white/[0.06] bg-ink-950/60 p-3">
            <div className="label mb-1.5">Today</div>
            <div className="font-mono text-lg font-semibold tabular text-zinc-100">{usd(overview?.spend.todayUsd ?? 0, 2)}</div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-[width] duration-700" style={{ width: Math.min(100, ((overview?.spend.todayUsd ?? 0) / Math.max(1, overview?.budget.dailyUsd ?? 1)) * 100) + "%" }} /></div>
            <div className="mt-1 font-mono text-[10px] text-zinc-500">of {usd(overview?.budget.dailyUsd ?? 0, 0)} daily cap</div>
          </div>
          <button onClick={() => setAbout(true)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[11px] text-zinc-500 hover:text-zinc-300"><Icon name="info" className="h-3.5 w-3.5" />About · created by <span className="text-cyan-300">@qyyur</span></button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/[0.06] bg-ink-950/75 px-4 py-2.5 backdrop-blur-xl md:px-6">
          <div className="flex items-center gap-2 md:hidden"><Logo small /><span className="text-sm font-semibold">AgentCockpit</span></div>
          <div className="hidden min-w-0 items-center gap-2 text-xs text-zinc-500 md:flex">
            <Icon name="git" className="h-3.5 w-3.5" />
            <span className="truncate font-mono text-zinc-300">{overview?.repo.name ?? "…"}</span>
            {overview?.repo.branch && <span className="rounded border border-white/10 px-1.5 py-px font-mono text-[10.5px] text-zinc-400">{overview.repo.branch}</span>}
            <span className="text-zinc-700">/</span>
            <span className="text-zinc-300">{NAV.find((n) => n.id === view)?.label}</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {mode === "demo" && (
              <button className="btn" onClick={() => setPaused(!paused)} title="Space">
                <Icon name={paused ? "play" : "pause"} className="h-3.5 w-3.5" />{paused ? "Resume" : "Pause"} sim
              </button>
            )}
            <ModeBadge mode={mode} ws={wsState} />
            <span className="hidden font-mono text-[11px] tabular text-zinc-500 lg:inline">{clock(now)}</span>
            <a className="btn hidden sm:inline-flex" href={REPO} target="_blank" rel="noreferrer"><Icon name="github" className="h-3.5 w-3.5" />Star</a>
          </div>
        </header>
        {/* mobile nav */}
        <nav className="flex gap-1 overflow-x-auto border-b border-white/[0.06] px-3 py-2 md:hidden">
          {NAV.map((n) => <button key={n.id} onClick={() => setView(n.id)} className={"flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs " + (view === n.id ? "bg-white/[0.08] text-zinc-100" : "text-zinc-500")}><Icon name={n.icon} className="h-3.5 w-3.5" />{n.label}</button>)}
        </nav>
        {mode === "demo" && (
          <div className="border-b border-violet-400/10 bg-violet-500/[0.04] px-4 py-1.5 text-center text-[11.5px] text-violet-200/80 md:px-6">
            Interactive demo — simulated agents, <b className="font-semibold text-violet-100">real engines</b>. Drop your own Claude Code / Codex / Aider JSONL or <code className="font-mono">.mcp.json</code> to analyze it 100% in your browser. Run it locally: <code className="rounded bg-white/5 px-1 font-mono">npx agentcockpit</code>
          </div>
        )}
        <main className="grid-bg flex-1 px-4 py-5 md:px-6">
          {!overview ? <Booting /> : (
            <div key={view} className="mx-auto max-w-[1480px] animate-slideIn">
              {view === "mission" && <MissionControl go={setView} />}
              {view === "sessions" && <Sessions />}
              {view === "timetravel" && <TimeTravel />}
              {view === "mcp" && <McpFirewall />}
              {view === "budget" && <Budget />}
            </div>
          )}
        </main>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] px-4 py-3 text-[11px] text-zinc-500 md:px-6">
          <span>AgentCockpit · local-first, open source (MIT) · your logs never leave your machine</span>
          <span className="flex items-center gap-3">
            <a className="inline-flex items-center gap-1 hover:text-cyan-300" href="https://t.me/qyyur" target="_blank" rel="noreferrer"><Icon name="send" className="h-3 w-3" />Created by @qyyur</a>
            <a className="inline-flex items-center gap-1 hover:text-zinc-200" href={REPO} target="_blank" rel="noreferrer"><Icon name="github" className="h-3 w-3" />GitHub</a>
          </span>
        </footer>
      </div>

      <Palette open={palette} onClose={() => setPalette(false)} go={(v) => { setView(v); setPalette(false); }} actions={[
        { label: "Snapshot working tree now", icon: "camera", run: () => { void snapshot("Manual snapshot (⌘K)"); setPalette(false); } },
        ...(mode === "demo" ? [{ label: paused ? "Resume simulation" : "Pause simulation", icon: (paused ? "play" : "pause") as IconName, run: () => { setPaused(!paused); setPalette(false); } }] : []),
        { label: "Export report (Markdown)", icon: "download", run: () => { if (overview) download("agentcockpit-report.md", reportMarkdown(overview), "text/markdown"); setPalette(false); } },
        { label: "About AgentCockpit", icon: "info", run: () => { setAbout(true); setPalette(false); } },
      ]} />

      <Modal open={about} onClose={() => setAbout(false)} title="About AgentCockpit">
        <div className="space-y-3 text-sm leading-relaxed text-zinc-400">
          <div className="flex items-center gap-3"><Logo /><div><div className="font-semibold text-zinc-100">AgentCockpit v{overview?.version ?? "1.0.0"}</div><div className="text-xs">Mission control for AI coding agents</div></div></div>
          <p>Live cost &amp; token telemetry, runaway-loop alerts, non-destructive Git time-travel and an MCP security firewall for Claude Code, Codex CLI, Cursor, Aider and Ollama. Local-first — zero telemetry, zero runtime dependencies.</p>
          <div className="rounded-lg border border-cyan-400/20 bg-cyan-400/[0.05] p-3 text-[13px]">Created by <a className="font-semibold text-cyan-300 hover:underline" href="https://t.me/qyyur" target="_blank" rel="noreferrer">@qyyur</a> · Telegram <a className="text-cyan-300 hover:underline" href="https://t.me/qyyur" target="_blank" rel="noreferrer">t.me/qyyur</a></div>
          <div className="flex gap-2"><a className="btn" href={REPO} target="_blank" rel="noreferrer"><Icon name="github" className="h-3.5 w-3.5" />GitHub</a><a className="btn" href={REPO + "/issues"} target="_blank" rel="noreferrer">Report an issue</a></div>
        </div>
      </Modal>

      {/* Toasts */}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className={"card pointer-events-auto flex animate-slideIn items-start gap-3 p-3 " + (t.kind === "err" ? "border-rose-500/30" : t.kind === "ok" ? "border-emerald-500/25" : "border-amber-500/25")}>
            <Icon name={t.kind === "ok" ? "check" : t.kind === "err" ? "alert" : "info"} className={"mt-0.5 h-4 w-4 shrink-0 " + (t.kind === "ok" ? "text-emerald-300" : t.kind === "err" ? "text-rose-300" : "text-amber-300")} />
            <div className="min-w-0 flex-1"><div className="text-xs font-semibold text-zinc-100">{t.title}</div>{t.body && <div className="mt-0.5 line-clamp-2 text-[11px] text-zinc-400">{t.body}</div>}</div>
            <button onClick={() => dismiss(t.id)} className="text-zinc-600 hover:text-zinc-300"><Icon name="x" className="h-3.5 w-3.5" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

function Logo({ small }: { small?: boolean }) {
  const s = small ? 22 : 30;
  return (
    <svg width={s} height={s} viewBox="0 0 64 64" aria-label="AgentCockpit">
      <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#34d399" /><stop offset="1" stopColor="#22d3ee" /></linearGradient></defs>
      <rect width="64" height="64" rx="15" fill="#101217" stroke="rgba(255,255,255,.08)" />
      <path d="M32 11 53 32 32 53 11 32Z" fill="none" stroke="url(#lg)" strokeWidth="4" />
      <circle cx="32" cy="32" r="6.5" fill="url(#lg)" />
    </svg>
  );
}

function ModeBadge({ mode, ws }: { mode: string; ws: string }) {
  if (mode === "live") return <span className="chip border-emerald-400/30 bg-emerald-400/10 text-emerald-300"><span className={"h-1.5 w-1.5 rounded-full bg-emerald-400 " + (ws === "open" ? "animate-pulseDot" : "opacity-40")} />LIVE{ws !== "open" && " · reconnecting"}</span>;
  if (mode === "demo") return <span className="chip border-violet-400/30 bg-violet-400/10 text-violet-300"><span className="h-1.5 w-1.5 animate-pulseDot rounded-full bg-violet-400" />DEMO</span>;
  return <span className="chip border-white/10 text-zinc-400">connecting…</span>;
}

function Booting() {
  return <div className="flex h-[60vh] items-center justify-center"><div className="relative h-1 w-48 overflow-hidden rounded-full bg-white/5"><div className="absolute inset-y-0 w-1/2 animate-scan bg-gradient-to-r from-transparent via-cyan-400 to-transparent" /></div></div>;
}

function Palette({ open, onClose, go, actions }: { open: boolean; onClose: () => void; go: (v: View) => void; actions: { label: string; icon: IconName; run: () => void }[] }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const items = useMemo(() => {
    const all = [...NAV.map((n) => ({ label: n.label, hint: n.desc, icon: n.icon, run: () => go(n.id) })), ...actions.map((a) => ({ ...a, hint: "Action" }))];
    return all.filter((i) => i.label.toLowerCase().includes(q.toLowerCase()) || i.hint.toLowerCase().includes(q.toLowerCase()));
  }, [q, go, actions]);
  useEffect(() => { if (open) { setQ(""); setSel(0); } }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[14vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div className="card w-full max-w-xl animate-slideIn overflow-hidden" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-3">
          <Icon name="command" className="h-4 w-4 text-zinc-500" />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder="Jump to a view or run an action…" className="flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-600"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              if (e.key === "Enter") items[sel]?.run();
              if (e.key === "Escape") onClose();
            }} />
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.map((i, idx) => (
            <li key={i.label}><button onMouseEnter={() => setSel(idx)} onClick={i.run} className={"flex w-full items-center gap-3 rounded-md px-3 py-2 text-left " + (idx === sel ? "bg-white/[0.07]" : "")}>
              <Icon name={i.icon} className="h-4 w-4 text-zinc-400" /><span className="text-[13px] text-zinc-200">{i.label}</span><span className="ml-auto text-[11px] text-zinc-500">{i.hint}</span>
            </button></li>
          ))}
          {!items.length && <li className="px-3 py-6 text-center text-xs text-zinc-500">No matches</li>}
        </ul>
      </div>
    </div>
  );
}
