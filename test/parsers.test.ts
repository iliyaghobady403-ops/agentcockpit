import { test } from "node:test";
import assert from "node:assert/strict";
import { detectFormat, parseAiderAnalytics, parseAiderHistory, parseAny, parseClaudeCode, parseCodex, parseGenericJsonl } from "../src/core/parsers.ts";
import { Pricing } from "../src/core/pricing.ts";
import { AIDER_HISTORY, claudeFixture, codexFixture } from "./helpers.ts";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, a + " !≈ " + b);

test("pricing resolves vendor model strings and computes exact USD", () => {
  const p = new Pricing();
  assert.equal(p.resolve("claude-sonnet-4-5-20250929")?.id, "claude-sonnet-4");
  assert.equal(p.resolve("claude-opus-4-1-20250805")?.id, "claude-opus-4");
  assert.equal(p.resolve("claude-opus-4-5-20251101")?.id, "claude-opus-4-5");
  assert.equal(p.resolve("claude-3-5-haiku-20241022")?.id, "claude-3-5-haiku");
  assert.equal(p.resolve("openai/gpt-5-codex")?.id, "gpt-5");
  assert.equal(p.resolve("gpt-5-mini-2025-08-07")?.id, "gpt-5-mini");
  assert.equal(p.resolve("o4-mini")?.id, "o4-mini");
  assert.equal(p.resolve("o3-2025-04-16")?.id, "o3");
  assert.equal(p.resolve("gpt-4.1-2025-04-14")?.id, "gpt-4.1");
  assert.equal(p.resolve("gemini-2.5-flash")?.id, "gemini-2.5-flash");
  assert.equal(p.resolve("deepseek-chat")?.id, "deepseek-chat");
  assert.equal(p.resolve("qwen2.5-coder:7b")?.id, "ollama");
  assert.equal(p.resolve("totally-unknown-model"), undefined);
  close(p.cost("claude-sonnet-4-5", { input: 1_000_000, output: 1_000_000 }), 18);
  close(p.cost("gpt-5", { input: 2000, cacheRead: 8000, output: 1000 }), 0.0135);
  assert.equal(p.cost("llama3.1:8b", { input: 1e6, output: 1e6 }), 0);
  const o = new Pricing([{ id: "claude-sonnet-4", input: 1, output: 2 }, { id: "my-finetune", input: 10, output: 20 }]);
  close(o.cost("claude-sonnet-4-5", { input: 1e6, output: 1e6 }), 3);
  close(o.cost("my-finetune-v2", { input: 1e6 }), 10);
  assert.ok(o.list().find((r) => r.id === "claude-sonnet-4")?.overridden);
});

test("Claude Code JSONL: dedupes streamed chunks, counts tokens, cost, tools, edits and failures", () => {
  const s = parseClaudeCode(claudeFixture(), { source: "/x/sess.jsonl" });
  assert.equal(s.agent, "claude-code");
  assert.equal(s.id, "sess-claude-1");
  assert.equal(s.project, "/home/dev/api-gateway");
  assert.equal(s.model, "claude-sonnet-4-5-20250929");
  assert.deepEqual(s.tokens, { input: 1200, output: 600, cacheRead: 45000, cacheWrite: 4000 });
  // 1200*3 + 600*15 + 45000*0.3 + 4000*3.75 = 3600 + 9000 + 13500 + 15000 = 41100 → $0.0411
  close(s.costUsd, 0.0411);
  assert.equal(s.toolCalls, 2);
  assert.equal(s.failedToolCalls, 1);
  assert.deepEqual(s.fileEdits, ["src/auth.ts"]);
  assert.equal(s.title, "Refactor the OAuth middleware");
  assert.equal(s.contextUsed, 25200);
  assert.equal(s.contextWindow, 200000);
  assert.equal(s.status, "active");
});

test("Codex CLI rollout JSONL: cached input split, exit codes, context window", () => {
  const s = parseCodex(codexFixture(Date.now() - 60_000, 2));
  assert.equal(s.agent, "codex");
  assert.equal(s.id, "codex-sess-1");
  assert.equal(s.model, "gpt-5-codex");
  assert.deepEqual(s.tokens, { input: 2000, output: 1000, cacheRead: 8000, cacheWrite: 0 });
  close(s.costUsd, 0.0135);
  assert.equal(s.toolCalls, 2);
  assert.equal(s.failedToolCalls, 2);
  assert.equal(s.contextWindow, 272000);
  assert.equal(s.contextUsed, 10000);
  assert.equal(s.title, "Fix the failing billing tests");
  assert.match(s.turns.find((t) => t.tool)!.tool!.input, /pytest tests\/test_billing.py -q/);
});

