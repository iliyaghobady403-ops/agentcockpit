import { test } from "node:test";
import assert from "node:assert/strict";
import { burnRatePerHour, detectAnomalies, detectLoop } from "../src/core/anomalies.ts";
import { parseCodex, parseClaudeCode } from "../src/core/parsers.ts";
import { DEFAULT_BUDGET, emptyUsage, type Session } from "../src/core/types.ts";
import { claudeFixture, codexFixture } from "./helpers.ts";

function session(over: Partial<Session> = {}): Session {
  const now = Date.now();
  return { id: "s", agent: "claude-code", title: "t", project: "", model: "claude-sonnet-4", models: [], startedAt: now - 60_000, updatedAt: now, status: "active", turns: [], tokens: emptyUsage(), costUsd: 0, toolCalls: 0, failedToolCalls: 0, fileEdits: [], errors: 0, contextWindow: 200_000, contextUsed: 0, source: "x", ...over };
}

test("runaway loop: 3 identical failing tool calls trigger a critical Loop Alert", () => {
  const s = parseCodex(codexFixture(Date.now() - 30_000, 3));
  const hit = detectLoop(s, 3);
  assert.ok(hit);
  assert.equal(hit!.count, 3);
  assert.equal(hit!.failing, 3);
  const alerts = detectAnomalies([s], DEFAULT_BUDGET);
  const loop = alerts.find((a) => a.kind === "loop");
  assert.ok(loop, "loop alert raised");
  assert.equal(loop!.severity, "critical");
  assert.match(loop!.title, /repeated 3×/);
});

test("no loop for 2 repeats or for varied tool calls", () => {
  assert.equal(detectLoop(parseCodex(codexFixture(Date.now(), 2)), 3), null);
  const now = Date.now();
  const s = session({ turns: ["a.ts", "b.ts", "c.ts", "d.ts"].map((f, i) => ({ ts: now - 1000 * (4 - i), role: "tool" as const, tool: { name: "Read", input: f, ok: true } })) });
  assert.equal(detectLoop(s, 3), null);
  // normalization: numbers/ids don't hide a loop
  const s2 = session({ turns: [1, 2, 3].map((i) => ({ ts: now - i, role: "tool" as const, tool: { name: "Bash", input: "curl localhost:3000/api?id=" + (1000 + i), ok: true } })) });
  assert.ok(detectLoop(s2, 3));
});

test("context saturation at >= 80% (medium) and >= 95% (critical)", () => {
  const warn = detectAnomalies([session({ id: "w", contextUsed: 165_000 })], DEFAULT_BUDGET).find((a) => a.kind === "context");
  assert.equal(warn?.severity, "medium");
  assert.match(warn!.title, /83%/);
  const crit = detectAnomalies([session({ id: "c", contextUsed: 195_000 })], DEFAULT_BUDGET).find((a) => a.kind === "context");
  assert.equal(crit?.severity, "critical");
  assert.equal(detectAnomalies([session({ contextUsed: 100_000 })], DEFAULT_BUDGET).length, 0);
});

test("burn-rate velocity and budget caps (daily + session)", () => {
  const now = Date.now();
  const turns = Array.from({ length: 10 }, (_, i) => ({ ts: now - (10 - i) * 60_000, role: "assistant" as const, costUsd: 1, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }));
  const s = session({ turns, costUsd: 10 });
  const rate = burnRatePerHour(s, now);
  assert.ok(rate > 50 && rate < 70, "≈ $60/h, got " + rate);
  const alerts = detectAnomalies([s], { ...DEFAULT_BUDGET, dailyUsd: 8, sessionUsd: 9, burnRateUsdPerHour: 20 }, now);
  const kinds = alerts.map((a) => a.kind).sort();
  assert.deepEqual(kinds, ["budget-daily", "budget-session", "burn-rate"]);
  assert.equal(alerts.find((a) => a.kind === "budget-daily")!.severity, "critical");
  assert.equal(alerts.find((a) => a.kind === "burn-rate")!.severity, "high");
  // alerts are sorted by severity
  assert.equal(alerts[0].severity, "critical");
});

test("stale sessions don't raise live alerts", () => {
  const old = parseClaudeCode(claudeFixture(Date.now() - 6 * 3600_000));
  old.contextUsed = 199_000;
  assert.equal(detectAnomalies([old], DEFAULT_BUDGET).filter((a) => a.kind === "context").length, 0);
});
