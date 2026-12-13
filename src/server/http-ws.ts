import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, promises as fsp, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { auditText } from "../core/mcp-audit.js";
import { reportMarkdown } from "../core/aggregate.js";
import type { Cockpit } from "./state.js";
import { handleUpgrade, type WsClient } from "./ws.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".gif": "image/gif",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json",
};

export function resolveStaticDir(explicit?: string): string | undefined {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const candidates = [explicit, join(here, "..", "public"), join(here, "..", "..", "dist", "public"), join(here, "..", "..", "web", "dist")].filter(Boolean) as string[];
  return candidates.find((c) => existsSync(join(c, "index.html")));
}

export interface ServeOptions { host?: string; port?: number; staticDir?: string; allowedHosts?: string[] }

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function readBody(req: IncomingMessage, limit = 25 * 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const c of req) { size += (c as Buffer).length; if (size > limit) throw new HttpError(413, "Payload too large"); chunks.push(c as Buffer); }
  return Buffer.concat(chunks).toString("utf8");
}
async function readJson(req: IncomingMessage): Promise<any> {
  const t = await readBody(req);
  if (!t.trim()) return {};
  try { return JSON.parse(t); } catch { throw new HttpError(400, "Invalid JSON body"); }
}
function send(res: ServerResponse, status: number, body: unknown, type = "application/json; charset=utf-8") {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(data);
}

