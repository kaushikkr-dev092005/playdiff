/**
 * Opt-in live smoke test against Fireworks (model "auto" unless PLAYDIFF_MODEL
 * is set). One proposal request per app, so at most 8 calls with retries.
 * Never part of CI. Writes a sanitized report with provenance only.
 *   FIREWORKS_API_KEY=... npm run smoke:live
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fireworksProvider } from "../server/nexus/provider.ts";
import { redactReport, runSmoke } from "./smoke-lib.ts";

// The OpenAI SDK prints response headers when this is set, and a provider could echo the key in one.
delete process.env.OPENAI_LOG;

const key = process.env.FIREWORKS_API_KEY?.trim();
if (!key) {
  console.log("UNVERIFIED: FIREWORKS_API_KEY is not set in this environment. No live call was made.");
  process.exit(2);
}
const model = process.env.PLAYDIFF_MODEL?.trim() || "auto";
const report = redactReport(await runSmoke({ provider: fireworksProvider(key, model), model }), key);

mkdirSync("artifacts/live", { recursive: true });
const file = `artifacts/live/smoke-${report.at}.json`.replace(/:/g, "-");
writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
console.log(`\nsaved ${file}`);
process.exit(report.totals.appsFailed === 0 ? 0 : 1);
