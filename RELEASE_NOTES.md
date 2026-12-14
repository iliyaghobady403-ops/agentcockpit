## Unreleased

- Warn about unpriced models. Models with no matching price row were silently costed at $0 (for example current Codex models such as `gpt-6.3-astra`). `agentcockpit status` now prints an "Unpriced" line, the dashboard shows a notice, and `/api/overview` includes `unpricedModels`. Add prices in Budget & Reports or `~/.agentcockpit/config.json`.

## AgentCockpit v1.0.0 — mission control for AI coding agents 🚀

See every agent, every token, every dollar — live. Roll back any agent mess in one click. Audit every MCP server you run.

**Live demo:** https://iliyaghobady403-ops.github.io/agentcockpit/

### Highlights
- **Multi-agent auto-discovery** — Claude Code, Codex CLI, Aider (history + analytics), Cursor usage exports, Ollama, plus drag-and-drop / `POST /api/ingest` for any JSONL.
- **Pricing engine** for Claude 4.x, GPT-5 family, o3/o4-mini, GPT-4.1/4o, Gemini 3/2.5, DeepSeek V3.2 and local models — every price overridable.
- **Runaway Loop & Burn-Rate detector** — repeated/failing tool calls, context saturation (80%/95%), USD/hour velocity, daily + per-session caps.
- **Non-destructive Git time-travel** — temp-index snapshots into `refs/agentcockpit/checkpoints/*` (tracked + untracked, index/stash/branches untouched), unified diffs, one-click rollback with automatic `pre-rollback-safety` checkpoint.
- **MCP Security & Context Firewall** — 20 rules across Claude Code, Claude Desktop, Cursor, Codex, Windsurf, VS Code and `.mcp.json`; A+→F grade, fix snippets, remediated config.
- **Cockpit UI** — 5 views (Mission Control, Sessions & Context X-Ray, Git Time-Travel, MCP Firewall, Budget & Reports), ⌘K palette, Markdown/JSON report export, live WebSocket updates.
- **Zero runtime dependencies**, hand-rolled RFC 6455 WebSocket, localhost-only + DNS-rebinding + CSRF protection, Docker image & compose file.

### Install
```bash
npx -y --package=https://github.com/iliyaghobady403-ops/agentcockpit/releases/download/v1.0.0/agentcockpit-1.0.0.tgz agentcockpit
```

Tests: 32/32 passing (real git repos, parsers & cost math, anomaly detection, MCP rules, HTTP + WebSocket E2E, CLI). CI green on Node 20/22/24 + macOS.

Created by [@qyyur](https://t.me/qyyur).
