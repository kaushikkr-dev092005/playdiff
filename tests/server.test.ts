import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppServer, createRateLimiter, hostName } from "../server/app.ts";
import { createNexusService } from "../server/nexus/service.ts";

const root = mkdtempSync(join(tmpdir(), "playdiff-server-"));
const dist = join(root, "dist");
mkdirSync(dist);
writeFileSync(join(dist, "index.html"), "<h1>studio</h1>");
writeFileSync(join(dist, "app.js"), "// asset");
mkdirSync(join(root, "dist-secret"));
writeFileSync(join(root, "dist-secret", "key.txt"), "TOP SECRET");

let calls = 0;
const service = createNexusService({
  provider: async () => {
    calls++;
    return { content: JSON.stringify({ interpretations: [] }), model: "mock", usage: null };
  },
  requestedModel: "mock",
  budget: { max: 1000, used: 0, maxConcurrent: 2, active: 0, maxRepairsPerDecision: 2 },
  timeoutMs: 1000,
});
const server = createAppServer({ service, dist, ratePerMin: 1000, allowedHosts: ["playdiff.example.com"] });
let port = 0;

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

/** Sends the request line verbatim; fetch() would normalize the malformed paths away. */
function raw(path: string): Promise<string> {
  return new Promise((res, rej) => {
    const s = connect(port, "127.0.0.1", () => s.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
    let out = "";
    s.on("data", (d) => (out += d));
    s.on("end", () => res(out));
    s.on("error", rej);
  });
}

function propose(headers: Record<string, string>): Promise<number> {
  return new Promise((res, rej) => {
    const req = request(
      { host: "127.0.0.1", port, path: "/api/nexus/propose", method: "POST", headers: { "content-type": "application/json", ...headers } },
      (r) => {
        r.resume();
        r.on("end", () => res(r.statusCode!));
      },
    );
    req.on("error", rej);
    req.end(JSON.stringify({ appId: "pitlane", requirement: "add undo", count: 2 }));
  });
}

describe("static serving", () => {
  for (const path of ["/%", "/%E0%A4%A", "/a%00b", "//", "///", "//["]) {
    it(`answers 400 to ${JSON.stringify(path)} and keeps serving`, async () => {
      expect(await raw(path)).toMatch(/^HTTP\/1\.1 400 /);
      expect(await raw("/")).toContain("<h1>studio</h1>");
    });
  }
  for (const path of ["/../dist-secret/key.txt", "/..%2fdist-secret%2fkey.txt", "/%2e%2e/dist-secret/key.txt", "/..%5cdist-secret%5ckey.txt"]) {
    it(`does not serve files outside dist for ${path}`, async () => {
      expect(await raw(path)).not.toContain("TOP SECRET");
    });
  }
  it("serves assets and falls back to index.html for app routes", async () => {
    expect(await raw("/app.js")).toContain("// asset");
    expect(await raw("/some/route")).toContain("<h1>studio</h1>");
  });
});

describe("model-backed routes", () => {
  it.each([
    ["DNS rebinding: foreign host with matching origin", { host: "evil.example:8787", origin: "http://evil.example:8787" }],
    ["foreign host without origin", { host: "evil.example" }],
    ["lookalike host", { host: "localhost.evil.example" }],
    ["allowed host, foreign origin", { host: "localhost:8787", origin: "http://evil.example" }],
  ])("rejects %s before calling the provider", async (_name, headers) => {
    const before = calls;
    expect(await propose(headers as Record<string, string>)).toBe(403);
    expect(calls).toBe(before);
  });

  it.each([
    ["loopback IP", { host: "127.0.0.1:8787", origin: "http://127.0.0.1:8787" }],
    ["dev proxy", { host: "localhost:5173", origin: "http://localhost:5173" }],
    ["IPv6 loopback", { host: "[::1]:8787", origin: "http://[::1]:8787" }],
    ["configured deployment host", { host: "playdiff.example.com", origin: "https://playdiff.example.com" }],
  ])("accepts %s", async (_name, headers) => {
    const before = calls;
    expect(await propose(headers)).toBe(200);
    expect(calls).toBe(before + 1);
  });
});

describe("repair route", () => {
  it("tells the service who is calling, for the per-client repair cap", async () => {
    const clients: (string | undefined)[] = [];
    const spy = createAppServer({
      service: {
        ...service,
        repair: async (_body: unknown, _signal: AbortSignal, client?: string) => (
          clients.push(client),
          { ok: false as const, error: { type: "quota", message: "x" } }
        ),
      },
      dist,
      ratePerMin: 1000,
      allowedHosts: [],
    });
    await new Promise<void>((r) => spy.listen(0, "127.0.0.1", r));
    const res = await fetch(`http://127.0.0.1:${(spy.address() as AddressInfo).port}/api/nexus/repair`, { method: "POST", body: "{}" });
    spy.close();
    expect(res.status).toBe(200);
    expect(clients).toEqual(["127.0.0.1"]);
  });
});

describe("hostName", () => {
  it("strips ports, case and a trailing dot", () => {
    expect(hostName("LocalHost.:5173")).toBe("localhost");
    expect(hostName("::1")).toBe("[::1]");
    expect(hostName("user@evil.example")).toBeNull();
    expect(hostName(undefined)).toBeNull();
  });
});

describe("rate limiter", () => {
  it("allows perMin requests per minute, then recovers", () => {
    let now = 0;
    const l = createRateLimiter(3, () => now);
    expect([1, 2, 3, 4].map(() => l.limited("a"))).toEqual([false, false, false, true]);
    expect(l.limited("b")).toBe(false);
    now = 61_000;
    expect(l.limited("a")).toBe(false);
  });
  it.each([
    [2.5, 2],
    [6.9, 6],
    [1.1, 1],
    [0.5, 0],
  ])("rounds a fractional limit of %s down to %i", (limit, allowed) => {
    const l = createRateLimiter(limit, () => 0);
    const answers = Array.from({ length: 12 }, () => l.limited("a"));
    expect(answers).toEqual(Array.from({ length: 12 }, (_, i) => i >= allowed));
  });
  it("never tracks more than maxClients clients", () => {
    const l = createRateLimiter(3, () => 0, 50);
    for (let i = 0; i < 500; i++) l.limited(`ip-${i}`);
    expect(l.size()).toBe(50);
  });
});
