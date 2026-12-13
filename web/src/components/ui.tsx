import { useEffect, useState, type ReactNode } from "react";
import type { AgentKind, Severity } from "@core/types";
import { AGENT_LABEL } from "@core/types";
import { AGENT_COLOR, SEV } from "../lib/format";
import { Icon, type IconName } from "./icons";

export function Card({ title, icon, right, children, className = "", bodyClass = "p-4" }: { title?: ReactNode; icon?: IconName; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={"card " + className}>
      {title !== undefined && (
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-2.5">
          <h3 className="flex items-center gap-2 text-[12.5px] font-semibold tracking-tight text-zinc-200">{icon && <Icon name={icon} className="h-3.5 w-3.5 text-zinc-500" />}{title}</h3>
          {right}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

export function AgentBadge({ agent, compact }: { agent: AgentKind; compact?: boolean }) {
  const c = AGENT_COLOR[agent];
  return (
    <span className={"chip " + c.text + " " + c.bg + " " + c.ring}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.hex }} />
      {compact ? AGENT_LABEL[agent].split(" ")[0] : AGENT_LABEL[agent]}
    </span>
  );
}

export function SevBadge({ sev }: { sev: Severity }) {
  const s = SEV[sev];
  return <span className={"chip uppercase tracking-wider " + s.text + " " + s.bg + " " + s.ring}>{sev}</span>;
}

export function StatusDot({ status }: { status: "active" | "idle" | "error" }) {
  const cls = status === "active" ? "bg-emerald-400" : status === "error" ? "bg-rose-400" : "bg-zinc-600";
  return (
    <span className="relative inline-flex h-2 w-2">
      {status !== "idle" && <span className={"absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 " + cls} />}
      <span className={"relative inline-flex h-2 w-2 rounded-full " + cls} />
    </span>
  );
}

export function Bar({ value, max, color = "#34d399", className = "h-1.5" }: { value: number; max: number; color?: string; className?: string }) {
  const w = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));
  return (
    <div className={"w-full overflow-hidden rounded-full bg-white/[0.06] " + className}>
      <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: w + "%", background: color }} />
    </div>
  );
}

export function Modal({ open, onClose, title, children, width = "max-w-lg" }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div className={"card w-full animate-slideIn " + width} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal>
        <header className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button className="text-zinc-500 hover:text-zinc-200" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </header>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(text); } catch { /* insecure ctx */ } setOk(true); setTimeout(() => setOk(false), 1400); }}>
      <Icon name={ok ? "check" : "copy"} className="h-3.5 w-3.5" />{ok ? "Copied" : label}
    </button>
  );
}

export function Empty({ icon = "info", title, body, children }: { icon?: IconName; title: string; body?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <div className="rounded-full border border-white/10 bg-white/[0.03] p-3 text-zinc-500"><Icon name={icon} className="h-5 w-5" /></div>
      <div className="text-sm font-medium text-zinc-300">{title}</div>
      {body && <div className="max-w-sm text-xs leading-relaxed text-zinc-500">{body}</div>}
      {children}
    </div>
  );
}

/** Drag-and-drop + click-to-pick file zone; reads files as text locally. */
export function DropZone({ onFiles, accept, label, hint, compact }: { onFiles: (files: { name: string; text: string }[]) => void; accept?: string; label: string; hint?: string; compact?: boolean }) {
  const [over, setOver] = useState(false);
  const read = async (list: FileList | null) => {
    if (!list) return;
    const out: { name: string; text: string }[] = [];
    for (const f of Array.from(list)) out.push({ name: f.name, text: await f.text() });
    onFiles(out);
  };
  return (
    <label
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void read(e.dataTransfer.files); }}
      className={"group flex cursor-pointer items-center gap-3 rounded-lg border border-dashed px-4 transition " + (compact ? "py-2.5 " : "py-5 ") + (over ? "border-cyan-400/60 bg-cyan-400/[0.06]" : "border-white/10 hover:border-white/25 hover:bg-white/[0.02]")}
    >
      <input type="file" className="hidden" multiple accept={accept} onChange={(e) => { void read(e.target.files); e.target.value = ""; }} />
      <span className="rounded-md border border-white/10 bg-white/[0.03] p-2 text-zinc-400 group-hover:text-cyan-300"><Icon name="upload" className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block text-xs font-medium text-zinc-300">{label}</span>
        {hint && <span className="block truncate text-[11px] text-zinc-500">{hint}</span>}
      </span>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-md border border-white/10 bg-ink-950 p-0.5">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} className={"rounded px-2 py-1 text-[11px] font-medium transition " + (value === o.value ? "bg-white/[0.08] text-zinc-100" : "text-zinc-500 hover:text-zinc-300")}>{o.label}</button>
      ))}
    </div>
  );
}
