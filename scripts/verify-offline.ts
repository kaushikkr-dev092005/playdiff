/** Runs every local gate without a live key. Stops at the first failure. */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * How to invoke npm without a shell. `npm run` exports npm_execpath on every
 * platform. The path next to the node binary only exists in the Windows
 * layout, and a plain `npm` on PATH covers running this file directly.
 */
function npmCommand(): [string, string[]] {
  const fromEnv = process.env.npm_execpath;
  if (fromEnv && /\.c?js$/.test(fromEnv) && existsSync(fromEnv)) return [process.execPath, [fromEnv]];
  const bundled = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (existsSync(bundled)) return [process.execPath, [bundled]];
  return ["npm", []];
}

const [npmBin, npmArgs] = npmCommand();
const gates = ["format:check", "typecheck", "test", "benchmark", "verify:export", "build", "test:e2e"];
const results: { gate: string; ok: boolean; s: number }[] = [];
for (const g of gates) {
  const t = Date.now();
  console.log(`\n=== npm run ${g}`);
  const r = spawnSync(npmBin, [...npmArgs, "run", g], {
    stdio: g === "benchmark" ? ["ignore", "ignore", "inherit"] : "inherit",
    env: { ...process.env, FIREWORKS_API_KEY: "" },
  });
  if (r.error) console.error(`could not start npm: ${r.error.message}`);
  results.push({ gate: g, ok: r.status === 0, s: Math.round((Date.now() - t) / 1000) });
  if (r.status !== 0) break;
}
console.log("\n" + results.map((r) => `${r.ok ? "PASS" : "FAIL"}  ${r.gate} (${r.s}s)`).join("\n"));
const ok = results.length === gates.length && results.every((r) => r.ok);
console.log(ok ? "\nAll offline gates passed." : "\nOffline verification FAILED.");
process.exit(ok ? 0 : 1);
