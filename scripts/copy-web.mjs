// Copies the built Cockpit UI (web/dist) into dist/public so the npm package is self-contained.
import { cpSync, existsSync, rmSync } from "node:fs";
const src = new URL("../web/dist", import.meta.url);
const dst = new URL("../dist/public", import.meta.url);
if (!existsSync(src)) { console.error("web/dist missing — run npm run build:web"); process.exit(1); }
rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true });
console.log("copied web/dist -> dist/public");
