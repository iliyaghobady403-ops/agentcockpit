import { parseToml } from "./toml.js";
import type { McpAuditReport, McpFinding, McpServer, Severity } from "./types.js";

/**
 * MCP Security & Context Firewall Auditor — pure analysis over config file contents.
 * The daemon feeds it real files from disk; the browser feeds it pasted / dropped files.
 */
export interface McpSource { client: string; path: string; content: string }

export const RULES: { id: string; title: string; severity: Severity }[] = [
  { id: "hardcoded-secret", title: "Hardcoded secret in MCP config", severity: "critical" },
  { id: "secret-in-url", title: "Credential embedded in server URL", severity: "high" },
  { id: "shell-exec", title: "Server launched through a shell interpreter", severity: "high" },
  { id: "pipe-to-shell", title: "curl/wget piped into a shell", severity: "critical" },
  { id: "inline-code", title: "Inline code execution (node -e / python -c)", severity: "high" },
  { id: "sudo", title: "Server runs with sudo / elevated privileges", severity: "critical" },
  { id: "unpinned-package", title: "Unpinned remote package (supply-chain risk)", severity: "medium" },
  { id: "auto-install", title: "Silent auto-install of remote code (npx -y)", severity: "low" },
  { id: "plaintext-http", title: "Plaintext http:// remote endpoint", severity: "high" },
  { id: "broad-fs-root", title: "Overly broad filesystem root", severity: "high" },
  { id: "docker-privileged", title: "Privileged / host-mounted Docker server", severity: "high" },
  { id: "tls-disabled", title: "TLS verification disabled", severity: "high" },
  { id: "wildcard-permission", title: "Wildcard auto-approve / trust-all permissions", severity: "high" },
  { id: "tmp-binary", title: "Executable launched from a temp / world-writable path", severity: "medium" },
  { id: "remote-no-auth", title: "Remote server without an auth header", severity: "low" },
  { id: "missing-timeout", title: "No startup/tool timeout configured", severity: "info" },
  { id: "duplicate-server", title: "Same server defined in multiple agent configs", severity: "low" },
  { id: "context-bloat", title: "Large tool schema context tax", severity: "medium" },
  { id: "total-context-tax", title: "Total MCP context tax is high", severity: "medium" },
  { id: "parse-error", title: "Config could not be parsed", severity: "info" },
];

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\bsk-ant-[A-Za-z0-9_\-]{16,}/, "Anthropic API key"],
  [/\bsk-(?:proj-)?[A-Za-z0-9_\-]{20,}/, "OpenAI-style secret key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}/, "GitHub fine-grained token"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/\bAIza[0-9A-Za-z_\-]{30,}/, "Google API key"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key id"],
  [/\bglpat-[A-Za-z0-9_\-]{20,}/, "GitLab token"],
  [/\bsk_live_[A-Za-z0-9]{20,}/, "Stripe live key"],
  [/\bnpm_[A-Za-z0-9]{30,}/, "npm token"],
  [/\bhf_[A-Za-z0-9]{30,}/, "Hugging Face token"],
  [/\bBearer\s+[A-Za-z0-9._\-]{16,}/, "Bearer token"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "Private key"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "JWT"],
];
const SECRET_KEY_NAME = /(api[_-]?key|token|secret|password|passwd|auth|credential|private[_-]?key)/i;
const isSecretValue = (v: string) => SECRET_PATTERNS.some(([re]) => re.test(v));

/** Rough tool-schema token cost of popular MCP servers (approximate size of their tools/list output). */
const KNOWN_TOOL_TOKENS: [RegExp, number][] = [
  [/github/, 18_000], [/playwright/, 7_500], [/puppeteer/, 4_000], [/filesystem/, 4_200], [/supabase/, 9_000],
  [/notion/, 8_500], [/slack/, 5_000], [/linear/, 6_500], [/atlassian|jira|confluence/, 11_000], [/sentry/, 6_000],
  [/postgres|sqlite|mysql/, 1_800], [/memory/, 2_400], [/fetch/, 700], [/brave|tavily|exa|search/, 1_500],
  [/context7/, 1_200], [/sequential/, 1_100], [/figma/, 4_500], [/stripe/, 9_500], [/cloudflare/, 12_000],
  [/aws/, 14_000], [/kubernetes|k8s/, 8_000], [/docker/, 5_500], [/mcp-server-git|\bgit\b/, 3_200], [/chrome|browser/, 6_000],
];
const DEFAULT_TOOL_TOKENS = 2_500;

