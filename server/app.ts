/**
 * Small same-origin server: serves the built studio and three API routes.
 * Built as a factory so tests can run it on a random port.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import type { createNexusService } from "./nexus/service.ts";

export type AppConfig = {
  service: ReturnType<typeof createNexusService>;
  dist: string;
  ratePerMin: number;
  /** Host names (no port) that may call the model-backed routes. Loopback names are always allowed. */
  allowedHosts: readonly string[];
};

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const MAX_TRACKED_CLIENTS = 10_000;

/** Lower-cased host name from a `host[:port]` value, or null if it is not one. */
export function hostName(value: string | undefined): string | null {
  if (!value || /[/\\?#@\s]/.test(value)) return null;
  // A bare IPv6 address (as given in HOST) needs brackets to parse.
  const authority = !value.startsWith("[") && (value.match(/:/g)?.length ?? 0) > 1 ? `[${value}]` : value;
  try {
    return new URL(`http://${authority}`).hostname.replace(/\.$/, "") || null;
  } catch {
    return null;
  }
}

/** Sliding one-minute window per client, with bounded memory. */
export function createRateLimiter(limit: number, clock: () => number = Date.now, maxClients = MAX_TRACKED_CLIENTS) {
  // Whole requests only: a fractional limit must round down, or the trimmed list below could never reach it.
  const perMin = Math.floor(limit);
  const hits = new Map<string, number[]>();
  return {
    size: () => hits.size,
    limited(client: string): boolean {
      const now = clock();
      if (!hits.has(client) && hits.size >= maxClients) {
        for (const [k, times] of hits) if (now - times[times.length - 1]! >= 60_000) hits.delete(k);
        if (hits.size >= maxClients) hits.delete(hits.keys().next().value!);
      }
      const list = (hits.get(client) ?? []).filter((t) => now - t < 60_000);
      const over = list.length >= perMin;
      list.push(now);
      // Only the newest perMin timestamps can affect a future answer.
      hits.set(client, list.slice(-Math.max(1, perMin)));
      return over;
    },
  };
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
  if (res.headersSent) return void res.end();
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...SECURITY });
  res.end(JSON.stringify(body));
}

const failure = (type: string, message: string) => ({ ok: false, error: { type, message } });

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

export function createAppServer(cfg: AppConfig): Server {
  const dist = resolve(cfg.dist);
  const limiter = createRateLimiter(cfg.ratePerMin);
  const allowed = new Set([...LOOPBACK_HOSTS, ...cfg.allowedHosts.map(hostName).filter((h): h is string => h !== null)]);

  async function handleApi(req: IncomingMessage, res: ServerResponse, path: string) {
    if (path === "/api/status" && req.method === "GET") return send(res, 200, { ...cfg.service.status(), version: "0.1.0" });
    if (req.method !== "POST" || (path !== "/api/nexus/propose" && path !== "/api/nexus/repair")) return send(res, 404, failure("not_found", "Not found"));
    // Origin-vs-Host alone does not stop DNS rebinding, where the attacker controls both.
    const host = hostName(req.headers.host);
    if (!host || !allowed.has(host)) return send(res, 403, failure("forbidden", "This host name is not allowed. Add it to PLAYDIFF_ALLOWED_HOSTS."));
    if (!sameOrigin(req)) return send(res, 403, failure("forbidden", "Cross-origin requests are not allowed"));
    const client = req.socket.remoteAddress ?? "?";
    if (limiter.limited(client)) return send(res, 429, failure("rate_limited", "Too many requests; try again in a minute"));
    let body: unknown;
    try {
      body = await readBody(req);
    } catch {
      return send(res, 400, failure("bad_request", "Body must be JSON under 64 KB"));
    }
    const ac = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });
    const out = path.endsWith("propose") ? await cfg.service.propose(body, ac.signal) : await cfg.service.repair(body, ac.signal, client);
    send(res, out.ok ? 200 : out.error.type === "bad_request" ? 400 : 200, out);
  }

  async function handleStatic(res: ServerResponse, path: string) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return send(res, 400, failure("bad_request", "Malformed URL"));
    }
    if (decoded.includes("\0")) return send(res, 400, failure("bad_request", "Malformed URL"));
    const safe = normalize(decoded).replace(/^([/\\])+/, "");
    let file = join(dist, safe);
    if (file !== dist && !file.startsWith(dist + sep)) return send(res, 403, failure("forbidden", "Forbidden"));
    try {
      const st = await stat(file);
      if (st.isDirectory()) file = join(file, "index.html");
    } catch {
      file = join(dist, "index.html");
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
      res.writeHead(404, { "content-type": "text/plain", ...SECURITY });
      res.end("Build the studio first: npm run build");
    }
  }

  return createServer((req, res) => {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      return send(res, 400, failure("bad_request", "Malformed URL"));
    }
    const work = pathname.startsWith("/api/") ? handleApi(req, res, pathname) : handleStatic(res, pathname);
    work.catch(() => send(res, 500, failure("server", "Internal error")));
  });
}
