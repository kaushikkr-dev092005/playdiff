/** Runs every local gate without a live key. Stops at the first failure. */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { dirname } from "node:path";

const npmCli = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
const gates = ["format:check", "typecheck", "test", "benchmark", "verify:export", "build", "test:e2e"];
const results: { gate: string; ok: boolean; s: number }[] = [];
for (const g of gates) {
  const t = Date.now();
  console.log(`\n=== npm run ${g}`);
  const r = spawnSync(process.execPath, [npmCli, "run", g], {
    stdio: g === "benchmark" ? ["ignore", "ignore", "inherit"] : "inherit",
    env: { ...process.env, FIREWORKS_API_KEY: "" },
  });
  results.push({ gate: g, ok: r.status === 0, s: Math.round((Date.now() - t) / 1000) });
  if (r.status !== 0) break;
}
console.log("\n" + results.map((r) => `${r.ok ? "PASS" : "FAIL"}  ${r.gate} (${r.s}s)`).join("\n"));
const ok = results.length === gates.length && results.every((r) => r.ok);
console.log(ok ? "\nAll offline gates passed." : "\nOffline verification FAILED.");
process.exit(ok ? 0 : 1);
