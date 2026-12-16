/**
 * Full upstream Vitest suite on a clean baseline and on the final patch, run
 * one after the other in fresh worktrees. Failures are compared by test
 * file + name (worktree paths removed) and failure messages are kept.
 *
 *   npx tsx integrations/excalidraw/suite.ts [--runs 1]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { excalidrawIntegration as X, git, pm, SHA } from "./integration.ts";

const argv = process.argv.slice(2);
const runs = Number(argv[argv.indexOf("--runs") + 1] ?? 1) || 1;
const dir = resolve("artifacts/excalidraw");
const patch = readFileSync(join(dir, "patches", "final.patch"), "utf8");

type Suite = {
  label: string;
  run: number;
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  ms: number;
  failures: { test: string; message: string }[];
};

async function suite(label: string, withPatch: boolean, run: number): Promise<Suite> {
  const ws = await X.launch(`suite-${label}-${run}`);
  if (withPatch) {
    writeFileSync(join(ws.dir, ".final.patch"), patch);
    if (git(["apply", join(ws.dir, ".final.patch")], ws.dir).code !== 0) throw new Error("final.patch does not apply");
  }
  const out = join(ws.dir, ".suite.json");
  const r = await pm(["exec", "vitest", "run", "--reporter=json", `--outputFile=${out}`], ws.dir, 60 * 60_000);
  const root = ws.dir.replace(/\\/g, "/");
  const j = JSON.parse(readFileSync(out, "utf8")) as {
    numPassedTests: number;
    numFailedTests: number;
    numPendingTests: number;
    numTodoTests: number;
    numTotalTests: number;
    testResults: { name: string; assertionResults: { status: string; fullName: string; failureMessages: string[] }[] }[];
  };
  const failures = j.testResults.flatMap((f) =>
    f.assertionResults
      .filter((a) => a.status === "failed")
      .map((a) => ({
        test: `${f.name.replace(/\\/g, "/").replace(root + "/", "")} › ${a.fullName}`,
        message: (a.failureMessages[0] ?? "").split("\n").slice(0, 3).join(" ").slice(0, 300),
      })),
  );
  X.dispose(ws);
  return {
    label,
    run,
    passed: j.numPassedTests,
    failed: j.numFailedTests,
    skipped: j.numPendingTests + j.numTodoTests,
    total: j.numTotalTests,
    ms: r.ms,
    failures,
  };
}

const results: Suite[] = [];
for (let i = 1; i <= runs; i++) {
  for (const [label, withPatch] of [
    ["baseline", false],
    ["final", true],
  ] as const) {
    const s = await suite(label, withPatch, i);
    results.push(s);
    console.log(`${label} run ${i}: ${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped of ${s.total} (${Math.round(s.ms / 1000)}s)`);
    for (const f of s.failures) console.log(`   ✗ ${f.test}\n     ${f.message}`);
  }
}
const failedIn = (label: string) => new Set(results.filter((r) => r.label === label).flatMap((r) => r.failures.map((f) => f.test)));
const base = failedIn("baseline");
const fin = failedIn("final");
const report = {
  at: new Date().toISOString(),
  commit: SHA,
  runs,
  results,
  failedOnlyWithPatch: [...fin].filter((t) => !base.has(t)),
  failedOnlyOnBaseline: [...base].filter((t) => !fin.has(t)),
  note: "Tests failing on the clean baseline are pre-existing in this environment (Windows, Node 26). Only failures that never occur on the baseline count against the patch.",
};
writeFileSync(join(dir, "full-suite.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`\nfailed only with the patch: ${report.failedOnlyWithPatch.length ? report.failedOnlyWithPatch.join("; ") : "none"}`);