function redact(v: string): string {
  if (v.length <= 8) return "****";
  return v.slice(0, 4) + "…" + v.slice(-2) + " (" + v.length + " chars)";
}
function envName(server: string, key: string) {
  return (server + "_" + key).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
}
const ref = (name: string) => "${" + name + "}";
function asStrArr(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x));
  if (typeof v === "string") return v.split(/\s+/).filter(Boolean);
  return [];
}
function asStrMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) out[k] = String(x);
  return out;
}

export function estimateServerTokens(name: string, command = "", args: string[] = [], url = ""): number {
  const hay = (name + " " + command + " " + args.join(" ") + " " + url).toLowerCase();
  for (const [re, n] of KNOWN_TOOL_TOKENS) if (re.test(hay)) return n;
  return DEFAULT_TOOL_TOKENS;
}

function toServer(name: string, raw: any, client: string, path: string): McpServer {
  const args = asStrArr(raw?.args);
  let command = raw?.command !== undefined ? String(raw.command) : undefined;
  if (command && !raw?.args && /\s/.test(command)) { const parts = command.split(/\s+/); command = parts[0]; args.push(...parts.slice(1)); }
  const url = raw?.url ?? raw?.serverUrl ?? raw?.endpoint;
  const typ = String(raw?.type ?? raw?.transport ?? "").toLowerCase();
  const transport: McpServer["transport"] = url ? (typ.includes("sse") ? "sse" : "http") : command ? "stdio" : "unknown";
  const timeoutRaw = raw?.timeout ?? raw?.startup_timeout_sec ?? raw?.startup_timeout_ms ?? raw?.tool_timeout_sec ?? raw?.requestTimeout;
  const autoApprove = asStrArr(raw?.autoApprove ?? raw?.alwaysAllow ?? raw?.allowedTools ?? raw?.auto_approve);
  if (raw?.trust === true || raw?.trusted === true) autoApprove.push("*");
  return {
    name, client, path, transport, command, args, env: asStrMap(raw?.env), url: url ? String(url) : undefined,
    headers: asStrMap(raw?.headers ?? raw?.http_headers), timeout: timeoutRaw !== undefined ? Number(timeoutRaw) : undefined,
    autoApprove, disabled: raw?.disabled === true || raw?.enabled === false,
    estimatedTokens: estimateServerTokens(name, command, args, url ? String(url) : ""), raw,
  };
}

