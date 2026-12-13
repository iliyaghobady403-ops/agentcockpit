import type { PriceRow, TokenUsage } from "./types.js";

/**
 * USD per 1M tokens, public list prices (standard tier, <=200k prompt) as of late 2025 / 2026.
 * Users can override any row from the Budget view, PUT /api/budget, or ~/.agentcockpit/config.json.
 */
export const PRICE_TABLE: PriceRow[] = [
  // Anthropic
  { id: "claude-opus-4-5", label: "Claude Opus 4.5", provider: "Anthropic", input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25, contextWindow: 200_000 },
  { id: "claude-opus-4", label: "Claude Opus 4 / 4.1", provider: "Anthropic", input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75, contextWindow: 200_000 },
  { id: "claude-sonnet-4", label: "Claude Sonnet 4 / 4.5", provider: "Anthropic", input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, contextWindow: 200_000 },
  { id: "claude-3-7-sonnet", label: "Claude Sonnet 3.7", provider: "Anthropic", input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, contextWindow: 200_000 },
  { id: "claude-3-5-sonnet", label: "Claude Sonnet 3.5", provider: "Anthropic", input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75, contextWindow: 200_000 },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", provider: "Anthropic", input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25, contextWindow: 200_000 },
  { id: "claude-3-5-haiku", label: "Claude Haiku 3.5", provider: "Anthropic", input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1, contextWindow: 200_000 },
  // OpenAI
  { id: "gpt-5-nano", label: "GPT-5 nano", provider: "OpenAI", input: 0.05, output: 0.4, cacheRead: 0.005, cacheWrite: 0, contextWindow: 400_000 },
  { id: "gpt-5-mini", label: "GPT-5 mini", provider: "OpenAI", input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0, contextWindow: 400_000 },
  { id: "gpt-5", label: "GPT-5 / GPT-5-Codex", provider: "OpenAI", input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0, contextWindow: 400_000 },
  { id: "o4-mini", label: "o4-mini", provider: "OpenAI", input: 1.1, output: 4.4, cacheRead: 0.275, cacheWrite: 0, contextWindow: 200_000 },
  { id: "o3", label: "o3", provider: "OpenAI", input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0, contextWindow: 200_000 },
  { id: "gpt-4.1-mini", label: "GPT-4.1 mini", provider: "OpenAI", input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: 0, contextWindow: 1_047_576 },
  { id: "gpt-4.1", label: "GPT-4.1", provider: "OpenAI", input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0, contextWindow: 1_047_576 },
  { id: "gpt-4o-mini", label: "GPT-4o mini", provider: "OpenAI", input: 0.15, output: 0.6, cacheRead: 0.075, cacheWrite: 0, contextWindow: 128_000 },
  { id: "gpt-4o", label: "GPT-4o", provider: "OpenAI", input: 2.5, output: 10, cacheRead: 1.25, cacheWrite: 0, contextWindow: 128_000 },
  { id: "codex-mini", label: "codex-mini-latest", provider: "OpenAI", input: 1.5, output: 6, cacheRead: 0.375, cacheWrite: 0, contextWindow: 200_000 },
  // Google
  { id: "gemini-3-pro", label: "Gemini 3 Pro", provider: "Google", input: 2, output: 12, cacheRead: 0.2, cacheWrite: 0, contextWindow: 1_000_000 },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", provider: "Google", input: 1.25, output: 10, cacheRead: 0.31, cacheWrite: 0, contextWindow: 1_000_000 },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", provider: "Google", input: 0.1, output: 0.4, cacheRead: 0.025, cacheWrite: 0, contextWindow: 1_000_000 },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", provider: "Google", input: 0.3, output: 2.5, cacheRead: 0.075, cacheWrite: 0, contextWindow: 1_000_000 },
  // DeepSeek
  { id: "deepseek-reasoner", label: "DeepSeek Reasoner (V3.2)", provider: "DeepSeek", input: 0.28, output: 0.42, cacheRead: 0.028, cacheWrite: 0, contextWindow: 128_000 },
  { id: "deepseek-chat", label: "DeepSeek Chat (V3.2)", provider: "DeepSeek", input: 0.28, output: 0.42, cacheRead: 0.028, cacheWrite: 0, contextWindow: 128_000 },
  // Local
  { id: "ollama", label: "Ollama / local models", provider: "Local", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, contextWindow: 32_768 },
];

