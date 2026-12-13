# Security Policy

AgentCockpit runs locally and touches sensitive things (agent logs, git working trees, MCP configs), so we take security seriously.

## Design guarantees

- Binds to `127.0.0.1` by default. DNS-rebinding protection via a Host allow-list; `/ws` checks Origin.
- Every mutating endpoint requires the `X-AgentCockpit: 1` header (blocks cross-site requests / CSRF).
- No telemetry, no outbound network calls except the optional local Ollama probe (`127.0.0.1:11434`).
- Secrets found by the MCP auditor are redacted in all output (UI, CLI, JSON, reports).
- Git checkpoints only write objects and `refs/agentcockpit/*`; rollback always saves a safety checkpoint first and never touches ignored files.
- The GitHub Pages demo analyzes dropped files entirely in the browser — nothing is uploaded.

## Reporting a vulnerability

Please **do not open a public issue**. Report privately via GitHub Security Advisories ("Report a vulnerability" on the repo's Security tab) or contact the creator on Telegram: [@qyyur](https://t.me/qyyur). We aim to respond within 72 hours.

If you bind AgentCockpit to `0.0.0.0` (e.g. in Docker), put it behind your own auth / firewall — the API can rewrite your working tree.
