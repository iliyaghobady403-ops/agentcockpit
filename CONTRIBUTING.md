# Contributing to AgentCockpit

Thanks for helping build mission control for AI coding agents! AgentCockpit was created by [@qyyur](https://t.me/qyyur).

## Setup

```bash
git clone https://github.com/iliyaghobady403-ops/agentcockpit && cd agentcockpit
npm install
npm test          # must stay 100% green
npm run build
node bin/agentcockpit.js --demo
```

## Layout

| Path | What lives there |
|---|---|
| `src/core/` | Pure, platform-neutral TypeScript (parsers, pricing, anomalies, MCP auditor, aggregation). **No Node imports** — it also runs in the browser. |
| `src/server/` | Node daemon: discovery, git time-travel, HTTP + WebSocket, state. Zero runtime dependencies. |
| `src/cli.ts` | CLI entry. |
| `web/` | React + Vite + Tailwind Cockpit UI and the GitHub Pages demo simulation (`web/src/demo`). |
| `test/` | `node:test` suites run via `tsx`. |

## Good first contributions

- **New agent parser** (Gemini CLI, Cline, Roo Code, OpenCode…): add a pure `parseX(text)` to `src/core/parsers.ts`, teach `detectFormat` to recognise it, add the log location to `src/server/discovery.ts`, and add a fixture test.
- **New MCP rule**: add it to `RULES` and `auditServers` in `src/core/mcp-audit.ts` with a test in `test/mcp-audit.test.ts`.
- **Pricing updates**: edit `PRICE_TABLE` / `ALIASES` in `src/core/pricing.ts` and link the vendor's pricing page in the PR.

## Rules of the road

- Keep runtime dependencies at **zero**.
- Never print secrets — redact anything credential-shaped.
- Git operations must stay non-destructive: never touch the user's index, stash, HEAD or branches.
- Add tests for behaviour changes; CI runs on Node 20, 22 and 24.