/** Aliases mapping vendor model strings onto table ids (checked in order, first match wins). */
const ALIASES: [RegExp, string][] = [
  [/opus-4[-.]5|opus-4-5/, "claude-opus-4-5"],
  [/opus/, "claude-opus-4"],
  [/claude-3[-.]7-sonnet|sonnet-3[-.]7/, "claude-3-7-sonnet"],
  [/claude-3[-.]5-sonnet|sonnet-3[-.]5/, "claude-3-5-sonnet"],
  [/sonnet/, "claude-sonnet-4"],
  [/haiku-4|claude-haiku-4/, "claude-haiku-4-5"],
  [/haiku/, "claude-3-5-haiku"],
  [/gpt-5(\.\d)?-nano/, "gpt-5-nano"],
  [/gpt-5(\.\d)?-mini|gpt-5-codex-mini/, "gpt-5-mini"],
  [/gpt-5/, "gpt-5"],
  [/codex-mini/, "codex-mini"],
  [/o4-mini/, "o4-mini"],
  [/(^|[^a-z])o3/, "o3"],
  [/gpt-4\.1-mini|gpt-4\.1-nano/, "gpt-4.1-mini"],
  [/gpt-4\.1/, "gpt-4.1"],
  [/gpt-4o-mini/, "gpt-4o-mini"],
  [/gpt-4o/, "gpt-4o"],
  [/gemini-3/, "gemini-3-pro"],
  [/gemini-2\.5-pro/, "gemini-2.5-pro"],
  [/gemini-2\.5-flash-lite/, "gemini-2.5-flash-lite"],
  [/gemini.*flash/, "gemini-2.5-flash"],
  [/gemini/, "gemini-2.5-pro"],
  [/deepseek-(reasoner|r1)/, "deepseek-reasoner"],
  [/deepseek/, "deepseek-chat"],
  [/llama|qwen|mistral|phi|gemma|ollama|nomic|mxbai|codellama|deepseek-coder|local/, "ollama"],
];

export class Pricing {
  private rows = new Map<string, PriceRow>();
  constructor(overrides: Partial<PriceRow>[] = []) {
    for (const r of PRICE_TABLE) this.rows.set(r.id, { ...r });
    this.applyOverrides(overrides);
  }
  applyOverrides(overrides: Partial<PriceRow>[]) {
    for (const o of overrides) {
      if (!o.id) continue;
      const base = this.rows.get(o.id) ?? { id: o.id, label: o.label ?? o.id, provider: o.provider ?? "Custom", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, contextWindow: 128_000 };
      const merged: PriceRow = { ...base };
      for (const k of ["input", "output", "cacheRead", "cacheWrite", "contextWindow"] as const) {
        const v = Number(o[k]);
        if (o[k] !== undefined && Number.isFinite(v) && v >= 0) merged[k] = v;
      }
      if (o.label) merged.label = o.label;
      merged.overridden = true;
      this.rows.set(o.id, merged);
    }
  }
  list(): PriceRow[] { return [...this.rows.values()]; }
  /** Resolve an arbitrary vendor model string ("claude-sonnet-4-5-20250929", "openai/gpt-5-codex") to a price row. */
  resolve(model: string | undefined): PriceRow | undefined {
    if (!model) return undefined;
    const m = model.toLowerCase().replace(/^(anthropic|openai|google|models|deepseek|ollama)\//, "").trim();
    if (this.rows.has(m)) return this.rows.get(m);
    // custom override ids by prefix
    for (const r of this.rows.values()) if (r.overridden && m.startsWith(r.id)) return r;
    for (const [re, id] of ALIASES) if (re.test(m)) return this.rows.get(id);
    return undefined;
  }
  cost(model: string | undefined, u: Partial<TokenUsage>): number {
    const r = this.resolve(model);
    if (!r) return 0;
    const usd = ((u.input || 0) * r.input + (u.output || 0) * r.output + (u.cacheRead || 0) * r.cacheRead + (u.cacheWrite || 0) * r.cacheWrite) / 1_000_000;
    return Math.round(usd * 1e6) / 1e6;
  }
  contextWindow(model: string | undefined): number {
    return this.resolve(model)?.contextWindow ?? 200_000;
  }
}

export const defaultPricing = new Pricing();
