/**
 * Small same-origin server: serves the built studio and three API routes.
 * The Fireworks key is read from the environment and never leaves this process.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { createNexusService } from "./nexus/service.ts";
import { fireworksProvider } from "./nexus/provider.ts";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "127.0.0.1";
const DIST = resolve(process.env.PLAYDIFF_DIST ?? "dist");
const KEY = process.env.FIREWORKS_API_KEY?.trim() || null;
const MODEL = process.env.PLAYDIFF_MODEL?.trim() || "auto";
const RATE_PER_MIN = Number(process.env.PLAYDIFF_RATE_PER_MIN ?? 6);

const service = createNexusService({
  provider: KEY ? fireworksProvider(KEY, MODEL) : null,
  requestedModel: MODEL,
  budget: { max: Number(process.env.PLAYDIFF_MAX_CALLS ?? 40), used: 0, maxConcurrent: 2, active: 0, maxRepairsPerDecision: 2 },
  timeoutMs: Number(process.env.PLAYDIFF_TIMEOUT_MS ?? 45000),
  log: (e) => console.log(JSON.stringify({ t: new Date().toISOString(), ...e })),
});

const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > RATE_PER_MIN;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};
const SECURITY = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

function send(res: ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...SECURITY });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("too large");
    chunks.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin fetches from older browsers and curl
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

async function handleApi(req: IncomingMessage, res: ServerResponse, path: string) {
  if (path === "/api/status" && req.method === "GET") return send(res, 200, { ...service.status(), version: "0.1.0" });
  if (req.method !== "POST" || (path !== "/api/nexus/propose" && path !== "/api/nexus/repair"))
    return send(res, 404, { ok: false, error: { type: "not_found", message: "Not found" } });
  if (!sameOrigin(req)) return send(res, 403, { ok: false, error: { type: "forbidden", message: "Cross-origin requests are not allowed" } });
  const ip = req.socket.remoteAddress ?? "?";
  if (rateLimited(ip)) return send(res, 429, { ok: false, error: { type: "rate_limited", message: "Too many requests; try again in a minute" } });
  let body: unknown;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { ok: false, error: { type: "bad_request", message: "Body must be JSON under 64 KB" } });
  }
  const ac = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) ac.abort();
  });
  const out = path.endsWith("propose") ? await service.propose(body, ac.signal) : await service.repair(body, ac.signal);
  send(res, out.ok ? 200 : out.error.type === "bad_request" ? 400 : 200, out);
}

async function handleStatic(res: ServerResponse, path: string) {
  const safe = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, "");
  let file = join(DIST, safe);
  if (!file.startsWith(DIST)) return send(res, 403, { error: "forbidden" });
  try {
    const st = await stat(file);
    if (st.isDirectory()) file = join(file, "index.html");
  } catch {
    file = join(DIST, "index.html");
  }
  try {
    const data = await readFile(file);
    const ext = extname(file);
    res.writeHead(200, {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "cache-control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
      ...SECURITY,
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Build the studio first: npm run build");
  }
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url.pathname).catch(() => send(res, 500, { ok: false, error: { type: "server", message: "Internal error" } }));
    return;
  }
  void handleStatic(res, url.pathname);
}).listen(PORT, HOST, () => {
  console.log(`PlayDiff server on http://${HOST}:${PORT}  (live Nexus: ${KEY ? `configured, model "${MODEL}"` : "not configured"})`);
});
