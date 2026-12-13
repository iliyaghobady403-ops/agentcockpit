/**
 * Minimal TOML reader sufficient for ~/.codex/config.toml (tables, dotted/quoted keys, strings,
 * numbers, booleans, arrays and inline tables). Not a full TOML implementation.
 */
export function parseToml(src: string): Record<string, any> {
  const root: Record<string, any> = {};
  let cur = root;
  const lines = src.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = stripComment(lines[i]).trim();
    if (!line) continue;
    const table = /^\[\[?\s*(.+?)\s*\]\]?$/.exec(line);
    if (table) { cur = ensurePath(root, splitKey(table[1])); continue; }
    const eq = findEq(line);
    if (eq < 0) continue;
    const keyPath = splitKey(line.slice(0, eq).trim());
    let valSrc = line.slice(eq + 1).trim();
    // multi-line arrays / inline tables
    while (!balanced(valSrc) && i + 1 < lines.length) valSrc += " " + stripComment(lines[++i]).trim();
    const target = ensurePath(cur, keyPath.slice(0, -1));
    target[keyPath[keyPath.length - 1]] = parseValue(valSrc);
  }
  return root;
}
function stripComment(l: string): string {
  let q: string | null = null;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) { if (c === "\\" && q === '"') i++; else if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === "#") return l.slice(0, i);
  }
  return l;
}
function findEq(l: string): number {
  let q: string | null = null;
  for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === "=") return i; }
  return -1;
}
function splitKey(k: string): string[] {
  const out: string[] = []; let buf = ""; let q: string | null = null;
  for (const c of k) {
    if (q) { if (c === q) q = null; else buf += c; }
    else if (c === '"' || c === "'") q = c;
    else if (c === ".") { out.push(buf.trim()); buf = ""; }
    else buf += c;
  }
  out.push(buf.trim());
  return out.filter((x) => x.length);
}
function ensurePath(o: Record<string, any>, path: string[]) {
  let cur = o;
  for (const p of path) { if (typeof cur[p] !== "object" || cur[p] === null) cur[p] = {}; cur = cur[p]; }
  return cur;
}
function balanced(s: string): boolean {
  let depth = 0; let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === "\\" && q === '"') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c; else if (c === "[" || c === "{") depth++; else if (c === "]" || c === "}") depth--;
  }
  return depth <= 0;
}
function parseValue(s: string): any {
  const p = { s, i: 0 };
  return readVal(p);
}
function ws(p: { s: string; i: number }) { while (p.i < p.s.length && /\s/.test(p.s[p.i])) p.i++; }
function readVal(p: { s: string; i: number }): any {
  ws(p);
  const c = p.s[p.i];
  if (c === '"' || c === "'") {
    const triple = p.s.startsWith(c.repeat(3), p.i);
    const q = triple ? c.repeat(3) : c; p.i += q.length;
    let out = "";
    while (p.i < p.s.length && !p.s.startsWith(q, p.i)) {
      if (c === '"' && p.s[p.i] === "\\") { const n = p.s[p.i + 1]; out += n === "n" ? "\n" : n === "t" ? "\t" : n; p.i += 2; }
      else out += p.s[p.i++];
    }
    p.i += q.length; return out;
  }
  if (c === "[") {
    p.i++; const arr: any[] = [];
    for (;;) { ws(p); if (p.s[p.i] === "]") { p.i++; break; } if (p.i >= p.s.length) break; arr.push(readVal(p)); ws(p); if (p.s[p.i] === ",") p.i++; }
    return arr;
  }
  if (c === "{") {
    p.i++; const obj: Record<string, any> = {};
    for (;;) {
      ws(p); if (p.s[p.i] === "}") { p.i++; break; } if (p.i >= p.s.length) break;
      let k = "";
      if (p.s[p.i] === '"' || p.s[p.i] === "'") k = readVal(p); else { while (p.i < p.s.length && !/[=\s]/.test(p.s[p.i])) k += p.s[p.i++]; }
      ws(p); if (p.s[p.i] === "=") p.i++;
      obj[k] = readVal(p); ws(p); if (p.s[p.i] === ",") p.i++;
    }
    return obj;
  }
  let tok = "";
  while (p.i < p.s.length && !/[,\]}]/.test(p.s[p.i])) tok += p.s[p.i++];
  tok = tok.trim();
  if (tok === "true") return true;
  if (tok === "false") return false;
  const n = Number(tok.replace(/_/g, ""));
  return Number.isFinite(n) && tok !== "" ? n : tok;
}
