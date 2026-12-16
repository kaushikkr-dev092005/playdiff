/**
 * Reruns every test file that failed in either full-suite run, on both the
 * clean baseline and the final patch, so load-related flakes can be told
 * apart from real regressions. Reads and extends artifacts/excalidraw/full-suite.json.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { excalidrawIntegration as X, git } from "./integration.ts";

const dir = resolve("artifacts/excalidraw");
const report = JSON.parse(readFileSync(join(dir, "full-suite.json"), "utf8"));
const files = [...new Set((report.results as { failures: { test: string }[] }[]).flatMap((r) => r.failures.map((f) => f.test.split(" › ")[0]!)))].sort();
const patch = readFileSync(join(dir, "patches", "final.patch"), "utf8");
const rerun: Record<string, unknown> = {};
for (const [label, withPatch] of [
  ["baseline", false],
  ["final", true],
] as const) {
  const ws = await X.launch(`rerun-${label}`);
  if (withPatch) {
    writeFileSync(join(ws.dir, ".final.patch"), patch);
    if (git(["apply", join(ws.dir, ".final.patch")], ws.dir).code !== 0) throw new Error("final.patch does not apply");
  }
  const rows = [];
  for (const f of files) {
    const r = await X.runNativeTest(ws, f);
    rows.push({ file: f, status: r.status, passed: r.passed, failed: r.failed, skipped: r.skipped, failedNames: r.failedNames });
    console.log(`${label}  ${f}: ${r.status} (${r.passed} passed, ${r.failed} failed)`);
  }
  rerun[label] = rows;
  X.dispose(ws);
}
report.rerunOfFailedFiles = { at: new Date().toISOString(), files, ...rerun };
writeFileSync(join(dir, "full-suite.json"), JSON.stringify(report, null, 2) + "\n");
