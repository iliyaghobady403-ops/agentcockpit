import type { AgentKind, Severity } from "@core/types";

export const usd = (n: number, digits?: number) => {
  const d = digits ?? (Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 2 : Math.abs(n) >= 1 ? 2 : 3);
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
};
export const tok = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? (n / 1e3).toFixed(1) + "k" : n >= 1e3 ? (n / 1e3).toFixed(2) + "k" : String(Math.round(n));
export const pct = (n: number) => Math.round(n * 100) + "%";
export const ago = (ts: number, now = Date.now()) => {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return s + "s ago";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
};
export const clock = (ts: number) => new Date(ts).toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const AGENT_COLOR: Record<AgentKind, { hex: string; text: string; bg: string; ring: string }> = {
  "claude-code": { hex: "#f59e0b", text: "text-amber-300", bg: "bg-amber-400/10", ring: "border-amber-400/30" },
  codex: { hex: "#22d3ee", text: "text-cyan-300", bg: "bg-cyan-400/10", ring: "border-cyan-400/30" },
  cursor: { hex: "#a78bfa", text: "text-violet-300", bg: "bg-violet-400/10", ring: "border-violet-400/30" },
  aider: { hex: "#34d399", text: "text-emerald-300", bg: "bg-emerald-400/10", ring: "border-emerald-400/30" },
  ollama: { hex: "#94a3b8", text: "text-slate-300", bg: "bg-slate-400/10", ring: "border-slate-400/30" },
  generic: { hex: "#f472b6", text: "text-pink-300", bg: "bg-pink-400/10", ring: "border-pink-400/30" },
};

export const SEV: Record<Severity, { text: string; bg: string; ring: string; dot: string }> = {
  critical: { text: "text-rose-300", bg: "bg-rose-500/10", ring: "border-rose-500/40", dot: "bg-rose-400" },
  high: { text: "text-orange-300", bg: "bg-orange-500/10", ring: "border-orange-500/30", dot: "bg-orange-400" },
  medium: { text: "text-amber-300", bg: "bg-amber-500/10", ring: "border-amber-500/30", dot: "bg-amber-400" },
  low: { text: "text-cyan-300", bg: "bg-cyan-500/10", ring: "border-cyan-500/30", dot: "bg-cyan-400" },
  info: { text: "text-zinc-400", bg: "bg-zinc-500/10", ring: "border-zinc-500/30", dot: "bg-zinc-500" },
};

export function download(name: string, content: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
