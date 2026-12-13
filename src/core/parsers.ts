import { addUsage, emptyUsage, type AgentKind, type Session, type ToolCall, type TokenUsage, type Turn } from "./types.js";
import { Pricing, defaultPricing } from "./pricing.js";

/**
 * Log parsers for Claude Code, OpenAI Codex CLI, Aider (chat history + analytics), Cursor/OpenAI-style
 * JSONL exports, plus a format sniffer. Pure functions: string in, Session out — runs in Node and the browser.
 */

export interface ParseOptions {
  pricing?: Pricing;
  source?: string;
  /** Sessions updated within this window are "active". */
  activeWindowMs?: number;
  now?: number;
}

const ACTIVE_MS = 5 * 60_000;

function safeJson(line: string): any | undefined {
  const t = line.trim();
  if (!t || (t[0] !== "{" && t[0] !== "[")) return undefined;
  try { return JSON.parse(t); } catch { return undefined; }
}

function toTs(v: unknown, fallback: number): number {
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v;
  if (typeof v === "string") { const n = Date.parse(v); if (!Number.isNaN(n)) return n; }
  return fallback;
}

export function summarizeInput(input: unknown, max = 160): string {
  if (input == null) return "";
  let s: string;
  if (typeof input === "string") {
    const parsed = safeJson(input);
    s = parsed ? summarizeInput(parsed, max) : input;
  } else if (typeof input === "object") {
    const o = input as Record<string, unknown>;
    const pick = o.command ?? o.cmd ?? o.file_path ?? o.path ?? o.pattern ?? o.url ?? o.query;
    s = pick !== undefined ? (Array.isArray(pick) ? pick.join(" ") : String(pick)) : JSON.stringify(o);
  } else s = String(input);
  s = s.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

const EDIT_TOOLS = /^(edit|multiedit|write|str_replace|apply_patch|create_file|write_file|notebookedit|search_replace|edit_file)$/i;

function filesFromTool(name: string, input: any): string[] {
  if (!input) return [];
  if (typeof input === "string") {
    const p = safeJson(input); if (p) return filesFromTool(name, p);
    const out: string[] = [];
    for (const m of input.matchAll(/\*\*\* (?:Update|Add|Delete) File: (.+)/g)) out.push(m[1].trim());
    return out;
  }
  if (EDIT_TOOLS.test(name)) {
    const f = input.file_path ?? input.path ?? input.target_file ?? input.notebook_path;
    if (f) return [String(f)];
  }
  if (typeof input.input === "string" && /\*\*\* Begin Patch/.test(input.input)) return filesFromTool(name, input.input);
  if (Array.isArray(input.command)) {
    const joined = input.command.join(" ");
    if (/apply_patch/.test(joined)) return filesFromTool(name, joined);
  }
  return [];
}

function newSession(agent: AgentKind, id: string, source: string): Session {
  return {
    id, agent, title: "", project: "", model: "", models: [], startedAt: 0, updatedAt: 0, status: "idle",
    turns: [], tokens: emptyUsage(), costUsd: 0, toolCalls: 0, failedToolCalls: 0, fileEdits: [], errors: 0,
    contextWindow: 200_000, contextUsed: 0, source,
  };
}

function finalize(s: Session, pricing: Pricing, opts: ParseOptions): Session {
  const now = opts.now ?? Date.now();
  s.turns.sort((a, b) => a.ts - b.ts);
  if (!s.startedAt) s.startedAt = s.turns[0]?.ts ?? now;
  if (!s.updatedAt) s.updatedAt = s.turns[s.turns.length - 1]?.ts ?? s.startedAt;
  const counts = new Map<string, number>();
  for (const t of s.turns) if (t.model) counts.set(t.model, (counts.get(t.model) ?? 0) + 1);
  if (counts.size) {
    s.models = [...counts.keys()];
    if (!s.model) s.model = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  if (!s.models.length && s.model) s.models = [s.model];
  s.contextWindow = s.agent === "ollama" ? s.contextWindow : (s.contextWindow && s.contextWindow !== 200_000 ? s.contextWindow : pricing.contextWindow(s.model));
  if (!s.contextUsed) {
    for (let i = s.turns.length - 1; i >= 0; i--) { const c = s.turns[i].contextTokens; if (c) { s.contextUsed = c; break; } }
  }
  s.fileEdits = [...new Set(s.fileEdits)];
  const recent = now - s.updatedAt < (opts.activeWindowMs ?? ACTIVE_MS);
  s.status = recent ? "active" : "idle";
  const last = s.turns.slice(-3);
  if (recent && last.length && last.every((t) => t.tool && !t.tool.ok)) s.status = "error";
  if (!s.title) s.title = s.project ? s.project.split(/[\\/]/).filter(Boolean).pop() || s.id : s.id;
  s.costUsd = Math.round(s.costUsd * 1e6) / 1e6;
  return s;
}

function pushTool(s: Session, ts: number, tool: ToolCall, model?: string) {
  s.turns.push({ ts, role: "tool", model, tool });
  s.toolCalls++;
}

// ───────────────────────────── Claude Code ─────────────────────────────
export function parseClaudeCode(text: string, opts: ParseOptions = {}): Session {
  const pricing = opts.pricing ?? defaultPricing;
  const source = opts.source ?? "claude-code.jsonl";
  const s = newSession("claude-code", "", source);
  const seenMsg = new Set<string>();
  const toolsById = new Map<string, ToolCall>();
  let fallbackTs = 0;
  for (const line of text.split(/\r?\n/)) {
    const o = safeJson(line);
    if (!o || typeof o !== "object") continue;
    const ts = toTs(o.timestamp, fallbackTs); fallbackTs = ts;
    if (!s.id && o.sessionId) s.id = String(o.sessionId);
    if (!s.project && o.cwd) s.project = String(o.cwd);
    if (o.type === "summary" && o.summary && !s.title) s.title = String(o.summary).slice(0, 120);
    const msg = o.message;
    if (!msg || typeof msg !== "object") continue;
    const content = Array.isArray(msg.content) ? msg.content : typeof msg.content === "string" ? [{ type: "text", text: msg.content }] : [];
    if (o.type === "assistant" || msg.role === "assistant") {
      const model: string | undefined = msg.model && msg.model !== "<synthetic>" ? msg.model : undefined;
      const key = msg.id ? msg.id + ":" + (o.requestId ?? "") : "";
      const firstChunk = !key || !seenMsg.has(key);
      if (key) seenMsg.add(key);
      if (firstChunk && msg.usage) {
        const u: TokenUsage = {
          input: msg.usage.input_tokens || 0,
          output: msg.usage.output_tokens || 0,
          cacheRead: msg.usage.cache_read_input_tokens || 0,
          cacheWrite: msg.usage.cache_creation_input_tokens || 0,
        };
        const cost = pricing.cost(model, u);
        s.tokens = addUsage(s.tokens, u);
        s.costUsd += cost;
        const textPart = content.filter((c: any) => c.type === "text").map((c: any) => c.text).join(" ");
        s.turns.push({ ts, role: "assistant", model, tokens: u, costUsd: cost, text: textPart ? textPart.slice(0, 280) : undefined, contextTokens: u.input + u.cacheRead + u.cacheWrite });
      }
      for (const c of content) {
        if (c?.type === "tool_use") {
          const tool: ToolCall = { name: String(c.name), input: summarizeInput(c.input), ok: true, id: c.id };
          if (c.id) toolsById.set(c.id, tool);
          pushTool(s, ts, tool, model);
          for (const f of filesFromTool(String(c.name), c.input)) s.fileEdits.push(f);
        }
      }
      if (o.isApiErrorMessage || msg.stop_reason === "error") s.errors++;
    } else if (o.type === "user" || msg.role === "user") {
      let hadText = false;
      for (const c of content) {
        if (c?.type === "tool_result") {
          const tool = c.tool_use_id ? toolsById.get(c.tool_use_id) : undefined;
          const body = typeof c.content === "string" ? c.content : Array.isArray(c.content) ? c.content.map((x: any) => x?.text ?? "").join(" ") : "";
          const failed = c.is_error === true || /^(Error|error:|<tool_use_error>)/.test(body.trim()) || /\bexit code [1-9]\d*\b/i.test(body);
          if (tool && failed) { tool.ok = false; tool.error = body.slice(0, 200); s.failedToolCalls++; s.errors++; }
        } else if (c?.type === "text" && !o.isMeta) {
          hadText = true;
          if (!s.title && typeof c.text === "string" && !c.text.startsWith("<")) s.title = c.text.replace(/\s+/g, " ").slice(0, 90);
        }
      }
      if (hadText) s.turns.push({ ts, role: "user", text: content.find((c: any) => c.type === "text")?.text?.slice(0, 280) });
    }
  }
  if (!s.id) s.id = "claude-" + hashString(source + text.length);
  return finalize(s, pricing, opts);
}

// ───────────────────────────── Codex CLI ─────────────────────────────
export function parseCodex(text: string, opts: ParseOptions = {}): Session {
  const pricing = opts.pricing ?? defaultPricing;
  const source = opts.source ?? "codex.jsonl";
  const s = newSession("codex", "", source);
  let model = "";
  let fallbackTs = 0;
  let lastTotal: any = null;
  let sawLast = false;
  const calls = new Map<string, ToolCall>();
  for (const line of text.split(/\r?\n/)) {
    const o = safeJson(line);
    if (!o || typeof o !== "object") continue;
    const ts = toTs(o.timestamp, fallbackTs); fallbackTs = ts;
    const type = o.type;
    const p = o.payload ?? o;
    if (type === "session_meta" || (o.id && o.instructions !== undefined && !type)) {
      s.id = String(p.id ?? o.id ?? s.id);
      if (p.cwd) s.project = String(p.cwd);
      if (p.model) model = String(p.model);
      if (p.timestamp) s.startedAt = toTs(p.timestamp, ts);
      continue;
    }
    if (type === "turn_context") {
      if (p.model) model = String(p.model);
      if (p.cwd && !s.project) s.project = String(p.cwd);
      continue;
    }
    if (type === "event_msg" && p.type === "token_count") {
      const info = p.info;
      if (!info) continue;
      if (info.model_context_window) s.contextWindow = Number(info.model_context_window);
      const last = info.last_token_usage;
      if (last) {
        sawLast = true;
        const cached = last.cached_input_tokens || 0;
        const u: TokenUsage = { input: Math.max(0, (last.input_tokens || 0) - cached), output: last.output_tokens || 0, cacheRead: cached, cacheWrite: 0 };
        const cost = pricing.cost(model, u);
        s.tokens = addUsage(s.tokens, u);
        s.costUsd += cost;
        s.turns.push({ ts, role: "assistant", model: model || undefined, tokens: u, costUsd: cost, contextTokens: last.input_tokens || 0 });
      }
      if (info.total_token_usage) lastTotal = info.total_token_usage;
      continue;
    }
    if (type === "event_msg" && p.type === "user_message" && p.message) {
      if (!s.title) s.title = String(p.message).replace(/\s+/g, " ").slice(0, 90);
      continue;
    }
    const item = type === "response_item" ? p : (type === "function_call" || type === "function_call_output" || type === "message" || type === "local_shell_call" || type === "custom_tool_call" || type === "custom_tool_call_output") ? o : null;
    if (!item) continue;
    if (item.type === "function_call" || item.type === "local_shell_call" || item.type === "custom_tool_call") {
      const name = String(item.name ?? (item.type === "local_shell_call" ? "shell" : "tool"));
      const args = item.arguments ?? item.input ?? item.action;
      const tool: ToolCall = { name, input: summarizeInput(args), ok: true, id: item.call_id };
      if (item.call_id) calls.set(item.call_id, tool);
      pushTool(s, ts, tool, model || undefined);
      for (const f of filesFromTool(name, args)) s.fileEdits.push(f);
    } else if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
      const tool = calls.get(item.call_id);
      let out = item.output;
      let body = "";
      let exit: number | undefined;
      if (typeof out === "string") {
        const parsed = safeJson(out);
        if (parsed) { body = String(parsed.output ?? ""); exit = parsed.metadata?.exit_code ?? parsed.exit_code; }
        else body = out;
      } else if (out && typeof out === "object") { body = String(out.content ?? out.output ?? ""); exit = out.metadata?.exit_code; if (out.success === false) exit = exit ?? 1; }
      if (exit === undefined) { const m = /(?:exit code|Exit code:|exited with code)\s*(\d+)/i.exec(body); if (m) exit = Number(m[1]); }
      if (tool && ((exit !== undefined && exit !== 0) || /^error[:\s]/i.test(body.trim()))) { tool.ok = false; tool.error = body.slice(0, 200); s.failedToolCalls++; s.errors++; }
    } else if (item.type === "message" && item.role === "user") {
      const t = Array.isArray(item.content) ? item.content.map((c: any) => c.text ?? "").join(" ") : String(item.content ?? "");
      if (t && !t.startsWith("<")) { s.turns.push({ ts, role: "user", text: t.slice(0, 280) }); if (!s.title) s.title = t.replace(/\s+/g, " ").slice(0, 90); }
    }
  }
  if (!sawLast && lastTotal) {
    const cached = lastTotal.cached_input_tokens || 0;
    const u: TokenUsage = { input: Math.max(0, (lastTotal.input_tokens || 0) - cached), output: lastTotal.output_tokens || 0, cacheRead: cached, cacheWrite: 0 };
    s.tokens = u; s.costUsd = pricing.cost(model, u);
    s.turns.push({ ts: fallbackTs, role: "assistant", model, tokens: u, costUsd: s.costUsd });
  }
  s.model = model;
  if (!s.id) s.id = "codex-" + hashString(source + text.length);
  return finalize(s, pricing, opts);
}

// ───────────────────────────── Aider ─────────────────────────────
function parseK(v: string): number {
  const m = /([\d.,]+)\s*([kKmM]?)/.exec(v);
  if (!m) return 0;
  const n = parseFloat(m[1].replace(/,/g, ""));
  return Math.round(n * (m[2].toLowerCase() === "k" ? 1e3 : m[2].toLowerCase() === "m" ? 1e6 : 1));
}

/** Parses .aider.chat.history.md — uses Aider's own reported tokens and cost lines. */
export function parseAiderHistory(text: string, opts: ParseOptions = {}): Session {
  const pricing = opts.pricing ?? defaultPricing;
  const source = opts.source ?? ".aider.chat.history.md";
  const s = newSession("aider", "aider-" + hashString(source), source);
  let ts = 0;
  let model = "";
  let reportedCost = 0;
  let sawReportedCost = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    let m: RegExpExecArray | null;
    if ((m = /^# aider chat started at (.+)$/.exec(line))) { ts = toTs(m[1].replace(" ", "T"), ts); if (!s.startedAt) s.startedAt = ts; continue; }
    if ((m = /^>\s*(?:Main model|Model):\s*([^\s]+)/.exec(line))) { model = m[1]; continue; }
    if ((m = /^####\s+(.*)$/.exec(line))) {
      ts += 1000; const t = m[1].trim();
      s.turns.push({ ts, role: "user", text: t.slice(0, 280) });
      if (!s.title && !t.startsWith("/")) s.title = t.slice(0, 90);
      continue;
    }
    if ((m = /^>\s*Tokens:\s*([\d.,]+[kKmM]?)\s*sent(?:,\s*([\d.,]+[kKmM]?)\s*cache write)?(?:,\s*([\d.,]+[kKmM]?)\s*cache hit)?,\s*([\d.,]+[kKmM]?)\s*received\.?(?:\s*Cost:\s*\$([\d.]+)\s*message)?/.exec(line))) {
      ts += 1000;
      const sent = parseK(m[1]);
      const cw = m[2] ? parseK(m[2]) : 0;
      const cr = m[3] ? parseK(m[3]) : 0;
      const u: TokenUsage = { input: Math.max(0, sent - cw - cr), output: parseK(m[4]), cacheRead: cr, cacheWrite: cw };
      const cost = m[5] !== undefined ? parseFloat(m[5]) : pricing.cost(model, u);
      if (m[5] !== undefined) { sawReportedCost = true; reportedCost += cost; }
      s.tokens = addUsage(s.tokens, u);
      s.costUsd += cost;
      s.turns.push({ ts, role: "assistant", model: model || undefined, tokens: u, costUsd: cost, contextTokens: sent });
      continue;
    }
    if ((m = /^>\s*Applied edit to (.+)$/.exec(line))) { s.fileEdits.push(m[1].trim()); pushTool(s, ts, { name: "edit", input: m[1].trim(), ok: true }, model || undefined); continue; }
    if ((m = /^>\s*(?:Running|Run shell command\??)\s*(.+)$/.exec(line))) { pushTool(s, ts, { name: "shell", input: m[1].trim().slice(0, 160), ok: true }, model || undefined); continue; }
    if (/^>\s*(?:Error|litellm\.\w*Error|The LLM did not conform|Failed to apply edit)/i.test(line)) {
      s.errors++;
      const lastTool = [...s.turns].reverse().find((t) => t.tool);
      if (lastTool?.tool && lastTool.tool.ok) { lastTool.tool.ok = false; lastTool.tool.error = line.slice(1).trim().slice(0, 200); s.failedToolCalls++; }
    }
  }
  void sawReportedCost; void reportedCost;
  s.model = model;
  s.updatedAt = ts;
  return finalize(s, pricing, opts);
}

/** Parses .aider.analytics.jsonl (Aider's opt-in analytics log). */
export function parseAiderAnalytics(text: string, opts: ParseOptions = {}): Session {
  const pricing = opts.pricing ?? defaultPricing;
  const source = opts.source ?? ".aider.analytics.jsonl";
  const s = newSession("aider", "aider-a-" + hashString(source), source);
  for (const line of text.split(/\r?\n/)) {
    const o = safeJson(line);
    if (!o) continue;
    const ts = toTs(o.time ?? o.timestamp, 0);
    const p = o.properties ?? {};
    if (o.event === "message_send") {
      const model = String(p.main_model ?? p.model ?? "");
      const u: TokenUsage = { input: p.prompt_tokens || 0, output: p.completion_tokens || 0, cacheRead: 0, cacheWrite: 0 };
      const cost = typeof p.cost === "number" ? p.cost : pricing.cost(model, u);
      s.tokens = addUsage(s.tokens, u);
      s.costUsd += cost;
      s.turns.push({ ts, role: "assistant", model: model || undefined, tokens: u, costUsd: cost, contextTokens: u.input });
    } else if (o.event === "launched" || o.event === "cli session") {
      if (p.main_model) s.model = String(p.main_model);
      if (!s.startedAt) s.startedAt = ts;
    } else if (/error|exception/i.test(String(o.event))) s.errors++;
  }
  return finalize(s, pricing, opts);
}

// ─────────────────── Cursor / OpenAI-style generic JSONL ───────────────────
/**
 * Generic JSONL: one object per request with OpenAI- or Anthropic-style "usage".
 * Used for Cursor usage exports, custom proxies (LiteLLM, OpenRouter logs) and any agent we don't know yet.
 */
export function parseGenericJsonl(text: string, opts: ParseOptions & { agent?: AgentKind } = {}): Session {
  const pricing = opts.pricing ?? defaultPricing;
  const source = opts.source ?? "agent.jsonl";
  const s = newSession(opts.agent ?? "generic", (opts.agent ?? "agent") + "-" + hashString(source + text.length), source);
  let i = 0;
  for (const line of text.split(/\r?\n/)) {
    const o = safeJson(line);
    if (!o || typeof o !== "object") continue;
    i++;
    const ts = toTs(o.timestamp ?? o.created_at ?? o.created ?? o.time ?? o.date, i * 1000);
    if (o.session_id && !s.id.startsWith(String(o.session_id))) s.id = String(o.session_id);
    if (o.project || o.cwd || o.workspace) s.project = String(o.project ?? o.cwd ?? o.workspace);
    const usage = o.usage ?? o.response?.usage ?? o.tokenUsage;
    const model = String(o.model ?? o.response?.model ?? o.modelName ?? "") || undefined;
    if (usage) {
      const cr = usage.cache_read_input_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? usage.cacheReadTokens ?? 0;
      const cw = usage.cache_creation_input_tokens ?? usage.cacheWriteTokens ?? 0;
      const rawIn = usage.input_tokens ?? usage.prompt_tokens ?? usage.inputTokens ?? 0;
      const openAiStyle = usage.prompt_tokens !== undefined || usage.prompt_tokens_details !== undefined;
      const u: TokenUsage = { input: Math.max(0, openAiStyle ? rawIn - cr : rawIn), output: usage.output_tokens ?? usage.completion_tokens ?? usage.outputTokens ?? 0, cacheRead: cr, cacheWrite: cw };
      const cost = typeof o.cost === "number" ? o.cost : typeof o.costUsd === "number" ? o.costUsd : pricing.cost(model, u);
      s.tokens = addUsage(s.tokens, u);
      s.costUsd += cost;
      s.turns.push({ ts, role: "assistant", model, tokens: u, costUsd: cost, contextTokens: u.input + u.cacheRead + u.cacheWrite });
    }
    const tc = o.tool_call ?? o.tool ?? (o.type === "tool_call" ? o : undefined);
    if (tc && (tc.name || tc.tool)) {
      const name = String(tc.name ?? tc.tool);
      const tool: ToolCall = { name, input: summarizeInput(tc.arguments ?? tc.input ?? tc.args), ok: !(tc.error || tc.ok === false || tc.success === false), error: tc.error ? String(tc.error).slice(0, 200) : undefined };
      pushTool(s, ts, tool, model);
      if (!tool.ok) { s.failedToolCalls++; s.errors++; }
      for (const f of filesFromTool(name, tc.arguments ?? tc.input)) s.fileEdits.push(f);
    }
    if ((o.role === "user" || o.type === "user") && typeof o.content === "string") {
      s.turns.push({ ts, role: "user", text: o.content.slice(0, 280) });
      if (!s.title) s.title = o.content.replace(/\s+/g, " ").slice(0, 90);
    }
    if (o.title && !s.title) s.title = String(o.title);
  }
  return finalize(s, pricing, opts);
}

// ───────────────────────────── Sniffer ─────────────────────────────
export type LogFormat = "claude-code" | "codex" | "aider-history" | "aider-analytics" | "generic" | "unknown";

export function detectFormat(text: string, filename = ""): LogFormat {
  const f = filename.toLowerCase();
  if (f.endsWith(".aider.chat.history.md") || /^# aider chat started at/m.test(text.slice(0, 4000))) return "aider-history";
  const lines = text.split(/\r?\n/).filter((l) => l.trim().startsWith("{")).slice(0, 40);
  let claude = 0, codex = 0, aider = 0, generic = 0;
  for (const l of lines) {
    const o = safeJson(l);
    if (!o) continue;
    if (o.sessionId && (o.type === "user" || o.type === "assistant" || o.type === "summary") || (o.message && o.uuid)) claude++;
    if (o.type === "session_meta" || o.type === "turn_context" || o.type === "response_item" || (o.type === "event_msg" && o.payload)) codex++;
    if (o.event && o.properties && (o.event === "message_send" || o.event === "launched")) aider++;
    if (o.usage || o.model) generic++;
  }
  const best = Math.max(claude, codex, aider);
  if (best > 0) return best === claude ? "claude-code" : best === codex ? "codex" : "aider-analytics";
  if (generic > 0) return "generic";
  return "unknown";
}

export function parseAny(text: string, opts: ParseOptions & { filename?: string; agentHint?: AgentKind } = {}): Session | null {
  const fmt = detectFormat(text, opts.filename ?? opts.source ?? "");
  const o = { ...opts, source: opts.source ?? opts.filename };
  switch (fmt) {
    case "claude-code": return parseClaudeCode(text, o);
    case "codex": return parseCodex(text, o);
    case "aider-history": return parseAiderHistory(text, o);
    case "aider-analytics": return parseAiderAnalytics(text, o);
    case "generic": return parseGenericJsonl(text, { ...o, agent: opts.agentHint });
    default: return null;
  }
}

export function hashString(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export type { Turn };
