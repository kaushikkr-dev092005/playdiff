/**
 * Entry point. Reads configuration from the environment and starts the server.
 * The Fireworks key is read from the environment and never leaves this process.
 */
import { createAppServer } from "./app.ts";
import { createNexusService } from "./nexus/service.ts";
import { fireworksProvider } from "./nexus/provider.ts";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "127.0.0.1";
const KEY = process.env.FIREWORKS_API_KEY?.trim() || null;
const MODEL = process.env.PLAYDIFF_MODEL?.trim() || "auto";

const service = createNexusService({
  provider: KEY ? fireworksProvider(KEY, MODEL) : null,
  requestedModel: MODEL,
  budget: { max: Number(process.env.PLAYDIFF_MAX_CALLS ?? 40), used: 0, maxConcurrent: 2, active: 0, maxRepairsPerDecision: 2 },
  timeoutMs: Number(process.env.PLAYDIFF_TIMEOUT_MS ?? 45000),
  log: (e) => console.log(JSON.stringify({ t: new Date().toISOString(), ...e })),
});

const server = createAppServer({
  service,
  dist: process.env.PLAYDIFF_DIST ?? "dist",
  ratePerMin: Number(process.env.PLAYDIFF_RATE_PER_MIN ?? 6),
  allowedHosts: [HOST, ...(process.env.PLAYDIFF_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim())].filter((h) => h && h !== "0.0.0.0" && h !== "::"),
});

server.listen(PORT, HOST, () => {
  console.log(`PlayDiff server on http://${HOST}:${PORT}  (live Nexus: ${KEY ? `configured, model "${MODEL}"` : "not configured"})`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
