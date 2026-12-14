import { useEffect, useState } from "react";
import type { Checkpoint } from "@core/types";
import { DiffView } from "../components/DiffView";
import { Icon } from "../components/icons";
import { Card, Empty, Modal, Segmented } from "../components/ui";
import { useStore, type DiffResult } from "../lib/store";
import { ago, clock } from "../lib/format";

const STATUS: Record<string, string> = { A: "text-emerald-300 border-emerald-400/30", M: "text-amber-300 border-amber-400/30", D: "text-rose-300 border-rose-400/30" };

export function TimeTravel() {
  const { overview: o, focus, setFocus, snapshot, rollback, diff } = useStore();
  const [sel, setSel] = useState<string | undefined>(focus.checkpointId);
  const [against, setAgainst] = useState<"parent" | "working">("parent");
  const [d, setD] = useState<DiffResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [snapOpen, setSnapOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [confirm, setConfirm] = useState<Checkpoint | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (focus.checkpointId) { setSel(focus.checkpointId); setFocus({}); } }, [focus.checkpointId, setFocus]);
  const cps = o?.checkpoints ?? [];
  const cur = cps.find((c) => c.id === sel) ?? cps[0];
  useEffect(() => {
    if (!cur) { setD(null); return; }
    let live = true;
    setLoading(true);
    diff(cur.id, against).then((r) => { if (live) setD(r); }).catch(() => live && setD({ diff: "", files: [], truncated: false })).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [cur?.id, against, diff, cps.length]);
  if (!o) return null;

  if (!o.repo.isGit) return <Card><Empty icon="git" title="Not a git repository" body={<>Start AgentCockpit inside a repo or pass <code className="font-mono">--repo &lt;path&gt;</code> to enable time-travel checkpoints.</>} /></Card>;

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-4 p-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100"><Icon name="history" className="h-4 w-4 text-emerald-300" />Non-destructive Git time-travel</div>
          <p className="mt-1 text-[12px] leading-relaxed text-zinc-500">Snapshots capture tracked <b className="text-zinc-300">and untracked</b> files into <code className="font-mono text-zinc-400">refs/agentcockpit/checkpoints/*</code> via a temporary index — your branch, index and stash are never touched. Every rollback saves a safety snapshot first.</p>
        </div>
        <button className="btn-primary" onClick={() => { setLabel(""); setSnapOpen(true); }}><Icon name="camera" className="h-3.5 w-3.5" />Snapshot now</button>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <Card title={"Timeline · " + cps.length + " checkpoints"} icon="git" bodyClass="p-2">
          {!cps.length && <Empty icon="camera" title="No checkpoints yet" body="Take your first snapshot before letting an agent loose." />}
          <ol className="relative max-h-[640px] overflow-y-auto pl-2">
            {cps.map((c, i) => (
              <li key={c.id} className="relative pl-6">
                <span className="absolute left-[11px] top-0 h-full w-px bg-white/[0.07]" style={{ top: i === 0 ? 18 : 0 }} />
                <span className={"absolute left-[6px] top-[15px] h-[11px] w-[11px] rounded-full border-2 " + (c.safety ? "border-amber-400 bg-amber-400/20" : cur?.id === c.id ? "border-emerald-400 bg-emerald-400/30" : "border-zinc-600 bg-ink-900")} />
                <button onClick={() => setSel(c.id)} className={"my-0.5 w-full rounded-lg px-3 py-2.5 text-left transition " + (cur?.id === c.id ? "bg-white/[0.06] shadow-[inset_0_0_0_1px_rgba(255,255,255,.07)]" : "hover:bg-white/[0.03]")}>
                  <div className="flex items-center gap-2"><span className="line-clamp-1 text-[12.5px] font-medium text-zinc-200">{c.safety && "⛑ "}{c.label}</span></div>
                  <div className="mt-1 flex items-center gap-2 font-mono text-[10.5px] text-zinc-500">
                    <span>{c.id.slice(0, 16)}</span><span>·</span><span>{c.agent}</span>
                    <span className="ml-auto text-emerald-400">+{c.additions}</span><span className="text-rose-400">-{c.deletions}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-zinc-600">{clock(c.createdAt)} · {ago(c.createdAt)} · {c.files.length} files</div>
                </button>
              </li>
            ))}
          </ol>
        </Card>

        {cur ? (
          <div className="min-w-0 space-y-4">
            <Card bodyClass="p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {cur.safety && <span className="chip border-amber-400/30 bg-amber-400/10 text-amber-300">safety snapshot</span>}
                    <span className="chip border-white/10 font-mono text-zinc-400">{cur.commit.slice(0, 10)}</span>
                    {cur.branch && <span className="chip border-white/10 font-mono text-zinc-400">{cur.branch}</span>}
                    <span className="chip border-white/10 text-zinc-400">by {cur.agent}</span>
                  </div>
                  <h2 className="mt-2 text-base font-semibold tracking-tight text-zinc-50">{cur.label}</h2>
                  <div className="mt-0.5 font-mono text-[11px] text-zinc-500">{new Date(cur.createdAt).toLocaleString()} · {cur.ref}</div>
                </div>
                <button className="btn-danger" onClick={() => setConfirm(cur)}><Icon name="undo" className="h-3.5 w-3.5" />Rollback to checkpoint</button>
              </div>
              <div className="mt-4 flex flex-wrap gap-1.5">
                {(d?.files ?? cur.files).slice(0, 40).map((f) => (
                  <span key={f.path} className="chip border-white/10 font-mono text-zinc-300"><span className={"rounded border px-1 text-[9.5px] " + (STATUS[f.status[0]] ?? STATUS.M)}>{f.status[0]}</span>{f.path}<span className="text-emerald-400">+{f.additions}</span><span className="text-rose-400">-{f.deletions}</span></span>
                ))}
              </div>
            </Card>
            <Card title="Unified diff" icon="file" right={<Segmented value={against} onChange={setAgainst} options={[{ value: "parent", label: "Changes in snapshot" }, { value: "working", label: "Snapshot → working tree" }]} />}>
              {loading && !d ? <div className="py-10 text-center text-xs text-zinc-500">Loading diff…</div> : <DiffView diff={d?.diff ?? ""} emptyText={against === "working" ? "Working tree is identical to this checkpoint." : "No changes in this snapshot."} />}
              {d?.truncated && <div className="mt-2 text-[11px] text-amber-300">Diff truncated for display — use <code className="font-mono">agentcockpit diff {cur.id}</code> for the full patch.</div>}
            </Card>
          </div>
        ) : <Card><Empty icon="history" title="Select a checkpoint" /></Card>}
      </div>

      <Modal open={snapOpen} onClose={() => setSnapOpen(false)} title="Snapshot working tree">
        <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); const cp = await snapshot(label || "Manual snapshot"); setBusy(false); setSnapOpen(false); if (cp) setSel(cp.id); }} className="space-y-3">
          <label className="block"><span className="label">Label</span><input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. before letting Codex refactor billing" className="input mt-1.5 w-full" /></label>
          <p className="text-[11.5px] text-zinc-500">Captures all tracked and untracked (non-ignored) files. Nothing about your branch, index or stash changes.</p>
          <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={() => setSnapOpen(false)}>Cancel</button><button disabled={busy} className="btn-primary"><Icon name="camera" className="h-3.5 w-3.5" />{busy ? "Snapshotting…" : "Create checkpoint"}</button></div>
        </form>
      </Modal>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} title="Rollback working tree?">
        {confirm && (
          <div className="space-y-3 text-[12.5px] text-zinc-400">
            <p>Restore every file to <b className="text-zinc-100">{confirm.label}</b> <span className="font-mono text-zinc-500">({confirm.id})</span>.</p>
            <div className="rounded-lg border border-amber-400/25 bg-amber-400/[0.06] p-3 text-[12px] text-amber-200">⛑ A <b>pre-rollback-safety</b> checkpoint of your current state is saved first — you can undo this rollback at any time.</div>
            <p className="text-[11.5px]">Files created after the checkpoint are removed; ignored files (node_modules, .env…) are never touched. HEAD and branches stay put.</p>
            <div className="flex justify-end gap-2"><button className="btn" onClick={() => setConfirm(null)}>Cancel</button><button disabled={busy} className="btn-danger" onClick={async () => { setBusy(true); await rollback(confirm.id); setBusy(false); setConfirm(null); }}><Icon name="undo" className="h-3.5 w-3.5" />{busy ? "Restoring…" : "Rollback now"}</button></div>
          </div>
        )}
      </Modal>
    </div>
  );
}
