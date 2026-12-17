/**
 * Excalidraw "Select similar" end-to-end pipeline (compare + verify).
 *
 *   npx tsx integrations/excalidraw/pipeline.ts [--approve R,T] [--rule same-fill-and-outline]
 *       [--decision file.json] [--full] [--build] [--keep]
 *
 * Every native step runs in a fresh git worktree of the pinned upstream commit.
 * Writes artifacts/excalidraw/{evidence.json, patches/*.patch, native/*.json}.
 */
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { explore } from "../../src/engine/explore.ts";
import { runTrace } from "../../src/engine/execute.ts";
import { canonicalJson } from "../../src/engine/canonical.ts";
import { sha256Hex, contentHash } from "../../src/engine/hash.ts";
import { checkCase, type Case } from "../../src/export/assertions.ts";
import { renderProgram, type Expr } from "../../src/policies/language.ts";
import { searchPrograms } from "../../src/policies/search.ts";
import { createExcalidrawAdapter, selectSimilar, type SimilarProgram } from "../../src/adapters/excalidraw/adapter.ts";
import { SIMILAR_LANGUAGE } from "../../src/adapters/excalidraw/language.ts";
import { DEFAULT_X_SPACE, isCandidate, type XAction, type XState } from "../../src/adapters/excalidraw/model.ts";
import { constantIdImpostor, X_AUTHORED } from "../../src/adapters/excalidraw/policies.ts";
import { FIVE_SHAPES, heldOutScenes, probe, ruleCase, rulesConsistentWith, xBaseline, xObservable, X_RULES } from "../../src/adapters/excalidraw/scenes.ts";
import { candidateFiles, emitRuleModule, labelsOf, sceneRows, similarPolicyHash, X_PATHS } from "../../src/adapters/excalidraw/emit.ts";
import { baseFiles, excalidrawIntegration as X, git, pm, upstreamInfo, writeFiles, SHA, manifest, ROOT, type Run } from "./integration.ts";
import { isScene } from "../../src/adapters/excalidraw/schema.ts";
import { compileRule } from "./compile.ts";
import type { NativeObservation, NativeScene, Workspace } from "../../src/sdk/integration.ts";

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(n);
const opt = (n: string) => (argv.indexOf(n) >= 0 ? argv[argv.indexOf(n) + 1] : undefined);
const OUT = join(ROOT, "artifacts", "excalidraw");
mkdirSync(join(OUT, "patches"), { recursive: true });
mkdirSync(join(OUT, "native"), { recursive: true });

