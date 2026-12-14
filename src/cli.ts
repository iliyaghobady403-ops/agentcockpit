import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_LABEL, totalTokens, type McpAuditReport, type Severity } from "./core/types.js";
import { spendSince, startOfDay } from "./core/anomalies.js";
import { GitCheckpoints } from "./server/git-checkpoints.js";
import { auditLocal } from "./server/mcp-audit.js";
import { Cockpit, VERSION } from "./server/state.js";
import { createCockpitServer } from "./server/http-ws.js";

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string) => (s: string | number) => (tty ? "\x1b[" + code + "m" + s + "\x1b[0m" : String(s));
const bold = c("1"), dim = c("2"), red = c("31"), green = c("32"), yellow = c("33"), cyan = c("36"), magenta = c("35");
const sevColor: Record<Severity, (s: string) => string> = { critical: (s) => bold(red(s)), high: red, medium: yellow, low: cyan, info: dim };

interface Args { _: string[]; flags: Record<string, string | boolean> }
export function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) { out.flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const key = a.slice(2);
      if (key.startsWith("no-")) { out.flags[key.slice(3)] = false; continue; }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("-") && !["demo", "json", "help", "version"].includes(key)) { out.flags[key] = next; i++; }
      else out.flags[key] = true;
    } else if (a === "-h") out.flags.help = true;
    else if (a === "-v") out.flags.version = true;
    else if (a === "-p") { out.flags.port = argv[++i]; }
    else out._.push(a);
  }
  return out;
}

const HELP = [
  "",
  bold("  AgentCockpit") + dim(" v" + VERSION) + " — mission control for AI coding agents",
  "",
  "  " + bold("Usage"),
  "    agentcockpit [start] [--port 4173] [--host 127.0.0.1] [--repo <path>] [--demo] [--no-open] [--logs <path>]",
  "    agentcockpit checkpoint [--repo <path>] [--label \"before refactor\"]",
  "    agentcockpit checkpoints [--repo <path>] [--json]",
  "    agentcockpit rollback <id> [--repo <path>]",
  "    agentcockpit diff <id> [--working] [--repo <path>]",
  "    agentcockpit audit-mcp [--dir <path>] [--repo <path>] [--json]",
  "    agentcockpit status [--repo <path>] [--json]",
  "",
  "  " + dim("Created by @qyyur · https://t.me/qyyur · https://github.com/iliyaghobady403-ops/agentcockpit"),
  "",
].join("\n");

const money = (n: number) => "$" + n.toFixed(2);
const fmtTok = (n: number) => n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n);
const ago = (ts: number) => { const s = Math.round((Date.now() - ts) / 1000); return s < 60 ? s + "s ago" : s < 3600 ? Math.round(s / 60) + "m ago" : s < 86400 ? Math.round(s / 3600) + "h ago" : Math.round(s / 86400) + "d ago"; };

function openBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* headless */ }
}

export function printAudit(r: McpAuditReport) {
  const gradeCol = r.score >= 90 ? green : r.score >= 70 ? yellow : red;
  console.log("");
  console.log(bold("  MCP Security & Context Firewall") + dim("  ·  " + r.rulesChecked + " rules  ·  " + r.sources.length + " config files  ·  " + r.servers.length + " servers"));
  console.log("");
  console.log("  Health  " + gradeCol(bold(r.grade)) + "  " + gradeCol(r.score + "/100") + dim("   context tax ≈ " + fmtTok(r.totalContextTokens) + " tokens / request"));
  console.log("  " + (["critical", "high", "medium", "low", "info"] as Severity[]).map((s) => sevColor[s](s + " " + r.counts[s])).join(dim("  ·  ")));
  console.log("");
  if (!r.sources.length) console.log(dim("  No MCP config files found (looked in ~/.claude.json, ~/.cursor/mcp.json, ~/.codex/config.toml, Claude Desktop, .mcp.json)."));
  for (const s of r.sources) console.log(dim("  • ") + s.client.padEnd(15) + dim(s.path) + (s.error ? red("  parse error: " + s.error) : dim("  (" + s.servers + " servers)")));
  if (r.findings.length) console.log("");
  for (const f of r.findings) {
    console.log("  " + sevColor[f.severity](("[" + f.severity.toUpperCase() + "]").padEnd(11)) + bold(f.title) + (f.server ? dim("  " + f.server + " · " + f.client) : ""));
    console.log("             " + f.evidence);
    console.log("             " + green("fix: ") + f.fix);
  }
  if (!r.findings.length && r.servers.length) console.log(green("  ✓ No findings. Nice and tight."));
  console.log("");
}

