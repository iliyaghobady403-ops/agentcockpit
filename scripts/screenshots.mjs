// Captures 1440x900 dark-mode screenshots of every Cockpit view + an animated demo GIF.
// usage: node scripts/screenshots.mjs [baseUrl] [outDir]   (requires playwright-core + a Chrome/Chromium; ffmpeg for the GIF)
import { chromium } from "playwright-core";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const base = process.argv[2] ?? "http://127.0.0.1:4173/?demo=1&quiet=1";
const out = process.argv[3] ?? "docs/screenshots";
const exe = process.env.CHROME_PATH ?? ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => existsSync(p));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox", "--force-color-profile=srgb", "--hide-scrollbars"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.DPR ?? 1), colorScheme: "dark" });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
const url = (hash) => base.replace(/#.*$/, "") + "#" + hash;
await page.goto(url("mission"), { waitUntil: "networkidle" });
await page.waitForTimeout(3500);

const shots = [
  ["mission", "mission-control.png", null],
  ["sessions", "sessions-xray.png", null],
  ["timetravel", "git-timetravel.png", null],
  ["mcp", "mcp-firewall.png", async () => { const b = page.locator("li button").filter({ hasText: "Hardcoded secret" }).first(); if (await b.count()) await b.click(); }],
  ["budget", "budget-reports.png", null],
];
for (const [hash, file, prep] of shots) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  if (prep) { await prep(); await page.waitForTimeout(500); }
  await page.screenshot({ path: join(out, file) });
  console.log("saved", file);
}

if (!process.env.NO_GIF) {
  const frames = join(out, ".frames");
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  let n = 0;
  const grab = async (count, gap = 260) => { for (let i = 0; i < count; i++) { await page.screenshot({ path: join(frames, String(n++).padStart(4, "0") + ".png") }); await page.waitForTimeout(gap); } };
  await page.evaluate(() => { location.hash = "mission"; }); await page.reload({ waitUntil: "networkidle" }); await page.waitForTimeout(2500);
  await grab(14);
  for (const label of ["Sessions & X-Ray", "Git Time-Travel", "MCP Firewall"]) {
    await page.locator("aside nav button", { hasText: label }).click();
    await page.waitForTimeout(700);
    if (label === "MCP Firewall") { const b = page.locator("li button").filter({ hasText: "Hardcoded secret" }).first(); if (await b.count()) await b.click(); }
    if (label === "Git Time-Travel") { await grab(5); await page.locator("button", { hasText: "Rollback to checkpoint" }).first().click(); await page.waitForTimeout(500); await grab(4); await page.locator("button", { hasText: "Rollback now" }).click(); await page.waitForTimeout(600); }
    await grab(9);
  }
  await page.locator("aside nav button", { hasText: "Mission Control" }).click();
  await page.waitForTimeout(600);
  await grab(4);
  const gif = join(out, "agentcockpit-demo.gif");
  const palette = join(frames, "palette.png");
  const vf = "fps=4,scale=1100:-1:flags=lanczos";
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "4", "-i", join(frames, "%04d.png"), "-vf", vf + ",palettegen=max_colors=128:stats_mode=diff", palette]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "4", "-i", join(frames, "%04d.png"), "-i", palette, "-lavfi", vf + "[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle", gif]);
  rmSync(frames, { recursive: true, force: true });
  console.log("saved agentcockpit-demo.gif");
}
console.log(errors.length ? "ERRORS:\n" + errors.join("\n") : "no page errors");
await browser.close();
