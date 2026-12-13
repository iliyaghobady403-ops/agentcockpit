import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

export function tmp(prefix = "ac-test-"): string { return mkdtempSync(join(tmpdir(), prefix)); }

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
}

export function write(root: string, rel: string, content: string) {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
  return p;
}

export function initRepo(): string {
  const dir = tmp("ac-repo-");
  git(dir, "init", "-q", "-b", "main");
  write(dir, "src/app.ts", "export const answer = 42;\n");
  write(dir, "README.md", "# demo\n");
  write(dir, ".gitignore", "node_modules/\n.env\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}

const iso = (t: number) => new Date(t).toISOString();

export function claudeFixture(t0 = Date.now() - 60_000): string {
  const base = { sessionId: "sess-claude-1", cwd: "/home/dev/api-gateway" };
  const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 20000, cache_creation_input_tokens: 4000 };
  const lines = [
    { ...base, type: "user", uuid: "u1", timestamp: iso(t0), message: { role: "user", content: "Refactor the OAuth middleware" } },
    { ...base, type: "assistant", uuid: "a1", requestId: "req1", timestamp: iso(t0 + 1000), message: { id: "msg1", model: "claude-sonnet-4-5-20250929", role: "assistant", content: [{ type: "text", text: "Let me edit the file." }], usage } },
    // same message id streamed as a second line (content block split) — must not double count
    { ...base, type: "assistant", uuid: "a2", requestId: "req1", timestamp: iso(t0 + 1100), message: { id: "msg1", model: "claude-sonnet-4-5-20250929", role: "assistant", content: [{ type: "tool_use", id: "tool1", name: "Edit", input: { file_path: "src/auth.ts", old_string: "a", new_string: "b" } }], usage } },
    { ...base, type: "user", uuid: "u2", timestamp: iso(t0 + 2000), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tool1", content: "ok", is_error: false }] } },
    { ...base, type: "assistant", uuid: "a3", requestId: "req2", timestamp: iso(t0 + 3000), message: { id: "msg2", model: "claude-sonnet-4-5-20250929", role: "assistant", content: [{ type: "tool_use", id: "tool2", name: "Bash", input: { command: "npm test" } }], usage: { input_tokens: 200, output_tokens: 100, cache_read_input_tokens: 25000, cache_creation_input_tokens: 0 } } },
    { ...base, type: "user", uuid: "u3", timestamp: iso(t0 + 4000), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tool2", content: "Error: 2 tests failed", is_error: true }] } },
  ];
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

export function codexFixture(t0 = Date.now() - 60_000, failingRuns = 1): string {
  const lines: unknown[] = [
    { timestamp: iso(t0), type: "session_meta", payload: { id: "codex-sess-1", cwd: "/home/dev/billing", timestamp: iso(t0) } },
    { timestamp: iso(t0 + 10), type: "turn_context", payload: { model: "gpt-5-codex", cwd: "/home/dev/billing" } },
    { timestamp: iso(t0 + 20), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Fix the failing billing tests" }] } },
  ];
  for (let i = 0; i < failingRuns; i++) {
    lines.push({ timestamp: iso(t0 + 100 + i * 100), type: "response_item", payload: { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["pytest", "tests/test_billing.py", "-q"] }), call_id: "call" + i } });
    lines.push({ timestamp: iso(t0 + 150 + i * 100), type: "response_item", payload: { type: "function_call_output", call_id: "call" + i, output: JSON.stringify({ output: "1 failed, 12 passed", metadata: { exit_code: 1 } }) } });
  }
  lines.push({ timestamp: iso(t0 + 5000), type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, output_tokens: 1000, total_tokens: 11000 }, total_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, output_tokens: 1000 }, model_context_window: 272000 } } });
  return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
}

export const AIDER_HISTORY = [
  "# aider chat started at 2026-01-02 09:00:00",
  "",
  "> Aider v0.86.1",
  "> Main model: claude-3-5-sonnet-20241022 with diff edit format",
  "",
  "#### add an invoices table migration",
  "",
  "Here is the migration...",
  "",
  "> Tokens: 4.4k sent, 1.2k cache write, 2.0k cache hit, 210 received. Cost: $0.0089 message, $0.0089 session.",
  "> Applied edit to migrations/001_invoices.sql",
  "",
  "#### also add an index",
  "",
  "> Tokens: 5.0k sent, 300 received. Cost: $0.02 message, $0.0289 session.",
  "> Applied edit to migrations/002_index.sql",
  "",
].join("\n");