test("Aider chat history: uses Aider's reported cost and token lines", () => {
  const s = parseAiderHistory(AIDER_HISTORY, { source: "/repo/.aider.chat.history.md", now: Date.parse("2026-01-02T09:00:10") });
  assert.equal(s.agent, "aider");
  assert.equal(s.model, "claude-3-5-sonnet-20241022");
  close(s.costUsd, 0.0289);
  assert.deepEqual(s.tokens, { input: 1200 + 5000, output: 510, cacheRead: 2000, cacheWrite: 1200 });
  assert.deepEqual(s.fileEdits, ["migrations/001_invoices.sql", "migrations/002_index.sql"]);
  assert.equal(s.title, "add an invoices table migration");
});

test("Aider analytics + generic OpenAI-style JSONL", () => {
  const a = parseAiderAnalytics([
    JSON.stringify({ event: "launched", properties: { main_model: "gpt-4.1" }, time: 1767340800 }),
    JSON.stringify({ event: "message_send", properties: { main_model: "gpt-4.1", prompt_tokens: 1000, completion_tokens: 100, cost: 0.0028 }, time: 1767340860 }),
  ].join("\n"));
  close(a.costUsd, 0.0028);
  assert.equal(a.tokens.input, 1000);
  const g = parseGenericJsonl([
    JSON.stringify({ timestamp: "2026-01-01T00:00:00Z", model: "gpt-4o", usage: { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 400 } } }),
    JSON.stringify({ timestamp: "2026-01-01T00:00:01Z", tool_call: { name: "edit_file", arguments: { target_file: "a.tsx" }, ok: false, error: "conflict" } }),
  ].join("\n"), { agent: "cursor" });
  assert.equal(g.agent, "cursor");
  assert.deepEqual(g.tokens, { input: 600, output: 200, cacheRead: 400, cacheWrite: 0 });
  close(g.costUsd, (600 * 2.5 + 200 * 10 + 400 * 1.25) / 1e6);
  assert.equal(g.failedToolCalls, 1);
});

test("format sniffer routes files to the right parser", () => {
  assert.equal(detectFormat(claudeFixture()), "claude-code");
  assert.equal(detectFormat(codexFixture()), "codex");
  assert.equal(detectFormat(AIDER_HISTORY), "aider-history");
  assert.equal(detectFormat(JSON.stringify({ event: "message_send", properties: {} })), "aider-analytics");
  assert.equal(detectFormat(JSON.stringify({ model: "x", usage: {} })), "generic");
  assert.equal(detectFormat("hello world"), "unknown");
  assert.equal(parseAny("not a log"), null);
  assert.equal(parseAny(codexFixture())!.agent, "codex");
  // garbage lines are skipped, not fatal
  assert.equal(parseClaudeCode("{broken\n" + claudeFixture() + "\n}}}").toolCalls, 2);
});

test("unknown / newly released models resolve to no price row (so the UI can flag them)", () => {
  const p = new Pricing();
  assert.equal(p.resolve("gpt-7-nova-preview"), undefined);
  assert.equal(p.cost("gpt-7-nova-preview", { input: 1_000_000 }), 0);
  assert.ok(p.resolve("gpt-5"));
  const custom = new Pricing([{ id: "gpt-7-nova-preview", input: 2, output: 8, cacheRead: 0.2, cacheWrite: 0 }]);
  assert.ok(custom.resolve("gpt-7-nova-preview"));
  assert.equal(custom.cost("gpt-7-nova-preview", { input: 1_000_000 }), 2);
});

test("Dec 2026 model lineup resolves to current list prices", () => {
  const p = new Pricing();
  const cases: [string, string, number][] = [
    ["gpt-6.3-astra", "gpt-6.3-astra", 8],
    ["openai/gpt-6.2-sol", "gpt-6.2-sol", 2],
    ["gpt-6.1-terra", "gpt-6.1-terra", 1],
    ["gpt-6-luna", "gpt-6-luna", 0.1],
    ["claude-opus-5-5", "claude-opus-5-5", 4],
    ["claude-opus-4-7-20260301", "claude-opus-5", 5],
    ["claude-sonnet-5-5", "claude-sonnet-5-5", 2],
    ["claude-sonnet-4-6", "claude-sonnet-4-6", 3],
    ["claude-sonnet-4-5-20250929", "claude-sonnet-4", 3],
    ["claude-fable-5-2", "claude-fable-5-2", 8],
    ["claude-haiku-5-5", "claude-haiku-5-5", 0.1],
    ["gemini-4-carbon", "gemini-4-carbon", 4],
    ["gemini-4-argon", "gemini-4-carbon", 4],
    ["gemini-3.1-pro-preview", "gemini-3-pro", 2],
  ];
  for (const [model, id, input] of cases) {
    const row = p.resolve(model);
    assert.equal(row?.id, id, model);
    assert.equal(row?.input, input, model);
  }
  assert.equal(p.contextWindow("gpt-6.3-astra"), 1_050_000);
  // 1M input + 100k output on GPT-6.3 Astra = $8 + $4
  assert.equal(p.cost("gpt-6.3-astra", { input: 1_000_000, output: 100_000 }), 12);
});
