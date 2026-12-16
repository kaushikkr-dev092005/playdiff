/**
 * Reproduces an exported Excalidraw result from saved artifacts only: no
 * PlayDiff UI, no hosted service, no model calls. Fails on a stale base or a
 * changed artifact.
 *
 *   npx tsx integrations/excalidraw/verify.ts [artifacts/excalidraw]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sha256Hex } from "../../src/engine/hash.ts";
import { emitRuleModule, X_PATHS } from "../../src/adapters/excalidraw/emit.ts";
import { X_AUTHORED } from "../../src/adapters/excalidraw/policies.ts";
import { excalidrawIntegration as X, git, SHA, writeFiles } from "./integration.ts";

const dir = resolve(process.argv[2] ?? "artifacts/excalidraw");
const evidencePath = join(dir, "evidence.json");
if (!existsSync(evidencePath)) {
  console.error(`No evidence at ${evidencePath}. Run the pipeline first.`);
  process.exit(2);
}
const ev = JSON.parse(readFileSync(evidencePath, "utf8")) as {
  upstream: { commit: string };
  patches: Record<string, { sha256: string }>;
  nativeTest: { sha256: string };
};
const problems: string[] = [];
if (ev.upstream.commit !== SHA) problems.push(`stale base: evidence is for ${ev.upstream.commit}, integration pins ${SHA}`);
const patches: Record<string, string> = {};
for (const [name, meta] of Object.entries(ev.patches)) {
  const p = join(dir, "patches", name);
  if (!existsSync(p)) {
    problems.push(`missing artifact ${name}`);
    continue;
  }
  patches[name] = readFileSync(p, "utf8");
  if (sha256Hex(patches[name]!) !== meta.sha256) problems.push(`changed artifact: ${name} does not match its recorded sha256`);
}
if (problems.length) {
  for (const p of problems) console.error("FAIL  " + p);
  process.exit(1);
}

const steps: { step: string; expected: string; got: string; ok: boolean }[] = [];
async function fresh(label: string, names: string[]) {
  const ws = await X.launch(label);
  for (const n of names) {
    const f = join(ws.dir, `.${n}`);
    writeFileSync(f, patches[n]!);
    const c = git(["apply", "--check", f], ws.dir);
    if (c.code !== 0) throw new Error(`git apply --check ${n}: ${c.out}`);
    git(["apply", f], ws.dir);
  }
  return ws;
}
const expectStep = async (label: string, names: string[], expected: "pass" | "fail-assertion", mutate?: (dir: string) => void) => {
  const ws = await fresh(label, names);
  if (mutate) mutate(ws.dir);
  const r = await X.runNativeTest(ws, X_PATHS.test);
  const ok = r.status === expected && (expected === "pass" || (r.failedNames.length === 1 && r.failedNames[0]!.includes("approved decision")));
  steps.push({ step: label, expected, got: `${r.status} (${r.passed} passed, ${r.failed} failed)`, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}: expected ${expected}, got ${r.status} (${r.passed} passed, ${r.failed} failed)`);
  X.dispose(ws);
};

const testHash = sha256Hex(patches["native-test.patch"]!);
console.log(`base ${SHA.slice(0, 12)} · native-test.patch ${testHash.slice(0, 12)} · final.patch ${sha256Hex(patches["final.patch"]!).slice(0, 12)}`);
await expectStep("A + test", ["native-test.patch", "candidate-A.patch"], "fail-assertion");
await expectStep("B + test", ["native-test.patch", "candidate-B.patch"], "fail-assertion");
await expectStep("final.patch", ["final.patch"], "pass");
await expectStep("final.patch, rule reverted to A", ["final.patch"], "fail-assertion", (d) =>
  writeFiles(d, { [X_PATHS.rule]: emitRuleModule(X_AUTHORED[0]!.expr) }),
);
const ok = steps.every((s) => s.ok);
writeFileSync(join(dir, "reverify.json"), JSON.stringify({ at: new Date().toISOString(), base: SHA, ok, steps }, null, 2) + "\n");
console.log(ok ? "\nFresh checkout verified: fail → fail → pass → fail." : "\nVerification FAILED.");
process.exit(ok ? 0 : 1);
