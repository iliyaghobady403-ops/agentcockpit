import type { JSX as ReactJSX } from "react";
import { useMemo, useState } from "react";

type Line = { kind: "add" | "del" | "ctx" | "hunk" | "meta"; text: string; oldNo?: number; newNo?: number };
interface FileDiff { path: string; lines: Line[]; add: number; del: number }

export function parseUnified(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let cur: FileDiff | null = null;
  let o = 0, n = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git")) {
      const m = / b\/(.+)$/.exec(raw);
      cur = { path: m ? m[1] : raw, lines: [], add: 0, del: 0 };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (raw.startsWith("+++") || raw.startsWith("---") || raw.startsWith("index ") || raw.startsWith("new file") || raw.startsWith("deleted file") || raw.startsWith("similarity") || raw.startsWith("Binary")) {
      if (raw.startsWith("Binary")) cur.lines.push({ kind: "meta", text: raw });
      continue;
    }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (h) { o = Number(h[1]); n = Number(h[2]); cur.lines.push({ kind: "hunk", text: raw }); continue; }
    if (raw.startsWith("+")) { cur.lines.push({ kind: "add", text: raw.slice(1), newNo: n++ }); cur.add++; }
    else if (raw.startsWith("-")) { cur.lines.push({ kind: "del", text: raw.slice(1), oldNo: o++ }); cur.del++; }
    else if (raw.startsWith("\\")) cur.lines.push({ kind: "meta", text: raw });
    else if (raw.length || cur.lines.length) cur.lines.push({ kind: "ctx", text: raw.slice(1), oldNo: o++, newNo: n++ });
  }
  return files;
}

const KW = /\b(import|export|from|const|let|var|function|return|if|else|for|while|await|async|new|class|interface|type|def|class|throw|try|catch|CREATE|TABLE|INDEX|ON|WHERE|NOT|NULL|DEFAULT|PRIMARY|KEY|REFERENCES|CHECK|true|false|null|undefined|None|True|False)\b/g;

function highlight(text: string) {
  const parts: (string | ReactJSX.Element)[] = [];
  const re = /("[^"]*"|'[^']*'|\/\/.*$|#.*$|--.*$|\b\d+(?:\.\d+)?\b)/g;
  let last = 0; let m: RegExpExecArray | null; let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(...kw(text.slice(last, m.index), k++));
    const tokn = m[0];
    const cls = /^["']/.test(tokn) ? "text-emerald-300/90" : /^(\/\/|#|--)/.test(tokn) ? "text-zinc-500 italic" : "text-amber-300/90";
    parts.push(<span key={"t" + k++} className={cls}>{tokn}</span>);
    last = m.index + tokn.length;
  }
  if (last < text.length) parts.push(...kw(text.slice(last), k++));
  return parts;
}
function kw(s: string, k: number) {
  const out: (string | ReactJSX.Element)[] = [];
  let last = 0; let m: RegExpExecArray | null; let i = 0;
  KW.lastIndex = 0;
  while ((m = KW.exec(s))) { if (m.index > last) out.push(s.slice(last, m.index)); out.push(<span key={k + "-" + i++} className="text-violet-300">{m[0]}</span>); last = m.index + m[0].length; }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

export function DiffView({ diff, emptyText = "No changes" }: { diff: string; emptyText?: string }) {
  const files = useMemo(() => parseUnified(diff), [diff]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  if (!files.length) return <div className="px-4 py-10 text-center text-xs text-zinc-500">{emptyText}</div>;
  return (
    <div className="space-y-3">
      {files.map((f) => (
        <div key={f.path} className="overflow-hidden rounded-lg border border-white/[0.07] bg-ink-950">
          <button onClick={() => setCollapsed((c) => { const n = new Set(c); n.has(f.path) ? n.delete(f.path) : n.add(f.path); return n; })} className="flex w-full items-center gap-2 border-b border-white/[0.06] bg-white/[0.02] px-3 py-2 text-left">
            <span className="truncate font-mono text-[11.5px] text-zinc-200">{f.path}</span>
            <span className="ml-auto font-mono text-[11px] text-emerald-400">+{f.add}</span><span className="font-mono text-[11px] text-rose-400">-{f.del}</span>
          </button>
          {!collapsed.has(f.path) && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-[11.5px] leading-[1.6]">
                <tbody>
                  {f.lines.map((l, i) => l.kind === "hunk" ? (
                    <tr key={i}><td colSpan={3} className="bg-cyan-400/[0.05] px-3 py-0.5 text-[10.5px] text-cyan-300/70">{l.text}</td></tr>
                  ) : (
                    <tr key={i} className={l.kind === "add" ? "bg-emerald-400/[0.07]" : l.kind === "del" ? "bg-rose-500/[0.08]" : ""}>
                      <td className="w-10 select-none border-r border-white/[0.04] px-2 text-right text-[10px] text-zinc-600">{l.oldNo ?? ""}</td>
                      <td className="w-10 select-none border-r border-white/[0.04] px-2 text-right text-[10px] text-zinc-600">{l.newNo ?? ""}</td>
                      <td className="whitespace-pre px-3 text-zinc-300"><span className={"mr-2 select-none " + (l.kind === "add" ? "text-emerald-400" : l.kind === "del" ? "text-rose-400" : "text-zinc-700")}>{l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}</span>{highlight(l.text)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
