import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { auditText } from "@core/mcp-audit";
import { parseAny } from "@core/parsers";
import type { BudgetConfig, Checkpoint, CheckpointFile, McpAuditReport, Overview, PriceRow, Session } from "@core/types";
import { DemoSim } from "../demo/sim";

export type Mode = "connecting" | "live" | "demo";
export interface Toast { id: number; kind: "ok" | "warn" | "err" | "info"; title: string; body?: string }
export interface DiffResult { diff: string; files: CheckpointFile[]; truncated: boolean }

interface Store {
  mode: Mode;
  overview: Overview | null;
  paused: boolean;
  setPaused: (p: boolean) => void;
  wsState: "open" | "closed" | "n/a";
  snapshot: (label: string) => Promise<Checkpoint | null>;
  rollback: (id: string) => Promise<void>;
  diff: (id: string, against: "parent" | "working") => Promise<DiffResult>;
  ingest: (text: string, filename: string) => Promise<Session | null>;
  auditCustom: (text: string, filename: string) => Promise<McpAuditReport>;
  updateBudget: (patch: Partial<BudgetConfig> & { pricing?: Partial<PriceRow>[] }) => Promise<void>;
  toasts: Toast[];
  toast: (t: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
  focus: { checkpointId?: string; sessionId?: string };
  setFocus: (f: { checkpointId?: string; sessionId?: string }) => void;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => { const s = useContext(Ctx); if (!s) throw new Error("no store"); return s; };

const BASE = import.meta.env.BASE_URL.endsWith("/") ? import.meta.env.BASE_URL : import.meta.env.BASE_URL + "/";
const apiUrl = (p: string) => new URL(BASE + p.replace(/^\//, ""), location.href).toString();

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(apiUrl(path), { ...init, headers: { "content-type": "application/json", "x-agentcockpit": "1", ...(init.headers ?? {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as any).error ?? r.statusText);
  return j as T;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>("connecting");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [paused, setPaused] = useState(false);
  const [wsState, setWs] = useState<"open" | "closed" | "n/a">("n/a");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [focus, setFocus] = useState<{ checkpointId?: string; sessionId?: string }>({});
  const sim = useRef<DemoSim | null>(null);
  const ingested = useRef<Session[]>([]);
  const seenAlerts = useRef<Set<string>>(new Set());
  const quiet = useMemo(() => new URLSearchParams(location.search).has("quiet"), []);

  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 5200);
  }, []);
  const dismiss = useCallback((id: number) => setToasts((x) => x.filter((y) => y.id !== id)), []);

  const demoOverview = useCallback(() => {
    const s = sim.current!;
    const o = s.overview();
    if (ingested.current.length) o.sessions = [...ingested.current, ...o.sessions];
    return o;
  }, []);

  // mode detection
  useEffect(() => {
    let cancelled = false;
    // static hosts (GitHub Pages) have no daemon: skip the probe so the console stays clean
    const forceDemo = new URLSearchParams(location.search).has("demo") || /\.github\.io$/.test(location.hostname);
    (async () => {
      let live = false;
      if (!forceDemo) {
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 1500);
          const r = await fetch(apiUrl("api/health"), { signal: ctrl.signal });
          clearTimeout(t);
          const j = r.ok ? await r.json() : null;
          live = !!j && j.name === "agentcockpit" && j.mode !== "demo";
        } catch { live = false; }
      }
      if (cancelled) return;
      if (live) {
        setMode("live");
        try { setOverview(await api<Overview>("api/overview")); } catch { /* ws will fill */ }
      } else {
        sim.current = new DemoSim();
        setMode("demo");
        setOverview(demoOverview());
      }
    })();
    return () => { cancelled = true; };
  }, [demoOverview]);

  // live websocket
  useEffect(() => {
    if (mode !== "live") return;
    let ws: WebSocket | null = null;
    let retry: number | undefined;
    let closed = false;
    const connect = () => {
      const u = new URL(apiUrl("ws")); u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(u);
      ws.onopen = () => setWs("open");
      ws.onclose = () => { setWs("closed"); if (!closed) retry = window.setTimeout(connect, 1500); };
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.type === "overview") setOverview(m.data);
          else if (m.type === "alert") toast({ kind: m.data.severity === "critical" || m.data.severity === "high" ? "err" : "warn", title: m.data.title, body: m.data.detail });
          else if (m.type === "checkpoint") toast({ kind: "ok", title: "Checkpoint " + m.data.id, body: m.data.label });
        } catch { /* ignore */ }
      };
    };
    connect();
    const poll = window.setInterval(async () => { if (ws?.readyState !== 1) { try { setOverview(await api<Overview>("api/overview")); } catch { /* daemon down */ } } }, 5000);
    return () => { closed = true; clearTimeout(retry); clearInterval(poll); ws?.close(); };
  }, [mode, toast]);

  // demo ticking
  useEffect(() => {
    if (mode !== "demo" || paused) return;
    const t = window.setInterval(() => {
      sim.current!.tick();
      const o = demoOverview();
      for (const a of o.alerts) {
        if (!seenAlerts.current.has(a.id)) {
          seenAlerts.current.add(a.id);
          if (a.kind === "loop" && !quiet) toast({ kind: "err", title: a.title, body: a.detail });
        }
      }
      setOverview(o);
    }, 1000);
    return () => clearInterval(t);
  }, [mode, paused, demoOverview, toast, quiet]);

  const snapshot = useCallback(async (label: string) => {
    try {
      if (mode === "live") { const cp = await api<Checkpoint>("api/checkpoints", { method: "POST", body: JSON.stringify({ label, agent: "cockpit-ui" }) }); setOverview(await api<Overview>("api/overview")); return cp; }
      const cp = sim.current!.snapshot(label); setOverview(demoOverview());
      toast({ kind: "ok", title: "Checkpoint " + cp.id, body: cp.label + " · +" + cp.additions + "/-" + cp.deletions });
      return cp;
    } catch (e) { toast({ kind: "err", title: "Snapshot failed", body: (e as Error).message }); return null; }
  }, [mode, demoOverview, toast]);

  const rollback = useCallback(async (id: string) => {
    try {
      if (mode === "live") {
        const r = await api<{ safety: Checkpoint; changed: number }>("api/checkpoints/rollback", { method: "POST", body: JSON.stringify({ id }) });
        toast({ kind: "ok", title: "Restored " + id, body: r.changed + " files restored · safety snapshot " + r.safety.id });
        setOverview(await api<Overview>("api/overview"));
      } else {
        const r = sim.current!.rollback(id); setOverview(demoOverview());
        toast({ kind: "ok", title: "Restored " + id, body: "Safety snapshot " + r.safety.id + " saved first — nothing lost." });
      }
    } catch (e) { toast({ kind: "err", title: "Rollback failed", body: (e as Error).message }); }
  }, [mode, demoOverview, toast]);

  const diff = useCallback(async (id: string, against: "parent" | "working"): Promise<DiffResult> => {
    if (mode === "live") return api<DiffResult>("api/checkpoints/" + encodeURIComponent(id) + "/diff?against=" + against);
    return sim.current!.diff(id, against);
  }, [mode]);

  const ingest = useCallback(async (text: string, filename: string) => {
    try {
      if (mode === "live") {
        const r = await api<{ session: Session }>("api/ingest", { method: "POST", body: JSON.stringify({ content: text, filename }) });
        setOverview(await api<Overview>("api/overview"));
        toast({ kind: "ok", title: "Imported " + filename, body: r.session.turns.length + " events parsed" });
        return r.session;
      }
      const s = parseAny(text, { filename, source: "drop:" + filename, pricing: sim.current!.pricing });
      if (!s) throw new Error("Unrecognized format — expected Claude Code, Codex, Aider or OpenAI-style JSONL");
      s.id = "import-" + s.id;
      ingested.current = [s, ...ingested.current.filter((x) => x.id !== s.id)];
      setOverview(demoOverview());
      toast({ kind: "ok", title: "Parsed " + filename + " locally", body: s.turns.length + " events · never left your browser" });
      return s;
    } catch (e) { toast({ kind: "err", title: "Import failed", body: (e as Error).message }); return null; }
  }, [mode, demoOverview, toast]);

  const auditCustom = useCallback(async (text: string, filename: string) => {
    if (mode === "live") return api<McpAuditReport>("api/mcp-audit/parse", { method: "POST", body: JSON.stringify({ content: text, filename }) });
    return auditText(text, filename, "custom");
  }, [mode]);

  const updateBudget = useCallback(async (patch: Partial<BudgetConfig> & { pricing?: Partial<PriceRow>[] }) => {
    if (mode === "live") { await api("api/budget", { method: "PUT", body: JSON.stringify(patch) }); setOverview(await api<Overview>("api/overview")); return; }
    const s = sim.current!;
    const { pricing, ...b } = patch;
    s.budget = { ...s.budget, ...b };
    if (pricing) {
      const byId = new Map(s.overridesList.map((p) => [p.id, p]));
      for (const p of pricing) byId.set(p.id, { ...(byId.get(p.id) ?? {}), ...p });
      s.setPricingOverrides([...byId.values()]);
    }
    setOverview(demoOverview());
  }, [mode, demoOverview]);

  const value = useMemo<Store>(() => ({ mode, overview, paused, setPaused, wsState, snapshot, rollback, diff, ingest, auditCustom, updateBudget, toasts, toast, dismiss, focus, setFocus }),
    [mode, overview, paused, wsState, snapshot, rollback, diff, ingest, auditCustom, updateBudget, toasts, toast, dismiss, focus]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