const t0 = Date.now();
const timings: Record<string, number> = {};
const log = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${s}`);
const evidence: Record<string, unknown> = {
  schema: "playdiff.evidence/1",
  integration: manifest.id,
  adapter: manifest.adapter,
  upstream: { url: manifest.upstream.url, commit: SHA, license: manifest.upstream.license, copyright: manifest.upstream.copyright },
  startedAt: new Date().toISOString(),
};
const statuses = { simulated: false, observedInExcalidraw: false, nativeTestsPassed: false, freshCheckoutVerified: false };
const save = () => {
  evidence.statuses = statuses;
  evidence.timingsMs = timings;
  writeFileSync(join(OUT, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
};
const fail = (msg: string): never => {
  evidence.stoppedBecause = msg;
  save();
  console.error("STOPPED: " + msg);
  process.exit(1);
};

// ---------------------------------------------------------------- upstream
const info = upstreamInfo();
evidence.environment = info;
if (!info.pinnedPresent) fail(`pinned commit ${SHA} not present in ${info.checkout}`);
log(`upstream ${SHA.slice(0, 12)} · lockfile ${info.lockfileSha256.slice(0, 12)} · checkout ${info.checkoutDirty ? "dirty (not used)" : "clean"}`);
const base = baseFiles();

// ---------------------------------------------------------------- search (simulated)
const adapter = createExcalidrawAdapter(DEFAULT_X_SPACE);
const prog = (expr: Expr): SimilarProgram => ({ kind: "policy", expr });
const cands = X_AUTHORED.map((c) => ({ id: c.id, label: c.label, program: prog(c.expr) }));
const search = explore(adapter, cands, adapter.initial(1), { mode: "shortest", maxEdits: 3, maxProbes: 1, nodeCap: 5000, timeBudgetMs: 5000 });
const witness = search.witnesses[0];
if (!witness) fail("no disagreement found in the bounded scene space");
const minimalState = runTrace(adapter, { initial: adapter.initial(1), actions: witness!.actions.slice(0, -1) }, prog(X_AUTHORED[0]!.expr)).states.at(
  -1,
) as XState;
const predict = (expr: Expr, s: XState) => selectSimilar(s, prog(expr));
const five = FIVE_SHAPES;
const fiveA = labelsOf(five, predict(X_AUTHORED[0]!.expr, five));
const fiveB = labelsOf(five, predict(X_AUTHORED[1]!.expr, five));
evidence.search = {
  config: { maxEdits: 3, maxProbes: 1, fills: DEFAULT_X_SPACE.fills, strokes: DEFAULT_X_SPACE.strokes },
  explored: search.stats.nodes,
  editNodes: search.stats.editNodes,
  probeNodes: search.stats.probeNodes,
  firstSeparatingDepth: search.firstSeparatingDepth,
  shortestProven: search.shortestProven,
  witnesses: search.witnesses.length,
  minimal: {
    label: "minimal separating example (shortest)",
    actions: witness!.actions.map((a) => adapter.describe(a)),
    scene: sceneRows(minimalState),
    groups: witness!.groups.map((g) => ({ candidates: g.candidateIds, selected: labelsOf(minimalState, (g.observed as { selected: string[] }).selected) })),
  },
  richer: {
    label: "richer five-shape example (verified separately, not minimal)",
    scene: sceneRows(five),
    A: fiveA,
    B: fiveB,
    differ: canonicalJson(fiveA) !== canonicalJson(fiveB),
  },
};
statuses.simulated = true;
log(`simulated: shortest disagreement at depth ${search.firstSeparatingDepth} (${search.stats.nodes} nodes); five-shape A=${fiveA} B=${fiveB}`);

// ---------------------------------------------------------------- native observation helpers
const scene = (name: string, s: XState): NativeScene => ({ name, rows: sceneRows(s), reference: labelsOf(s, s.selected) });
const baselineCases = xBaseline();
const heldOut = heldOutScenes();
const observeScenes: { name: string; state: XState }[] = [
  { name: "minimal", state: minimalState },
  { name: "five-shapes", state: five },
  ...baselineCases.map((c) => ({ name: c.id, state: c.initial })),
  ...heldOut.map((h) => ({ name: "heldout: " + h.name, state: h.state })),
];

async function observeCandidate(id: string, expr: Expr) {
  const tL = Date.now();
  const ws = await X.launch(`obs-${id}`);
  log(`  ${id}: fresh worktree + install ${(ws.installMs / 1000).toFixed(0)}s`);
  X.applyCandidate(ws, expr);
  const native = await X.observe(
    ws,
    observeScenes.map((s) => scene(s.name, s.state)),
  );
  const compiled = compileRule(expr);
  const rows = observeScenes.map((s) => {
    const n = native.find((x) => x.name === s.name) as NativeObservation | undefined;
    const predicted = labelsOf(s.state, predict(expr, s.state)).sort();
    const sel = s.state.elements.filter((e) => s.state.selected.includes(e.id));
    const ref = sel.length === 1 && isCandidate(sel[0]!) ? sel[0]! : null;
    const compiledSel = ref
      ? s.state.elements
          .filter((e) => isCandidate(e) && (e.id === ref.id || compiled(e, ref)))
          .map((e) => e.label)
          .sort()
      : labelsOf(s.state, s.state.selected).sort();
    const nat = n ? [...n.selectedLabels].sort() : null;
    const agree = nat !== null && canonicalJson(nat) === canonicalJson(predicted) && canonicalJson(nat) === canonicalJson(compiledSel);
    return {
      scene: s.name,
      predicted,
      compiled: compiledSel,
      native: nat,
      nativeIds: n?.nativeIds ?? null,
      orderUnchanged: n?.orderUnchanged ?? null,
      registered: n?.registered ?? null,
      agree,
    };
  });
  writeFileSync(join(OUT, "native", `observe-${id}.json`), JSON.stringify(rows, null, 2) + "\n");
  X.dispose(ws);
  timings[`observe-${id}`] = Date.now() - tL;
  return rows;
}

// ---------------------------------------------------------------- observe A and B in the real editor
log("observing candidates A and B in the real editor (jsdom, native test harness)");
const observed: Record<string, unknown> = {};
for (const c of X_AUTHORED) {
  const rows = await observeCandidate(c.id, c.expr);
  observed[c.id] = rows;
  const bad = rows.filter((r) => !r.agree);
  if (bad.length) fail(`prediction/compiled/native mismatch for ${c.id}: ${JSON.stringify(bad.slice(0, 2))}`);
  if (rows.some((r) => r.registered !== true || r.orderUnchanged !== true)) fail(`${c.id}: action not registered or document order changed`);
  const m = rows.find((r) => r.scene === "minimal")!;
  const f = rows.find((r) => r.scene === "five-shapes")!;
  log(`  ${c.id}: ${rows.length} scenes agree · minimal=${m.native} · five=${f.native} (native ids ${f.nativeIds?.map((x) => x.slice(0, 6)).join(",")})`);
}
evidence.observedAB = observed;
statuses.observedInExcalidraw = true;

// ---------------------------------------------------------------- decision (human input)
let approvedLabels = (opt("--approve") ?? "R,T")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
let decisionScene = five;
let requirement = "Select shapes that look like this one.";
const decisionFile = opt("--decision");
if (decisionFile) {
  const d = JSON.parse(readFileSync(decisionFile, "utf8")) as { requirement?: string; initial?: XState; assertions?: { path: string; expected: string[] }[] };
  if (!isScene(d.initial) || !Array.isArray(d.assertions?.[0]?.expected)) fail("decision file is not an Excalidraw decision");
  decisionScene = d.initial!;
  approvedLabels = labelsOf(decisionScene, d.assertions![0]!.expected);
  requirement = String(d.requirement ?? requirement).slice(0, 300);
}
const expectedIds = decisionScene.elements
  .filter((e) => approvedLabels.includes(e.label))
  .map((e) => e.id)
  .sort();
if (expectedIds.length !== approvedLabels.length) fail(`unknown labels in --approve: ${approvedLabels.join(",")}`);
const consistent = rulesConsistentWith(decisionScene, expectedIds);
const ruleArg = opt("--rule");
const rule = ruleArg
  ? (consistent.find((r) => r.id === ruleArg) ??
    fail(`rule ${ruleArg} is not consistent with the approved selection ${approvedLabels} (consistent: ${consistent.map((r) => r.id).join(", ") || "none"})`))
  : null;
const decisionId = contentHash({ adapter: manifest.adapter, requirement, scene: decisionScene, approved: expectedIds, rule: rule?.id ?? null });
const decisionCase: Case<XState, XAction> = {
  id: decisionId,
  label: "approved decision",
  initial: decisionScene,
  actions: [probe()],
  assertions: [{ path: "selected", expected: expectedIds }],
};
evidence.decision = {
  id: decisionId,
  requirement,
  approvedLabels,
  consistentRules: consistent.map((r) => r.text),
  confirmedRule: rule?.text ?? null,
  source: decisionFile ? "decision file" : "--approve flag (reference demonstration)",
};
log(`decision ${decisionId.slice(0, 12)}: approve ${approvedLabels.join(",")} · rule ${rule ? rule.id : "none (example only)"}`);

// ---------------------------------------------------------------- local repair through the checked language
const repairCases = [decisionCase, ...baselineCases];
const accept = (expr: Expr) => repairCases.every((c) => checkCase(adapter, xObservable, c, prog(expr)).pass);
const pre = X_AUTHORED.map((c) => ({ id: c.id, pass: checkCase(adapter, xObservable, decisionCase, prog(c.expr)).pass }));
const repair = searchPrograms(SIMILAR_LANGUAGE, accept, { maxSize: 7, maxTried: 50000, timeBudgetMs: 10000 });
if (!repair.found) fail(`local policy search found no program (${repair.tried} tried, size ≤ ${repair.maxSizeSearched})`);
const repaired = repair.found!;
evidence.repair = {
  source: "Local policy search",
  program: repaired,
  rendered: renderProgram(repaired),
  hash: similarPolicyHash(repaired),
  tried: repair.tried,
  alternativesAtSameSize: repair.alternatives.map(renderProgram),
  constraints: repairCases.length,
  candidatesBeforeRepair: pre,
};
log(
  `repair: ${renderProgram(repaired)} (${repair.tried} programs tried) · A ${pre[0]!.pass ? "passes" : "fails"} · B ${pre[1]!.pass ? "passes" : "fails"} the decision`,
);

// held-out (simulated) with negative control
const fiveIdsRT = five.elements.filter((e) => ["R", "T"].includes(e.label)).map((e) => e.id);
const impostor = constantIdImpostor(fiveIdsRT);
const heldRule =
  rule ?? X_RULES.find((r) => canonicalJson(predict(repaired, decisionScene)) === canonicalJson(expectedIds) && r.id === "same-fill-and-outline") ?? null;
const heldRows = heldOut.map((h, i) => {
  const c = rule ? ruleCase(rule, `held-${i}`, h.name, h.state) : null;
  const res = (p: SimilarProgram) => (c ? checkCase(adapter, xObservable, c, p).pass : null);
  return {
    name: h.name,
    expected: c ? labelsOf(h.state, c.assertions[0]!.expected as string[]) : null,
    repair: res(prog(repaired)),
    A: res(prog(X_AUTHORED[0]!.expr)),
    B: res(prog(X_AUTHORED[1]!.expr)),
    impostor: res(impostor.program),
  };
});
const impostorOriginal = checkCase(
  adapter,
  xObservable,
  { ...decisionCase, initial: five, assertions: [{ path: "selected", expected: fiveIdsRT.slice().sort() }] },
  impostor.program,
).pass;
evidence.heldOut = {
  withheldFromSynthesis: true,
  rule: rule?.text ?? null,
  note: rule ? "Expectations from the confirmed rule." : "No rule confirmed: held-out scenes are observed but not scored.",
  rows: heldRows,
  negativeControl: { label: impostor.label, passesOriginalScene: impostorOriginal, failsHeldOut: heldRows.filter((r) => r.impostor === false).length },
};
void heldRule;

// ---------------------------------------------------------------- observe the repair natively
log("observing the repaired candidate in the real editor");
const repairedRows = await observeCandidate("repair", repaired);
if (repairedRows.some((r) => !r.agree)) fail(`repair: prediction/compiled/native mismatch ${JSON.stringify(repairedRows.filter((r) => !r.agree).slice(0, 2))}`);
evidence.observedRepair = repairedRows;

// ---------------------------------------------------------------- patches
const testFile = X.emitNativeTest({ id: decisionId, requirement, initial: decisionScene, expectedIds, rule: rule?.text ?? null });
const files = {
  A: candidateFiles(base, X_AUTHORED[0]!.expr),
  B: candidateFiles(base, X_AUTHORED[1]!.expr),
  repair: candidateFiles(base, repaired),
};
const patches = {
  "candidate-A.patch": await X.patch(files.A),
  "candidate-B.patch": await X.patch(files.B),
  "repair.patch": await X.patch(files.repair),
  "native-test.patch": await X.patch({ [testFile.path]: testFile.content }),
  "final.patch": await X.patch({ ...files.repair, [testFile.path]: testFile.content }),
};
for (const [name, p] of Object.entries(patches)) writeFileSync(join(OUT, "patches", name), p);
const leaks = Object.entries(patches)
  .filter(([, p]) => /playdiff|FIREWORKS|api\.fireworks/i.test(p))
  .map(([n]) => n);
if (leaks.length) fail("PlayDiff or provider references leaked into: " + leaks.join(", "));
evidence.patches = Object.fromEntries(
  Object.entries(patches).map(([n, p]) => [
    n,
    { sha256: sha256Hex(p), lines: p.split("\n").length, files: [...p.matchAll(/^diff --git a\/(\S+)/gm)].map((m) => m[1]) },
  ]),
);
evidence.nativeTest = { path: testFile.path, sha256: sha256Hex(testFile.content) };
log(`patches written (final ${sha256Hex(patches["final.patch"]).slice(0, 12)}; native test ${sha256Hex(testFile.content).slice(0, 12)})`);

// ---------------------------------------------------------------- verify in fresh checkouts: fail → fail → pass → fail
async function freshWith(label: string, patchNames: (keyof typeof patches)[]): Promise<Workspace> {
  const ws = await X.launch(label);
  for (const n of patchNames) {
    const file = join(ws.dir, `.${n}`);
    writeFileSync(file, patches[n]);
    const chk = git(["apply", "--check", file], ws.dir);
    if (chk.code !== 0) fail(`git apply --check ${n} failed in ${label}: ${chk.out}`);
    const ap = git(["apply", file], ws.dir);
    if (ap.code !== 0) fail(`git apply ${n} failed: ${ap.out}`);
  }
  return ws;
}

const sequence: { step: string; expected: string; status: string; passed: number; failed: number; skipped: number; failedNames: string[]; ms: number }[] = [];
const record = (step: string, expected: string, r: Awaited<ReturnType<typeof X.runNativeTest>>) => {
  sequence.push({ step, expected, status: r.status, passed: r.passed, failed: r.failed, skipped: r.skipped, failedNames: r.failedNames, ms: r.ms });
  log(`  ${step}: ${r.status} (${r.passed} passed, ${r.failed} failed${r.failedNames.length ? ": " + r.failedNames.join("; ") : ""})`);
  if (r.status === "fail-infra" || r.status === "timeout") log("    " + r.excerpt.slice(0, 600).replace(/\n/g, "\n    "));
};
log("verify: fail → fail → pass → fail in fresh worktrees");
const onlyDecisionFailed = (names: string[]) => names.length === 1 && names[0]!.includes("approved decision");
{
  const ws = await freshWith("verify-A", ["native-test.patch", "candidate-A.patch"]);
  record("A + native test", "fail-assertion", await X.runNativeTest(ws, X_PATHS.test));
  X.dispose(ws);
}
{
  const ws = await freshWith("verify-B", ["native-test.patch", "candidate-B.patch"]);
  record("B + native test", "fail-assertion", await X.runNativeTest(ws, X_PATHS.test));
  X.dispose(ws);
}
let finalWs: Workspace;
{
  finalWs = await freshWith("verify-final", ["final.patch"]);
  record("repair + native test (final.patch)", "pass", await X.runNativeTest(finalWs, X_PATHS.test));
}
const checks: Record<string, unknown> = {};
{
  // typecheck and upstream selection tests on the final tree
  const tc = await pm(["test:typecheck"], finalWs.dir, 20 * 60_000);
  checks.typecheck = { code: tc.code, ms: tc.ms, timedOut: tc.timedOut, excerpt: tc.code ? tc.out.slice(-1500) : "" };
  log(`  typecheck (tsc, whole repo): ${tc.code === 0 ? "pass" : "FAIL"} in ${(tc.ms / 1000).toFixed(0)}s`);
  const sel = await X.runNativeTest(finalWs, "packages/excalidraw/tests/selection.test.tsx");
  checks.selectionTests = sel;
  log(`  upstream selection.test.tsx: ${sel.status} (${sel.passed} passed, ${sel.failed} failed, ${sel.skipped} skipped)`);
  const ctx = await X.runNativeTest(finalWs, "packages/excalidraw/tests/contextmenu.test.tsx");
  checks.contextMenuTests = ctx;
  log(`  upstream contextmenu.test.tsx: ${ctx.status} (${ctx.passed} passed, ${ctx.failed} failed)`);
  if (flag("--build")) {
    const b = await pm(["build:excalidraw"], finalWs.dir, 20 * 60_000);
    checks.build = { command: "pnpm build:excalidraw", code: b.code, ms: b.ms, excerpt: b.code ? b.out.slice(-1200) : "" };
    log(`  production package build: ${b.code === 0 ? "pass" : "FAIL"} in ${(b.ms / 1000).toFixed(0)}s`);
  }
}
{
  // intentional revert: restore candidate A's rule, keep the test
  writeFiles(finalWs.dir, { [X_PATHS.rule]: emitRuleModule(X_AUTHORED[0]!.expr) });
  record("revert rule to A, test kept", "fail-assertion", await X.runNativeTest(finalWs, X_PATHS.test));
  // Restore the repaired rule so the optional full suite runs on the real final tree.
  writeFiles(finalWs.dir, { [X_PATHS.rule]: emitRuleModule(repaired) });
}
const seqOk =
  sequence.length === 4 &&
  sequence[0]!.status === "fail-assertion" &&
  onlyDecisionFailed(sequence[0]!.failedNames) &&
  sequence[1]!.status === "fail-assertion" &&
  onlyDecisionFailed(sequence[1]!.failedNames) &&
  sequence[2]!.status === "pass" &&
  sequence[3]!.status === "fail-assertion" &&
  onlyDecisionFailed(sequence[3]!.failedNames);
evidence.verification = { sequence, required: "fail → fail → pass → fail", ok: seqOk, checks };
statuses.nativeTestsPassed = sequence[2]?.status === "pass";
statuses.freshCheckoutVerified = seqOk && (checks.typecheck as { code: number }).code === 0;

// ---------------------------------------------------------------- optional full suite vs clean baseline
async function fullSuite(ws: Workspace, label: string) {
  const out = join(ws.dir, ".playdiff-suite.json");
  const r: Run = await pm(["exec", "vitest", "run", "--reporter=json", `--outputFile=${out}`], ws.dir, 60 * 60_000);
  try {
    const j = JSON.parse(readFileSync(out, "utf8")) as {
      numPassedTests: number;
      numFailedTests: number;
      numPendingTests: number;
      numTodoTests: number;
      numTotalTests: number;
      testResults: { name: string; status: string; assertionResults: { status: string; fullName: string }[] }[];
    };
    const failedNames = j.testResults.flatMap((f) =>
      f.assertionResults
        .filter((a) => a.status === "failed")
        .map((a) => `${f.name.replace(/\\/g, "/").replace(ws.dir.replace(/\\/g, "/") + "/", "")} › ${a.fullName}`),
    );
    return {
      label,
      passed: j.numPassedTests,
      failed: j.numFailedTests,
      skipped: j.numPendingTests + j.numTodoTests,
      total: j.numTotalTests,
      failedNames,
      ms: r.ms,
    };
  } catch {
    return { label, error: "no JSON report", code: r.code, ms: r.ms, excerpt: r.out.slice(-1000) };
  }
}
if (flag("--full")) {
  log("full upstream suite on the final tree and on a clean baseline (this takes a while)");
  const finalSuite = await fullSuite(finalWs, "final");
  const baseWs = await X.launch("baseline-suite");
  const baseSuite = await fullSuite(baseWs, "clean baseline");
  X.dispose(baseWs);
  const fNames = new Set((finalSuite as { failedNames?: string[] }).failedNames ?? []);
  const bNames = new Set((baseSuite as { failedNames?: string[] }).failedNames ?? []);
  evidence.fullSuite = {
    final: finalSuite,
    baseline: baseSuite,
    newFailures: [...fNames].filter((n) => !bNames.has(n)),
    fixedFailures: [...bNames].filter((n) => !fNames.has(n)),
  };
  log(`  final: ${JSON.stringify({ ...finalSuite, failedNames: undefined })}`);
  log(`  baseline: ${JSON.stringify({ ...baseSuite, failedNames: undefined })}`);
} else {
  evidence.fullSuite = { notRun: "pass --full to run the complete upstream suite against a clean baseline" };
}
if (!flag("--keep")) X.dispose(finalWs);

evidence.finishedAt = new Date().toISOString();
evidence.reproduce = [
  "npm ci",
  "git clone https://github.com/excalidraw/excalidraw.git .work/excalidraw",
  `git -C .work/excalidraw checkout ${SHA}`,
  "npx tsx integrations/excalidraw/pipeline.ts --approve R,T --rule same-fill-and-outline --full",
];
save();
log(`statuses: ${JSON.stringify(statuses)}`);
log(`evidence: artifacts/excalidraw/evidence.json`);
if (!seqOk) process.exit(1);