async function cmdStart(a: Args) {
  const repo = resolve(String(a.flags.repo ?? process.cwd()));
  const demo = a.flags.demo === true;
  const cockpit = new Cockpit({ repo, demo, extraPaths: a.flags.logs ? String(a.flags.logs).split(",") : undefined });
  const srv = createCockpitServer(cockpit, { host: String(a.flags.host ?? process.env.AGENTCOCKPIT_HOST ?? "127.0.0.1"), port: Number(a.flags.port ?? process.env.PORT ?? 4173) });
  let info: { port: number; url: string };
  try { info = await srv.listen(); }
  catch (e: any) {
    if (e?.code === "EADDRINUSE") { console.error(red("  Port in use. Try --port 0 for a random free port.")); process.exit(1); }
    throw e;
  }
  cockpit.start();
  const url = info.url + (demo ? "?demo=1" : "");
  console.log("");
  console.log("  " + bold(cyan("◆ AgentCockpit")) + dim(" v" + VERSION) + (demo ? magenta("  [demo]") : green("  [live]")));
  console.log("  " + dim("Cockpit   ") + bold(url));
  console.log("  " + dim("Repo      ") + repo);
  console.log("  " + dim("API       ") + info.url + "api/overview" + dim("   ws: ") + info.url.replace("http", "ws") + "ws");
  if (!srv.staticDir) console.log("  " + yellow("UI bundle not found — run npm run build"));
  console.log("  " + dim("Created by @qyyur · t.me/qyyur") + "\n");
  if (a.flags.open !== false && !process.env.CI && !process.env.AGENTCOCKPIT_NO_OPEN) openBrowser(url);
  const shutdown = async () => { cockpit.stop(); await srv.close(); process.exit(0); };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function main(argv = process.argv.slice(2)) {
  const a = parseArgs(argv);
  if (a.flags.version) { console.log(VERSION); return; }
  const cmd = a._[0] ?? "start";
  if (a.flags.help || cmd === "help") { console.log(HELP); return; }
  const repo = resolve(String(a.flags.repo ?? process.cwd()));
  const json = a.flags.json === true;
  const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();
  if (a.flags.repo !== undefined && !isDir(repo)) throw new Error("--repo is not a directory: " + repo);
  if (typeof a.flags.dir === "string" && !isDir(resolve(a.flags.dir))) throw new Error("--dir is not a directory: " + resolve(a.flags.dir));
  switch (cmd) {
    case "start": case "serve": case "ui": return cmdStart(a);
    case "checkpoint": case "snapshot": {
      const g = new GitCheckpoints(repo);
      const cp = await g.create({ label: typeof a.flags.label === "string" ? a.flags.label : undefined, agent: typeof a.flags.agent === "string" ? a.flags.agent : "cli" });
      if (json) return console.log(JSON.stringify(cp, null, 2));
      console.log(green("✓ checkpoint ") + bold(cp.id) + dim("  " + cp.label + "  +" + cp.additions + "/-" + cp.deletions + " in " + cp.files.length + " files"));
      console.log(dim("  restore with: agentcockpit rollback " + cp.id));
      return;
    }
    case "checkpoints": case "list": case "log": {
      const list = await new GitCheckpoints(repo).list();
      if (json) return console.log(JSON.stringify(list, null, 2));
      if (!list.length) return console.log(dim("No checkpoints yet. Create one with: agentcockpit checkpoint --label \"...\""));
      for (const cp of list) console.log((cp.safety ? yellow("⛑ ") : cyan("● ")) + bold(cp.id) + "  " + cp.label.padEnd(42).slice(0, 42) + " " + green("+" + cp.additions) + " " + red("-" + cp.deletions) + dim("  " + cp.files.length + " files · " + ago(cp.createdAt)));
      return;
    }
    case "rollback": case "restore": {
      const id = a._[1];
      if (!id) throw new Error("usage: agentcockpit rollback <id>");
      const r = await new GitCheckpoints(repo).rollback(id);
      if (json) return console.log(JSON.stringify({ restored: r.restored.id, safety: r.safety.id, changed: r.changed, removed: r.removed }, null, 2));
      console.log(green("✓ restored ") + bold(id) + dim("  (" + r.changed + " files changed, " + r.removed.length + " removed)"));
      console.log(yellow("⛑ safety checkpoint ") + bold(r.safety.id) + dim("  — undo with: agentcockpit rollback " + r.safety.id));
      return;
    }
    case "diff": {
      const id = a._[1];
      if (!id) throw new Error("usage: agentcockpit diff <id> [--working]");
      const d = await new GitCheckpoints(repo).diff(id, a.flags.working ? "working" : "parent");
      process.stdout.write(json ? JSON.stringify(d, null, 2) + "\n" : d.diff.split("\n").map((l) => l.startsWith("+") && !l.startsWith("+++") ? green(l) : l.startsWith("-") && !l.startsWith("---") ? red(l) : l.startsWith("@@") ? cyan(l) : l).join("\n"));
      return;
    }
    case "audit-mcp": case "audit": case "mcp": {
      const r = await auditLocal({ dir: typeof a.flags.dir === "string" ? resolve(a.flags.dir) : undefined, repo });
      if (json) console.log(JSON.stringify(r, (k, v) => (k === "raw" ? undefined : v), 2)); else printAudit(r);
      if (a.flags["fail-on"]) {
        const order: Severity[] = ["critical", "high", "medium", "low", "info"];
        const lim = order.indexOf(String(a.flags["fail-on"]) as Severity);
        if (lim >= 0 && r.findings.some((f) => order.indexOf(f.severity) <= lim)) process.exitCode = 2;
      }
      return;
    }
    case "status": {
      const cockpit = new Cockpit({ repo, ollama: true });
      await cockpit.refresh();
      const o = await cockpit.overview();
      if (json) return console.log(JSON.stringify({ ...o, sessions: o.sessions.map((s) => ({ ...s, turns: undefined })) }, (k, v) => (k === "raw" ? undefined : v), 2));
      const today = spendSince(cockpit.sessions(), startOfDay(Date.now()));
      console.log("");
      console.log("  " + bold(cyan("◆ AgentCockpit status")) + dim("  " + o.repo.path + (o.repo.branch ? " (" + o.repo.branch + ")" : "")));
      console.log("");
      const active = o.sessions.filter((s) => s.status !== "idle");
      console.log("  " + dim("Active agents   ") + bold(String(active.length)) + dim(" / " + o.sessions.length + " sessions"));
      console.log("  " + dim("Today's spend   ") + bold(money(today.usd)) + dim(" of " + money(o.budget.dailyUsd) + " · " + fmtTok(today.tokens) + " tokens"));
      console.log("  " + dim("Checkpoints     ") + bold(String(o.checkpoints.length)) + (o.repo.isGit ? "" : dim(" (not a git repo)")));
      console.log("  " + dim("MCP health      ") + bold(o.mcp.grade) + dim(" " + o.mcp.score + "/100 · " + o.mcp.servers.length + " servers"));
      if (o.unpricedModels?.length) {
        const names = o.unpricedModels.map((u) => u.model + " (" + fmtTok(u.tokens) + " tok)").join(", ");
        console.log("  " + yellow("! Unpriced      ") + names);
        console.log("    " + dim("No price row matches these models, so their cost is counted as $0. Add prices in Budget & Reports or ~/.agentcockpit/config.json."));
      }
      console.log("  " + dim("Ollama          ") + (o.ollama.up ? green("up") + dim(" · " + o.ollama.models.length + " loaded") : dim("not running")));
      console.log("");
      for (const s of o.sessions.slice(0, 12)) {
        const st = s.status === "active" ? green("●") : s.status === "error" ? red("●") : dim("○");
        console.log("  " + st + " " + AGENT_LABEL[s.agent].padEnd(12) + " " + s.title.slice(0, 44).padEnd(44) + " " + dim((s.model || "-").slice(0, 26).padEnd(26)) + " " + money(s.costUsd).padStart(8) + dim("  " + fmtTok(totalTokens(s.tokens)).padStart(7) + "  " + ago(s.updatedAt)));
      }
      if (o.alerts.length) console.log("");
      for (const al of o.alerts) console.log("  " + sevColor[al.severity]("▲ " + al.title) + dim("  " + al.detail));
      console.log("");
      return;
    }
    default:
      console.error(red("✗ ") + "Unknown command: " + cmd);
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((e) => { console.error(red("✗ ") + (e?.message ?? e)); process.exit(1); });