export function stripJsonComments(s: string): string {
  let out = ""; let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { out += c; if (c === "\\") { out += s[++i] ?? ""; } else if (c === '"') q = false; continue; }
    if (c === '"') { q = true; out += c; continue; }
    if (c === "/" && s[i + 1] === "/") { while (i < s.length && s[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && s[i + 1] === "*") { i += 2; while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) i++; i++; continue; }
    out += c;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export function extractServers(src: McpSource): { servers: McpServer[]; error?: string } {
  let data: any;
  const trimmed = src.content.trim();
  const isToml = /\.toml$/i.test(src.path) || (!trimmed.startsWith("{") && /^\s*\[mcp_servers/m.test(src.content));
  try {
    data = isToml ? parseToml(src.content) : JSON.parse(stripJsonComments(src.content));
  } catch (e) {
    return { servers: [], error: (e as Error).message.slice(0, 160) };
  }
  const servers: McpServer[] = [];
  const collect = (obj: any, scope = "") => {
    if (!obj || typeof obj !== "object") return;
    for (const [name, raw] of Object.entries(obj)) {
      if (raw && typeof raw === "object") servers.push(toServer(scope ? name + " (" + scope + ")" : name, raw, src.client, src.path));
    }
  };
  collect(data?.mcpServers);
  collect(data?.mcp_servers);
  collect(data?.servers);
  collect(data?.mcp?.servers);
  collect(data?.context_servers);
  if (data?.projects && typeof data.projects === "object") {
    for (const [proj, cfg] of Object.entries<any>(data.projects)) collect(cfg?.mcpServers, proj.split(/[\\/]/).filter(Boolean).pop() ?? proj);
  }
  if (!servers.length && data && typeof data === "object" && !Array.isArray(data)) {
    const vals = Object.values(data);
    if (vals.length && vals.every((v: any) => v && typeof v === "object" && (v.command || v.url))) collect(data);
  }
  return { servers };
}

const isLocalHost = (u: string) => /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:|\/|$)/i.test(u);
const SHELLS = /^(bash|sh|zsh|dash|fish|cmd|cmd\.exe|powershell|powershell\.exe|pwsh|pwsh\.exe)$/i;

export function auditServers(servers: McpServer[]): McpFinding[] {
  const out: McpFinding[] = [];
  let n = 0;
  const add = (rule: string, s: McpServer | undefined, evidence: string, fix: string, snippet?: string, severity?: Severity) => {
    const r = RULES.find((x) => x.id === rule)!;
    out.push({ id: rule + ":" + (++n), rule, title: r.title, severity: severity ?? r.severity, server: s?.name, client: s?.client, path: s?.path, evidence, fix, snippet });
  };
  for (const s of servers) {
    if (s.disabled) continue;
    const base = (s.command ?? "").split(/[\\/]/).pop() ?? "";
    const full = [s.command ?? "", ...s.args].join(" ");
    // secrets in env / args / headers
    const scan: [string, string][] = [
      ...Object.entries(s.env).map(([k, v]) => ["env." + k, v] as [string, string]),
      ...s.args.map((a, i) => ["args[" + i + "]", a] as [string, string]),
      ...Object.entries(s.headers).map(([k, v]) => ["headers." + k, v] as [string, string]),
    ];
    for (const [where, val] of scan) {
      if (/^\${?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(val.trim()) || /\${env:/.test(val) || /^Bearer \${?[A-Z_]/.test(val) || /^\{\{.+\}\}$/.test(val)) continue;
      const hit = SECRET_PATTERNS.find(([re]) => re.test(val));
      const keyName = where.split(".").pop() ?? "";
      const looksSecretByName = where.startsWith("env.") && SECRET_KEY_NAME.test(keyName) && val.length >= 16 && !/^(true|false|\d+)$/i.test(val) && !/[\\/]/.test(val);
      if (hit || looksSecretByName) {
        const varName = where.startsWith("env.") ? keyName : envName(s.name, "token");
        const snippetObj = where.startsWith("env.") ? { env: { [keyName]: ref(varName) } } : where.startsWith("headers.") ? { headers: { [keyName]: "Bearer " + ref(varName) } } : { args: [ref(varName)] };
        add("hardcoded-secret", s, (hit ? hit[1] : "Secret-looking value") + " in " + where + ": " + redact(val),
          "Move the value into your shell environment / OS keychain and reference it, then rotate the exposed key.", JSON.stringify(snippetObj, null, 2));
      }
    }
    if (s.url && /[?&](api[_-]?key|key|token|access_token|secret|auth)=[^&]{6,}/i.test(s.url)) {
      add("secret-in-url", s, "Credential in query string: " + s.url.replace(/=([^&]{3})[^&]*/g, "=$1…"),
        "Send credentials in an Authorization header instead of the URL (URLs end up in logs and history).",
        JSON.stringify({ url: s.url.replace(/\?.*$/, ""), headers: { Authorization: "Bearer " + ref(envName(s.name, "token")) } }, null, 2));
    }
    if (SHELLS.test(base) && s.args.some((a) => /^(-c|\/c|\/k|-command|-encodedcommand|-e)$/i.test(a))) {
      add("shell-exec", s, full.slice(0, 200), "Launch the server binary directly (command + args) instead of through a shell, so arguments cannot be re-interpreted.",
        JSON.stringify({ command: "npx", args: ["<package>@<version>"] }, null, 2));
    }
    if (/(curl|wget|iwr|invoke-webrequest)[^|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b|(curl|wget)[^|]*\|\s*(python|node|iex)/i.test(full)) {
      add("pipe-to-shell", s, full.slice(0, 200), "Never execute remote scripts at server start. Install a pinned, checksummed release and run it directly.");
    }
    if (/^(node|python3?|deno|bun|ruby|perl)(\.exe)?$/i.test(base) && s.args.some((a) => /^(-e|-c|--eval|eval)$/.test(a))) {
      add("inline-code", s, full.slice(0, 200), "Ship the server as a reviewed file or package instead of inline evaluated code.");
    }
    if (base === "sudo" || /(^|\s)sudo\s/.test(full) || /\brunas\b/i.test(full)) {
      add("sudo", s, full.slice(0, 200), "Run MCP servers as your normal user; grant narrowly-scoped access instead of root.");
    }
    // unpinned remote packages
    const cleanBase = base.replace(/\.(cmd|exe)$/i, "").toLowerCase();
    const runner = /^(npx|bunx|pnpx|uvx|pipx)$/.test(cleanBase) ? cleanBase : (s.args[0] === "dlx" && /^(pnpm|yarn)$/.test(cleanBase)) ? "dlx" : "";
    if (runner) {
      const pkgArgs = s.args.filter((a) => !a.startsWith("-") && a !== "dlx" && a !== "run");
      const pkg = runner === "pipx" ? pkgArgs[1] ?? pkgArgs[0] : pkgArgs[0];
      if (pkg && !/^[./~]/.test(pkg)) {
        const python = runner === "uvx" || runner === "pipx";
        const pinned = python ? /==|@\d/.test(pkg) : /^(@[^/]+\/)?[^@]+@\d[\w.\-]*$/.test(pkg);
        if (!pinned) {
          const bare = python ? pkg.replace(/[=@].*$/, "") : pkg.replace(/^(@[^/]+\/[^@]+|[^@]+)@.*$/, "$1");
          const pinnedExample = python ? bare + "==<version>" : bare + "@<version>";
          add("unpinned-package", s, runner + " " + pkg + (/@latest$/.test(pkg) ? " (explicit @latest)" : " (no version pin)"),
            "Pin an exact, reviewed version so a compromised future release cannot run on your machine.",
            JSON.stringify({ command: runner, args: s.args.map((a) => (a === pkg ? pinnedExample : a)) }, null, 2));
        }
        if (!python && s.args.some((a) => a === "-y" || a === "--yes")) {
          add("auto-install", s, base + " " + s.args.join(" ").slice(0, 120), "Pre-install the pinned package (npm i -g pkg@x.y.z) so code is never fetched silently at launch.");
        }
      }
    }
    for (const u of [s.url ?? "", ...s.args.filter((a) => /^http:\/\//i.test(a))]) {
      if (/^http:\/\//i.test(u) && !isLocalHost(u)) {
        add("plaintext-http", s, u, "Use https:// for remote MCP endpoints; tool calls and tokens travel in clear text otherwise.",
          JSON.stringify({ url: u.replace(/^http:/i, "https:") }, null, 2));
      }
    }
    const broad = s.args.find((a) => /^(\/|~|~\/|\$HOME|\${HOME\}|%USERPROFILE%|[A-Za-z]:\\?|\/Users\/?|\/home\/?|\/root\/?)$/.test(a.trim()));
    if (broad) {
      add("broad-fs-root", s, "Filesystem root " + JSON.stringify(broad) + " grants the agent your entire disk / home directory.",
        "Scope the server to the project directories it actually needs.",
        JSON.stringify({ args: s.args.map((a) => (a === broad ? "/path/to/project" : a)) }, null, 2));
    }
    if (/^(docker|podman)$/.test(cleanBase)) {
      const bad = s.args.filter((a, i) => a === "--privileged" || a === "--network=host" || a === "--pid=host" || (a === "host" && /^(--network|--net)$/.test(s.args[i - 1] ?? "")) ||
        (/^(-v|--volume)$/.test(s.args[i - 1] ?? "") && /^(\/|\/var\/run\/docker\.sock|~|\$HOME)(:|$)/.test(a)) || /^--volume=\/:/.test(a));
      if (bad.length) add("docker-privileged", s, "docker … " + bad.join(" "), "Drop --privileged / host networking and mount only the specific project directory read-only.");
    }
    if (s.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" || s.env.PYTHONHTTPSVERIFY === "0" || s.args.some((a) => a === "--insecure" || a === "--no-verify-ssl" || a === "--ignore-certificate-errors")) {
      add("tls-disabled", s, "TLS verification disabled via " + (s.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ? "NODE_TLS_REJECT_UNAUTHORIZED=0" : s.env.PYTHONHTTPSVERIFY === "0" ? "PYTHONHTTPSVERIFY=0" : "an insecure flag"), "Remove the override and trust the proper CA instead.");
    }
    if (s.autoApprove.some((a) => a === "*" || a === "all" || a === "**")) {
      add("wildcard-permission", s, "autoApprove / alwaysAllow / trust grants every tool without confirmation.", "List only the specific read-only tools you trust.",
        JSON.stringify({ autoApprove: ["<read_only_tool>"] }, null, 2));
    } else if (s.autoApprove.length >= 8) {
      add("wildcard-permission", s, s.autoApprove.length + " tools auto-approved without confirmation.", "Trim auto-approve to read-only tools.", undefined, "medium");
    }
    if (s.command && /^(\/tmp\/|\/var\/tmp\/|\/dev\/shm\/|C:\\Windows\\Temp|%TEMP%|\$TMPDIR)/i.test(s.command)) {
      add("tmp-binary", s, s.command, "Install the server binary to a user-owned location; temp dirs are writable by other processes.");
    }
    if (s.url && !isLocalHost(s.url) && !Object.keys(s.headers).some((h) => /authorization|api[-_]?key|token/i.test(h)) && !/[?&](api[_-]?key|key|token|access_token)=/i.test(s.url) && !/oauth/i.test(JSON.stringify(s.raw ?? {}))) {
      add("remote-no-auth", s, s.url, "Confirm the endpoint requires auth (OAuth or an Authorization header); anonymous remote tools can be swapped silently.");
    }
    if (s.timeout === undefined && (s.url || /^(npx|uvx|docker|bunx|pnpx|pipx)$/.test(cleanBase))) {
      add("missing-timeout", s, (s.url ?? base) + " has no timeout", "Set a startup/tool timeout so a hung server cannot stall your agent.",
        JSON.stringify(s.client === "codex" ? { startup_timeout_sec: 20, tool_timeout_sec: 60 } : { timeout: 30000 }, null, 2));
    }
    if (s.estimatedTokens >= 6_000) {
      add("context-bloat", s, "~" + s.estimatedTokens.toLocaleString("en-US") + " tokens of tool schemas loaded into every request.",
        "Disable this server in sessions that don't need it, or use a per-project .mcp.json so it only loads where it is used.", undefined, s.estimatedTokens >= 12_000 ? "medium" : "low");
    }
  }
  const bySig = new Map<string, McpServer[]>();
  for (const s of servers) {
    if (s.disabled) continue;
    const sig = (s.url ?? [s.command, ...s.args].join(" ")).toLowerCase().replace(/@[\d.]+|==[\d.]+/g, "");
    bySig.set(sig, [...(bySig.get(sig) ?? []), s]);
  }
  for (const [, list] of bySig) {
    const files = new Set(list.map((x) => x.client + ":" + x.path));
    if (list.length > 1 && files.size > 1) {
      add("duplicate-server", list[0], list[0].name + " is defined " + list.length + "× across " + [...new Set(list.map((x) => x.client))].join(", "),
        "Keep one canonical definition (e.g. a shared project .mcp.json) to avoid config drift and double context cost.");
    }
  }
  const total = servers.filter((s) => !s.disabled).reduce((a, s) => a + s.estimatedTokens, 0);
  if (total >= 20_000) {
    add("total-context-tax", undefined, "All enabled MCP servers add ~" + total.toLocaleString("en-US") + " tokens to every request before you type a word.",
      "Prune unused servers; every 10k tokens of schema costs ~$0.03 per Sonnet request and shrinks usable context.", undefined, total >= 40_000 ? "high" : "medium");
  }
  return out;
}

const PENALTY: Record<Severity, number> = { critical: 25, high: 12, medium: 5, low: 2, info: 0 };

export function gradeFor(score: number): string {
  if (score >= 97) return "A+";
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 60) return "D";
  return "F";
}

function remediate(servers: McpServer[], findings: McpFinding[]): Record<string, unknown> {
  const out: Record<string, any> = {};
  for (const s of servers) {
    if (s.disabled) continue;
    const fs = findings.filter((f) => f.server === s.name && f.client === s.client && f.path === s.path);
    const conf: Record<string, any> = {};
    if (s.url) {
      let url = s.url;
      if (!isLocalHost(url)) url = url.replace(/^http:/i, "https:");
      const headers: Record<string, string> = {};
      if (fs.some((f) => f.rule === "secret-in-url")) { url = url.replace(/\?.*$/, ""); headers.Authorization = "Bearer " + ref(envName(s.name, "token")); }
      for (const [k, v] of Object.entries(s.headers)) headers[k] = isSecretValue(v) ? "Bearer " + ref(envName(s.name, "token")) : v;
      conf.url = url;
      if (Object.keys(headers).length) conf.headers = headers;
    } else {
      conf.command = s.command;
      let args = [...s.args];
      for (const f of fs) if ((f.rule === "unpinned-package" || f.rule === "broad-fs-root") && f.snippet) {
        try { const fixed = JSON.parse(f.snippet).args as string[]; args = args.map((a, i) => (fixed[i] !== s.args[i] ? fixed[i] : a)); } catch { /* keep */ }
      }
      args = args.map((a) => (isSecretValue(a) ? ref(envName(s.name, "token")) : a)).filter((a) => a !== "--privileged" && a !== "--insecure");
      conf.args = args;
    }
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(s.env)) {
      if ((k === "NODE_TLS_REJECT_UNAUTHORIZED" || k === "PYTHONHTTPSVERIFY") && v === "0") continue;
      const secret = isSecretValue(v) || (SECRET_KEY_NAME.test(k) && v.length >= 16 && !/^\$/.test(v));
      env[k] = secret ? ref(k) : v;
    }
    if (Object.keys(env).length) conf.env = env;
    if (s.autoApprove.length && !s.autoApprove.some((a) => a === "*" || a === "all")) conf.autoApprove = s.autoApprove.slice(0, 7);
    conf.timeout = s.timeout ?? 30000;
    out[s.name.replace(/ \(.*\)$/, "")] = conf;
  }
  return { mcpServers: out };
}

export function auditSources(sources: McpSource[], now = Date.now()): McpAuditReport {
  const servers: McpServer[] = [];
  const srcOut: McpAuditReport["sources"] = [];
  const parseFindings: McpFinding[] = [];
  for (const src of sources) {
    const { servers: list, error } = extractServers(src);
    servers.push(...list);
    srcOut.push({ client: src.client, path: src.path, servers: list.length, error });
    if (error) parseFindings.push({ id: "parse-error:" + src.path, rule: "parse-error", title: "Config could not be parsed", severity: "info", client: src.client, path: src.path, evidence: error, fix: "Fix the JSON/TOML syntax so your agent (and this auditor) can read it." });
  }
  const findings = [...auditServers(servers), ...parseFindings];
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  let penalty = 0;
  const perRule = new Map<string, number>();
  for (const f of findings) {
    counts[f.severity]++;
    const k = (perRule.get(f.rule) ?? 0) + 1; perRule.set(f.rule, k);
    penalty += PENALTY[f.severity] / Math.sqrt(k); // diminishing penalty for repeats of the same rule
  }
  // asymptotic: one critical ≈ 75 (C), one high ≈ 86 (B), a pile of issues trends to 0 without flat-lining
  const score = Math.round((100 * 75) / (75 + penalty));
  const contextTax = servers.filter((s) => !s.disabled).map((s) => ({ server: s.name, client: s.client, tokens: s.estimatedTokens })).sort((a, b) => b.tokens - a.tokens);
  const rank = { critical: 0, high: 1, medium: 2, low: 3, info: 4 } as const;
  return {
    scannedAt: now, sources: srcOut, servers, findings: findings.sort((a, b) => rank[a.severity] - rank[b.severity]),
    score, grade: gradeFor(score), counts, contextTax, totalContextTokens: contextTax.reduce((a, b) => a + b.tokens, 0),
    remediation: remediate(servers, findings), rulesChecked: RULES.length,
  };
}

/** Audit a single pasted/dropped config. */
export function auditText(content: string, path = "pasted.mcp.json", client = "custom"): McpAuditReport {
  return auditSources([{ client, path, content }]);
}