export function createCockpitServer(cockpit: Cockpit, opts: ServeOptions = {}) {
  const host = opts.host ?? "127.0.0.1";
  const staticDir = resolveStaticDir(opts.staticDir);
  const clients = new Set<WsClient>();
  const allowed = new Set(["localhost", "127.0.0.1", "[::1]", "::1", host, ...(opts.allowedHosts ?? [])]);
  const openBind = host === "0.0.0.0" || host === "::";

  const hostOk = (req: IncomingMessage) => {
    if (openBind) return true;
    const h = String(req.headers.host ?? "").replace(/:\d+$/, "");
    return allowed.has(h); // DNS-rebinding protection
  };

  const broadcast = (msg: unknown) => { const s = JSON.stringify(msg); for (const c of clients) c.send(s); };
  let pending: NodeJS.Timeout | undefined;
  const pushOverview = () => {
    if (pending || !clients.size) return;
    pending = setTimeout(async () => { pending = undefined; try { broadcast({ type: "overview", data: await cockpit.overview() }); } catch { /* ignore */ } }, 150);
  };
  cockpit.on("update", pushOverview);
  cockpit.on("alert", (a) => broadcast({ type: "alert", data: a }));
  cockpit.on("checkpoint", (c) => broadcast({ type: "checkpoint", data: c }));
  cockpit.on("rollback", (r) => broadcast({ type: "rollback", data: r }));

  async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
    const m = req.method ?? "GET";
    const p = url.pathname;
    if (m !== "GET" && m !== "HEAD" && req.headers["x-agentcockpit"] !== "1") throw new HttpError(403, "Missing X-AgentCockpit header (CSRF protection)");
    if (p === "/api/health") return send(res, 200, { ok: true, name: "agentcockpit", version: (await import("./state.js")).VERSION, mode: cockpit.demo ? "demo" : "live", repo: cockpit.repo, pid: process.pid });
    if (p === "/api/overview" && m === "GET") return send(res, 200, await cockpit.overview());
    if (p === "/api/sessions" && m === "GET") {
      const agent = url.searchParams.get("agent");
      const list = cockpit.sessions().filter((s) => !agent || s.agent === agent);
      const id = url.searchParams.get("id");
      if (id) { const s = list.find((x) => x.id === id); return s ? send(res, 200, s) : send(res, 404, { error: "not found" }); }
      return send(res, 200, list.map((s) => ({ ...s, turns: s.turns.slice(-200) })));
    }
    if (p === "/api/alerts" && m === "GET") return send(res, 200, cockpit.alerts());
    if (p === "/api/checkpoints" && m === "GET") { await cockpit.refreshCheckpoints(); return send(res, 200, await cockpit.git.list()); }
    if (p === "/api/checkpoints" && m === "POST") {
      const b = await readJson(req);
      return send(res, 201, await cockpit.createCheckpoint(typeof b.label === "string" ? b.label.slice(0, 200) : undefined, typeof b.agent === "string" ? b.agent.slice(0, 60) : "cockpit-ui"));
    }
    if (p === "/api/checkpoints/rollback" && m === "POST") {
      const b = await readJson(req);
      if (typeof b.id !== "string") throw new HttpError(400, "id required");
      const r = await cockpit.rollback(b.id);
      return send(res, 200, { ok: true, restored: r.restored.id, safety: r.safety, changed: r.changed, removed: r.removed });
    }
    const dm = /^\/api\/checkpoints\/([\w.-]+)\/diff$/.exec(p);
    if (dm && m === "GET") {
      const against = url.searchParams.get("against") === "working" ? "working" : "parent";
      return send(res, 200, await cockpit.git.diff(dm[1], against));
    }
    if (p === "/api/mcp-audit" && m === "GET") return send(res, 200, await cockpit.refreshMcp(url.searchParams.has("refresh")));
    if (p === "/api/mcp-audit/parse" && m === "POST") {
      const b = await readJson(req);
      if (typeof b.content !== "string") throw new HttpError(400, "content required");
      return send(res, 200, auditText(b.content, typeof b.filename === "string" ? b.filename : "pasted.mcp.json", typeof b.client === "string" ? b.client : "custom"));
    }
    if (p === "/api/budget" && m === "GET") return send(res, 200, { budget: cockpit.budget, pricing: cockpit.pricing.list() });
    if (p === "/api/budget" && m === "PUT") {
      const b = await readJson(req);
      const budget = cockpit.updateBudget(b);
      return send(res, 200, { budget, pricing: cockpit.pricing.list() });
    }
    if (p === "/api/ingest" && m === "POST") {
      const ct = String(req.headers["content-type"] ?? "");
      let text: string, filename: string;
      if (ct.includes("application/json")) { const b = await readJson(req); text = String(b.content ?? ""); filename = String(b.filename ?? "upload.jsonl"); }
      else { text = await readBody(req); filename = url.searchParams.get("filename") ?? "upload.jsonl"; }
      try { const s = cockpit.ingest(text, filename); return send(res, 201, { ok: true, session: { ...s, turns: s.turns.slice(-200) } }); }
      catch (e) { throw new HttpError(422, (e as Error).message); }
    }
    if (p === "/api/report" && m === "GET") {
      const o = await cockpit.overview();
      if (url.searchParams.get("format") === "json") return send(res, 200, o);
      return send(res, 200, reportMarkdown(o), "text/markdown; charset=utf-8");
    }
    throw new HttpError(404, "Unknown endpoint " + m + " " + p);
  }

  async function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL) {
    if (!staticDir) return send(res, 200, "<!doctype html><title>AgentCockpit</title><body style='font-family:system-ui;background:#09090b;color:#e4e4e7;padding:40px'><h1>AgentCockpit daemon is running</h1><p>The UI bundle was not found. Run <code>npm run build</code>. API: <a style='color:#22d3ee' href='/api/overview'>/api/overview</a></p>", "text/html; charset=utf-8");
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const root = resolve(staticDir);
    let file = normalize(join(root, rel));
    if (!file.startsWith(root + sep) && file !== root) return send(res, 403, { error: "forbidden" });
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, "index.html"); // SPA fallback
    const data = await fsp.readFile(file);
    const ext = extname(file);
    res.writeHead(200, {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "cache-control": /\/assets\//.test(file) ? "public, max-age=31536000, immutable" : "no-cache",
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : data);
  }

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (!hostOk(req)) throw new HttpError(421, "Host not allowed");
      if (url.pathname.startsWith("/api/")) await api(req, res, url);
      else await serveStatic(req, res, url);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (!res.headersSent) send(res, status, { error: (e as Error).message });
      else res.end();
    }
  });

  server.on("upgrade", async (req, socket) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws" || !hostOk(req)) { socket.end("HTTP/1.1 404 Not Found\r\n\r\n"); return; }
    const origin = req.headers.origin;
    if (origin && !openBind) {
      try { const oh = new URL(origin).hostname; if (!allowed.has(oh) && !allowed.has("[" + oh + "]")) { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; } } catch { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
    }
    const client = handleUpgrade(req, socket);
    if (!client) return;
    clients.add(client);
    client.onClose = () => clients.delete(client);
    client.onMessage = async (t) => { if (t === "refresh") { await cockpit.refresh(); client.sendJson({ type: "overview", data: await cockpit.overview() }); } };
    client.sendJson({ type: "hello", data: { version: (await import("./state.js")).VERSION } });
    client.sendJson({ type: "overview", data: await cockpit.overview() });
  });

  const heartbeat = setInterval(() => { for (const c of clients) c.ping(); }, 25_000);
  heartbeat.unref?.();

  return {
    server,
    staticDir,
    clients,
    listen(port = opts.port ?? 4173): Promise<{ port: number; url: string }> {
      return new Promise((resolveP, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          const addr = server.address();
          const actual = typeof addr === "object" && addr ? addr.port : port;
          const shown = host === "0.0.0.0" || host === "::" ? "localhost" : host.includes(":") ? "[" + host + "]" : host;
          resolveP({ port: actual, url: "http://" + shown + ":" + actual + "/" });
        });
      });
    },
    async close() {
      clearInterval(heartbeat);
      for (const c of clients) c.close(1001);
      const done = new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections?.();
      await done;
    },
  };
}
