/**
 * Verifies the exported artifact end to end, in fresh temporary copies of the
 * documented clean base (examples/pitlane-app):
 *   1. base + generated test only           -> test must FAIL on an assertion (red before repair)
 *   2. base + full patch (test + repaired C) -> typecheck and all tests PASS (green)
 *   3. full patch, then undo.ts reverted      -> FAIL on an assertion (red on intentional revert)
 *   4. full patch, undo.ts replaced by B      -> FAIL on an assertion
 *   5. "Keep A" decision                      -> patch adds only a test, which passes on the base
 * Also checks that exported files have no dependency on PlayDiff or a Fireworks key.
 * Writes artifacts/pitlane/* and artifacts/verify-export.json.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { buildPitlaneExport, PITLANE_BASE_PATHS } from "../src/adapters/pitlane/export.ts";
import { emitUndoModule } from "../src/adapters/pitlane/emit.ts";
import { DEFAULT_SPACE } from "../src/adapters/pitlane/model.ts";
import { AUTHORED_PAIR, SNAPSHOT_UNDO } from "../src/adapters/pitlane/policies.ts";
import { discover, makePitDecision, repairLocally } from "../src/adapters/pitlane/session.ts";
import { generateDecisionTest } from "../src/adapters/pitlane/export.ts";
import type { PitAction } from "../src/adapters/pitlane/model.ts";
import { SIMPLE_APPS } from "./verify-simple-apps.ts";
import { finalizeDecision } from "../src/export/decision.ts";
import { sha256Hex } from "../src/engine/hash.ts";

const ROOT = resolve(".");
const BASE_DIR = join(ROOT, "examples", "pitlane-app");
const base = Object.fromEntries(PITLANE_BASE_PATHS.map((p) => [p, readFileSync(join(BASE_DIR, p), "utf8")]));

type Step = { name: string; expect: "pass" | "fail-assertion"; ok: boolean; detail: string; ms: number };
const steps: Step[] = [];

function sh(cwd: string, cmd: string, args: string[]) {
  const t = Date.now();
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    shell: false,
    env: { ...process.env, FIREWORKS_API_KEY: "", CI: "1", NO_COLOR: "1", FORCE_COLOR: "0" },
  });
  return { code: r.status ?? -1, out: (r.stdout ?? "") + (r.stderr ?? ""), ms: Date.now() - t };
}

function freshCopy(label: string, baseDir = BASE_DIR, paths: readonly string[] = PITLANE_BASE_PATHS): string {
  const dir = mkdtempSync(join(tmpdir(), `playdiff-${label}-`));
  for (const p of paths) {
    if (!existsSync(join(baseDir, p))) continue;
    mkdirSync(join(dir, p, ".."), { recursive: true });
    cpSync(join(baseDir, p), join(dir, p));
  }
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  const git = (...a: string[]) => sh(dir, "git", ["-c", "user.name=PlayDiff Verify", "-c", "user.email=verify@localhost", "-c", "core.autocrlf=false", ...a]);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "clean base");
  // Reuse the pinned toolchain from this checkout (same typescript and vitest versions as the example lockfile).
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "junction");
  return dir;
}

function applyPatch(dir: string, patch: string): { ok: boolean; out: string } {
  writeFileSync(join(dir, "playdiff.patch"), patch);
  const check = sh(dir, "git", ["apply", "--check", "playdiff.patch"]);
  if (check.code !== 0) return { ok: false, out: check.out };
  const apply = sh(dir, "git", ["apply", "playdiff.patch"]);
  return { ok: apply.code === 0, out: apply.out };
}

const tsc = (dir: string) => sh(dir, process.execPath, [join(ROOT, "node_modules", "typescript", "bin", "tsc"), "--noEmit", "-p", "."]);
const vitest = (dir: string) => sh(dir, process.execPath, [join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--reporter=verbose"]);

function expectAssertionFailure(dir: string, name: string) {
  const t = tsc(dir);
  if (t.code !== 0) {
    steps.push({
      name,
      expect: "fail-assertion",
      ok: false,
      detail: "typecheck failed, so a failure would not be an assertion:\n" + t.out.slice(0, 800),
      ms: t.ms,
    });
    return;
  }
  const v = vitest(dir);
  const assertion = /AssertionError|expected .* to (deeply )?equal/i.test(v.out);
  const infra = /Cannot find module|Failed to load|SyntaxError|ERR_MODULE_NOT_FOUND|Transform failed/i.test(v.out);
  const baselinePassed = /baseline\.test\.ts/.test(v.out) && !/FAIL\s+tests\/baseline/.test(v.out);
  const ok = v.code !== 0 && assertion && !infra && baselinePassed;
  steps.push({ name, expect: "fail-assertion", ok, detail: summarize(v.out), ms: t.ms + v.ms });
}

function expectPass(dir: string, name: string) {
  const t = tsc(dir);
  const v = t.code === 0 ? vitest(dir) : { code: -1, out: "skipped: typecheck failed\n" + t.out, ms: 0 };
  steps.push({ name, expect: "pass", ok: t.code === 0 && v.code === 0, detail: summarize(v.out), ms: t.ms + v.ms });
}

function summarize(out: string): string {
  const lines = out.split(/\r?\n/);
  const keep = lines.filter((l) => /✓|✗|×|FAIL|PASS|Tests|Test Files|AssertionError|Expected|Received|expected/.test(l));
  return keep.slice(0, 30).join("\n");
}

// ---- Build the reference decision exactly as the studio does -----------------
const disc = discover(DEFAULT_SPACE, AUTHORED_PAIR);
if (!disc.featured) throw new Error("no disagreement found");
const actions = disc.featured.actions as PitAction[];
const left = DEFAULT_SPACE.positionSlots[0]!.at;
const decision = makePitDecision({
  requirement: "Add Undo to my shared design board.",
  initial: disc.initial,
  actions,
  assertions: [
    { path: "car-07.position", expected: left },
    { path: "car-07.paint", expected: "orange" },
  ],
  choice: { kind: "neither", candidateId: null },
  candidates: AUTHORED_PAIR,
  selected: null,
  rule: null,
  provenance: { mode: "local", source: "local-search", requestedModel: null, returnedModel: null, generationMs: null, note: "Local policy search" },
  base,
  now: "2026-12-15T00:00:00.000Z",
});
const repair = repairLocally(DEFAULT_SPACE, [decision]);
if (!repair.proposal) throw new Error("local repair found no proposal");
const exp = buildPitlaneExport(base, decision, repair.proposal.expr);
const testOnly = buildPitlaneExport(base, decision, null);

// ---- Run the gates --------------------------------------------------------------
const results: Record<string, unknown> = {};
{
  const dir = freshCopy("red");
  const a = applyPatch(dir, testOnly.patch);
  steps.push({ name: "git apply --check + apply (test only)", expect: "pass", ok: a.ok, detail: a.out, ms: 0 });
  expectAssertionFailure(dir, "red before repair: base Undo (Version A) + new test");
  rmSync(dir, { recursive: true, force: true });
}
{
  const dir = freshCopy("green");
  const a = applyPatch(dir, exp.patch);
  steps.push({ name: "git apply --check + apply (full patch)", expect: "pass", ok: a.ok, detail: a.out, ms: 0 });
  expectPass(dir, "green after repair: typecheck + all tests with Version C");
  writeFileSync(join(dir, "src", "undo.ts"), base["src/undo.ts"]!);
  expectAssertionFailure(dir, "red on intentional revert: undo.ts restored to base, test kept");
  writeFileSync(join(dir, "src", "undo.ts"), emitUndoModule(SNAPSHOT_UNDO));
  expectAssertionFailure(dir, "red with Version B swapped in, test kept");
  rmSync(dir, { recursive: true, force: true });
}
{
  const keepA = makePitDecision({
    requirement: "Add Undo to my shared design board.",
    initial: disc.initial,
    actions,
    assertions: [
      { path: "car-07.position", expected: DEFAULT_SPACE.positionSlots[1]!.at },
      { path: "car-07.paint", expected: "blue" },
    ],
    choice: { kind: "candidate", candidateId: "A" },
    candidates: AUTHORED_PAIR,
    selected: AUTHORED_PAIR[0]!,
    rule: null,
    provenance: { mode: "local", source: "authored", requestedModel: null, returnedModel: null, generationMs: null, note: "Kept A" },
    base,
    now: "2026-12-15T00:00:00.000Z",
  });
  const e = buildPitlaneExport(base, keepA, AUTHORED_PAIR[0]!.expr);
  results.keepA = { changesUndo: e.undoModule?.changed ?? false };
  const dir = freshCopy("keepA");
  const a = applyPatch(dir, e.patch);
  steps.push({ name: "Keep A: patch adds only the test", expect: "pass", ok: a.ok && !(e.undoModule?.changed ?? false), detail: a.out, ms: 0 });
  expectPass(dir, "Keep A: locked test passes on the unchanged base");
  writeFileSync(join(dir, "src", "undo.ts"), emitUndoModule(SNAPSHOT_UNDO));
  expectAssertionFailure(dir, "Keep A: swapping in Version B breaks the locked test");
  rmSync(dir, { recursive: true, force: true });
}

// ---- Cart and Calendar: same decision format, same exporter, same gates --------------
for (const app of SIMPLE_APPS) {
  const appBase = Object.fromEntries(app.paths.map((p) => [p, readFileSync(join(app.dir, p), "utf8")]));
  const d = finalizeDecision({
    revision: 1,
    supersedes: null,
    adapter: { id: app.id, version: app.version },
    requirement: app.requirement,
    initial: app.initial,
    actions: app.actions,
    assertions: app.assertions,
    choice: { kind: "neither", candidateId: null },
    candidates: [],
    selected: null,
    rule: app.rule,
    provenance: { mode: "local", source: "local-search", requestedModel: null, returnedModel: null, generationMs: null, note: "Local policy search" },
    baseFiles: Object.fromEntries(Object.entries(appBase).map(([p, t]) => [p, sha256Hex(t)])),
    testHash: null,
    createdAt: "2026-12-15T00:00:00.000Z",
  });
  const r = app.repair(d);
  if (!r) {
    steps.push({ name: `${app.id}: local repair finds a program`, expect: "pass", ok: false, detail: "no program", ms: 0 });
    continue;
  }
  const e = app.exportFn(appBase, d, r);
  const t = app.exportFn(appBase, d, null);
  {
    const dir = freshCopy(`${app.id}-red`, app.dir, app.paths);
    const a = applyPatch(dir, t.patch);
    steps.push({ name: `${app.id}: apply test only`, expect: "pass", ok: a.ok, detail: a.out, ms: 0 });
    expectAssertionFailure(dir, `${app.id}: red before repair`);
    rmSync(dir, { recursive: true, force: true });
  }
  {
    const dir = freshCopy(`${app.id}-green`, app.dir, app.paths);
    const a = applyPatch(dir, e.patch);
    steps.push({ name: `${app.id}: apply full patch`, expect: "pass", ok: a.ok, detail: a.out, ms: 0 });
    expectPass(dir, `${app.id}: green after repair`);
    writeFileSync(join(dir, app.rulePath), appBase[app.rulePath]!);
    expectAssertionFailure(dir, `${app.id}: red on intentional revert`);
    rmSync(dir, { recursive: true, force: true });
  }
  mkdirSync(`artifacts/${app.id}`, { recursive: true });
  writeFileSync(`artifacts/${app.id}/playdiff.patch`, e.patch);
  writeFileSync(`artifacts/${app.id}/decision.json`, JSON.stringify(d, null, 2) + "\n");
  results[app.id] = { decision: d.id, test: e.test.path, testHash: e.test.hash, patchHash: e.patchHash };
}

// ---- Integrity checks -----------------------------------------------------------
const exported = [exp.patch, exp.test.content, exp.undoModule?.content ?? ""].join("\n");
const forbidden = [/from\s+["'][^"']*playdiff/i, /FIREWORKS/i, /api\.fireworks\.ai/i, /\/src\/studio|\/server\//];
const leaks = forbidden.filter((re) => re.test(exported)).map(String);
steps.push({
  name: "exported code has no PlayDiff UI or Fireworks dependency",
  expect: "pass",
  ok: leaks.length === 0,
  detail: leaks.join(", ") || "clean",
  ms: 0,
});
const regenerated = generateDecisionTest(decision);
steps.push({ name: "test is reproducible (same hash on regeneration)", expect: "pass", ok: regenerated.hash === exp.test.hash, detail: exp.test.hash, ms: 0 });

// ---- Write artifacts --------------------------------------------------------------
mkdirSync("artifacts/pitlane", { recursive: true });
writeFileSync("artifacts/pitlane/playdiff.patch", exp.patch);
writeFileSync("artifacts/pitlane/decision.json", JSON.stringify(decision, null, 2) + "\n");
writeFileSync("artifacts/pitlane/manifest.json", JSON.stringify(exp.manifest, null, 2) + "\n");
writeFileSync(join("artifacts/pitlane", exp.test.path.split("/").pop()!), exp.test.content);
const summary = {
  ok: steps.every((s) => s.ok),
  decision: decision.id,
  testPath: exp.test.path,
  testHash: exp.test.hash,
  patchHash: exp.patchHash,
  policyHash: exp.policyHash,
  proposalSearch: { tried: repair.result.tried, size: repair.result.maxSizeSearched, ms: Math.round(repair.result.elapsedMs) },
  steps,
  ...results,
  node: process.version,
  platform: process.platform,
};
writeFileSync("artifacts/verify-export.json", JSON.stringify(summary, null, 2) + "\n");
for (const s of steps) console.log(`${s.ok ? "PASS" : "FAIL"}  ${s.name}${s.ms ? `  (${s.ms} ms)` : ""}`);
if (!summary.ok) {
  for (const s of steps.filter((x) => !x.ok)) console.log(`\n--- ${s.name}\n${s.detail}`);
  process.exit(1);
}
console.log(`\nPatch verified. Artifacts in artifacts/pitlane/. Test ${exp.test.path} sha256 ${exp.test.hash.slice(0, 12)}`);
void existsSync;
