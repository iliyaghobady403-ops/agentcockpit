#!/usr/bin/env node
import("../dist/cli.js").catch((e) => {
  console.error("agentcockpit: failed to start —", e?.message ?? e);
  console.error("If you cloned the repo, run: npm install && npm run build");
  process.exit(1);
});
