<div align="center">

<img src="web/public/favicon.svg" width="72" alt="AgentCockpit logo" />

# AgentCockpit

### Mission control for AI coding agents

**See every agent, every token, every dollar — live. Roll back any agent mess in one click. Audit every MCP server you run.**

Claude Code · OpenAI Codex CLI · Cursor · Aider · Ollama — one local cockpit, zero runtime dependencies.

[![CI](https://github.com/iliyaghobady403-ops/agentcockpit/actions/workflows/ci.yml/badge.svg)](https://github.com/iliyaghobady403-ops/agentcockpit/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/live%20demo-open%20the%20cockpit-34d399?logo=githubpages&logoColor=white)](https://iliyaghobady403-ops.github.io/agentcockpit/)
[![Release](https://img.shields.io/github/v/release/iliyaghobady403-ops/agentcockpit?color=22d3ee)](https://github.com/iliyaghobady403-ops/agentcockpit/releases)
![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)
![Runtime deps](https://img.shields.io/badge/runtime%20deps-0-a78bfa)
![License](https://img.shields.io/badge/license-MIT-green)
[![Created by @qyyur](https://img.shields.io/badge/created%20by-%40qyyur-26A5E4?logo=telegram&logoColor=white)](https://t.me/qyyur)

[**▶ Try the live demo**](https://iliyaghobady403-ops.github.io/agentcockpit/) · [Quick start](#-quick-start) · [Features](#-features) · [Architecture](#-architecture) · [Roadmap](#-roadmap)

<img src="docs/screenshots/agentcockpit-demo.gif" alt="AgentCockpit demo — live multi-agent telemetry, loop alerts, git time-travel rollback and MCP firewall" width="100%" />

</div>

---

## Why

You now run **three to five AI agents a day**. Claude Code is refactoring auth in one terminal, Codex is "fixing" a test in another, Cursor is polishing UI, Aider is writing migrations and Ollama is embedding docs in the background. Meanwhile:

- 💸 **You have no idea what today cost** until the invoice lands — and one agent stuck in a retry loop can burn $20 in an hour.
- 🔁 **Agents loop.** "Run tests → fail → patch → run tests → fail…" — nobody is watching.
- 🧨 **Agents wreck repos.** You want to rewind to 9 minutes ago, *including* untracked files, without touching your branch or stash.
- 🕳️ **Your MCP configs are a supply-chain minefield** — plaintext tokens, unpinned `npx -y` packages, `bash -c` runners, and 70k tokens of tool schemas silently prepended to every request.

**AgentCockpit is the missing control tower.** One command, one local dashboard, real data from the logs your agents already write.

## ⚡ Quick start

```bash
# from the latest release tarball (fast, no build step)
npx -y --package=https://github.com/iliyaghobady403-ops/agentcockpit/releases/download/v1.0.1/agentcockpit-1.0.1.tgz agentcockpit

# or from source
git clone https://github.com/iliyaghobady403-ops/agentcockpit && cd agentcockpit
npm install && npm run build
node bin/agentcockpit.js            # opens http://127.0.0.1:4173

# or with Docker (mounts your agent logs read-only)
docker compose up -d                # → http://127.0.0.1:4173
```

### Check costs from the terminal first

```bash
node bin/agentcockpit.js status      # or: npx ... agentcockpit status
```

If a model in your logs has no price row (for example a newly released model), AgentCockpit counts its cost as $0 and now tells you: `agentcockpit status` prints an **Unpriced** line, and the dashboard shows an "Unpriced models" notice. Add the model's prices under **Budget & Reports**, or in `~/.agentcockpit/config.json`:

```json
{ "pricing": [{ "id": "my-org-finetune", "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 }] }
```

Fill in the real USD-per-1M-token prices from your provider. Price rows match by id prefix, so `my-org-finetune` also covers dated variants that start with it. The built-in table was checked against the OpenAI, Anthropic and Google pricing pages on 2026-12-15 (GPT-6.x, Claude 5.x and 4.6-4.8, Gemini 4 and 3.x are included).

Run it from inside the repo your agents are working on (or pass `--repo <path>`). No account, no cloud, no telemetry — everything stays on your machine.

## 🧭 Features

| | |
|---|---|
| ![Mission Control](docs/screenshots/mission-control.png) | ![Git Time-Travel](docs/screenshots/git-timetravel.png) |
| **Mission Control** — 5 KPIs, live multi-agent feed, cost & token burn by agent, active alerts with *Jump to rollback* | **Git Time-Travel** — non-destructive snapshots, syntax-colored diffs, one-click rollback with automatic safety snapshot |
| ![Sessions X-Ray](docs/screenshots/sessions-xray.png) | ![MCP Firewall](docs/screenshots/mcp-firewall.png) |
| **Sessions & Context X-Ray** — token composition, context gauge, turn-by-turn tool timeline, drag-and-drop JSONL import | **MCP Firewall** — 20 security & context rules, A+→F grade, exact fix snippets, remediated config |

### 1. Real multi-agent auto-discovery
| Agent | Source | What is extracted |
|---|---|---|
| **Claude Code** | `~/.claude/projects/**/*.jsonl` | turns, model, input / output / cache-read / cache-write tokens (streamed chunks de-duplicated), tool calls, file edits, failed tool results |
| **Codex CLI** | `~/.codex/sessions/**/rollout-*.jsonl` | per-turn `token_count` usage (cached input split out), model, context window, function calls + exit codes, `apply_patch` file edits |
| **Aider** | `.aider.chat.history.md`, `.aider.analytics.jsonl` | Aider's own "Tokens: … Cost: $…" lines, applied edits, errors |
| **Cursor** | `~/.cursor/agentcockpit/*.jsonl` or `$AGENTCOCKPIT_CURSOR_LOGS` | OpenAI/Anthropic-style usage exports & proxy logs (Cursor does not persist token usage locally) |
| **Ollama** | `GET http://127.0.0.1:11434/api/ps` (400 ms timeout) | loaded models, VRAM, $0 cost |
| **Anything else** | `POST /api/ingest`, drag-and-drop, `--logs <path>` | auto-detected format |

Only changed files are re-parsed (mtime + size cache), so the 4-second live refresh stays cheap even with months of history.

### 2. Pricing & Runaway-Loop Detector
- Per-1M-token price table (checked 2026-12-15) for **GPT-6.3 Astra / 6.2 Sol / 6.1 Terra / 6 Luna, Claude Fable & Mythos 5.x, Opus 5.5 / 5 / 4.x, Sonnet 5.5 / 5 / 4.x, Haiku 5.5 / 4.5, Gemini 4 Carbon / Neon / Hydrogen and 3.x, GPT-5 family, o3, o4-mini, GPT-4.1, GPT-4o, DeepSeek V3.2, Ollama = $0** — every row editable from the UI or `PUT /api/budget`.
- **Loop alert** when the same tool call (normalized, so changing IDs don't hide it) repeats ≥ 3× — critical when the repeats are failing.
- **Context saturation** at ≥ 80% (critical at 95%) of the model's window.
- **Burn-rate** USD/hour over the trailing 10 minutes, **daily** and **per-session** budget caps.

### 3. Non-destructive Git time-travel
```text
GIT_INDEX_FILE=<tmp> git read-tree HEAD && git add -A   # tracked + untracked, .gitignore respected
git write-tree → git commit-tree -p <previous checkpoint> → git update-ref refs/agentcockpit/checkpoints/<id>
```
Your **index, stash, HEAD and branches are never touched**. Rollback restores the exact tree (and deletes files the agent created) — but only after saving a **`pre-rollback-safety`** checkpoint, so every rollback is itself undoable. Checkpoints are plain git objects: they survive restarts and can be inspected with `git log refs/agentcockpit/checkpoints/<id>`.

### 4. MCP Security & Context Firewall (20 rules)
Scans `~/.claude.json` (incl. per-project servers), `~/.cursor/mcp.json`, `~/.codex/config.toml`, Claude Desktop (macOS / Linux / Windows), Windsurf, VS Code and `<repo>/.mcp.json`:

`hardcoded-secret` · `secret-in-url` · `shell-exec` · `pipe-to-shell` · `inline-code` · `sudo` · `unpinned-package` · `auto-install` · `plaintext-http` · `broad-fs-root` · `docker-privileged` · `tls-disabled` · `wildcard-permission` · `tmp-binary` · `remote-no-auth` · `missing-timeout` · `duplicate-server` · `context-bloat` · `total-context-tax` · `parse-error`

Outputs a 0–100 health score, **A+ → F** grade, severity breakdown, copy-paste fix snippets and a fully **remediated config** (secrets → `${ENV}` references, versions pinned, roots narrowed, timeouts added). Secrets are always redacted in output.

## 🖥️ CLI

```text
agentcockpit [start] [--port 4173] [--host 127.0.0.1] [--repo <path>] [--demo] [--no-open] [--logs <path>]
agentcockpit checkpoint [--repo <path>] [--label "before refactor"]
agentcockpit checkpoints [--repo <path>] [--json]
agentcockpit rollback <id> [--repo <path>]
agentcockpit diff <id> [--working]
agentcockpit audit-mcp [--dir <path>] [--json] [--fail-on high]   # CI-friendly exit code
agentcockpit status [--repo <path>] [--json]
```

Tip — snapshot automatically before every Claude Code tool call with a hook in `.claude/settings.json`:
```json
{ "hooks": { "PreToolUse": [{ "matcher": "Edit|Write|MultiEdit|Bash", "hooks": [{ "type": "command", "command": "npx agentcockpit checkpoint --label claude-pre-tool" }] }] } }
```

## 🔌 HTTP + WebSocket API

| Method | Endpoint | |
|---|---|---|
| GET | `/api/health`, `/api/overview`, `/api/sessions[?agent=&id=]`, `/api/alerts` | live state |
| GET / POST | `/api/checkpoints` | list / create |
| POST | `/api/checkpoints/rollback` `{ id }` | restore (+ safety snapshot) |
| GET | `/api/checkpoints/:id/diff?against=parent\|working` | unified diff |
| GET / POST | `/api/mcp-audit[?refresh]`, `/api/mcp-audit/parse` `{ content }` | firewall |
| GET / PUT | `/api/budget` | caps + pricing overrides |
| POST | `/api/ingest` | upload any supported log |
| GET | `/api/report?format=md\|json` | export |
| WS | `/ws` | `overview`, `alert`, `checkpoint`, `rollback` events |

Hardening: binds to `127.0.0.1` by default, DNS-rebinding protection (Host allow-list), Origin check on `/ws`, and every mutation requires an `X-AgentCockpit: 1` header (blocks cross-site form/CSRF attacks). The WebSocket server is a ~150-line RFC 6455 implementation — no `ws` dependency.

## 🏗️ Architecture

```mermaid
flowchart LR
  subgraph Agents
    CC[Claude Code<br/>~/.claude/projects]
    CX[Codex CLI<br/>~/.codex/sessions]
    AI[Aider<br/>.aider.chat.history.md]
    CU[Cursor exports]
    OL[Ollama :11434]
  end
  subgraph Core["src/core — pure TS, runs in Node AND the browser"]
    P[Parsers] --> PR[Pricing engine]
    PR --> AN[Loop & burn-rate detector]
    MA[MCP auditor · 20 rules]
    AG[Spend aggregation & reports]
  end
  subgraph Daemon["src/server — Node ≥20, zero deps"]
    D[Discovery<br/>mtime cache] --> P
    G[Git time-travel<br/>refs/agentcockpit/*]
    H[HTTP API + RFC 6455 WebSocket]
  end
  CC & CX & AI & CU --> D
  OL --> D
  MCP[(MCP configs)] --> MA
  H -- live push --> UI[Cockpit UI<br/>React + Vite + Tailwind]
  Core -. same code, client-side .-> UI
```

The **same analysis core** powers the daemon and the browser, which is why the [GitHub Pages demo](https://iliyaghobady403-ops.github.io/agentcockpit/) can analyze your dropped JSONL logs and `.mcp.json` files 100% offline.

## 🥊 How it compares

| | AgentCockpit | ccusage-style CLIs | Hosted LLM observability (Langfuse, Helicone…) | git stash / manual commits |
|---|:-:|:-:|:-:|:-:|
| Multi-agent (Claude Code + Codex + Aider + Cursor + Ollama) | ✅ | one agent | needs SDK / proxy | — |
| Live dashboard + WebSocket push | ✅ | — | ✅ | — |
| Runaway-loop & context-saturation alerts | ✅ | — | partial | — |
| One-click rollback incl. untracked files, index untouched | ✅ | — | — | ⚠️ manual |
| MCP security audit + context-tax | ✅ | — | — | — |
| Local-only, no account, zero runtime deps | ✅ | ✅ | ❌ | ✅ |

## 🗺️ Roadmap
- [ ] Auto-checkpoint daemon mode (snapshot on every agent file write)
- [ ] Kill / pause a looping agent process from the cockpit
- [ ] Gemini CLI, Cline, Roo Code, Windsurf and OpenCode parsers
- [ ] Weekly spend digest (Markdown / Slack / Telegram)
- [ ] MCP runtime proxy mode (block risky tool calls live)
- [ ] VS Code / Cursor sidebar extension

## 🧪 Development
```bash
npm install
npm test              # 35 tests: real git repos in /tmp, parsers, cost math, loops, MCP rules, HTTP + WebSocket E2E, CLI
npm run dev           # Vite UI on :5173 (proxies /api + /ws to a daemon on :4173)
npm run build         # tsc → dist/, vite → dist/public
npm run screenshots   # headless Chromium screenshots + demo GIF
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## 📄 License & credits

MIT © AgentCockpit contributors.

**Created by [@qyyur](https://t.me/qyyur)** — Telegram: [t.me/qyyur](https://t.me/qyyur). If AgentCockpit saved you a rollback or a surprise invoice, a ⭐ helps others find it.
