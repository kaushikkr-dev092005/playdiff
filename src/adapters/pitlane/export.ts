import { sha256Hex } from "../../engine/hash.ts";
import type { Decision } from "../../export/decision.ts";
import { unifiedPatch, type FileChange } from "../../export/patch.ts";
import type { Expr } from "../../policies/language.ts";
import { emitUndoModule, policyHash, UNDO_MODULE_PATH } from "./emit.ts";
import type { PitAction, PitState } from "./model.ts";
import { asPit } from "./schema.ts";

/** Files of the documented clean base in examples/pitlane-app. */
export const PITLANE_BASE_PATHS = [
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "src/types.ts",
  "src/board.ts",
  "src/undo.ts",
  "tests/baseline.test.ts",
] as const;

export function decisionTestPath(d: Pick<Decision, "id">): string {
  return `tests/playdiff/decision-${d.id.slice(0, 12)}.test.ts`;
}

const lit = (v: unknown) => JSON.stringify(v);

/**
 * Trusted template for a readable Vitest test. Expected values come only from
 * the approved observation stored in the decision. The test imports the
 * target through the app's stable public functions, so any Undo
 * implementation can be swapped in without editing the test.
 */
export function generateDecisionTest(d: Decision): { path: string; content: string; hash: string } {
  const { initial, actions } = asPit(d.initial, d.actions);
  const steps = actions.map((a: PitAction) => "  " + lit(a) + ",").join("\n");
  const start = (initial as PitState).base.map((o) => "  " + lit(o) + ",").join("\n");
  const byObject = new Map<string, { field: string; expected: unknown }[]>();
  for (const a of d.assertions) {
    const dot = a.path.lastIndexOf(".");
    const id = a.path.slice(0, dot);
    if (!byObject.has(id)) byObject.set(id, []);
    byObject.get(id)!.push({ field: a.path.slice(dot + 1), expected: a.expected });
  }
  const checks: string[] = [];
  let k = 0;
  for (const [id, fields] of byObject) {
    const v = `obj${k++}`;
    checks.push(`    const ${v} = after.objects.find((o) => o.id === ${lit(id)});`);
    checks.push(`    expect(${v}, ${lit(`object ${id} exists`)}).toBeDefined();`);
    for (const f of fields)
      checks.push(`    expect(${v}?.${f.field === "position" ? "position" : "paint"}, ${lit(`${id} ${f.field}`)}).toEqual(${lit(f.expected)});`);
  }
  const content = `// PlayDiff decision test. Generated from a trusted template.
// The expected values were approved by a person in PlayDiff; they were not
// computed by the code under test. Do not edit: supersede the decision instead.
import { describe, expect, it } from "vitest";
import { observe, run } from "../../src/board";
import type { Action, BoardObject } from "../../src/types";

export const DECISION_ID = ${lit(d.id)};
export const REQUIREMENT = ${lit(d.requirement)};
export const RULE = ${lit(d.rule?.text ?? null)};

const START: BoardObject[] = [
${start}
];

const ACTIONS: Action[] = [
${steps}
];

describe(${lit(`PlayDiff decision ${d.id.slice(0, 12)} (revision ${d.revision})`)}, () => {
  it(${lit("keeps the approved result after Undo")}, () => {
    const after = observe(run(START, ACTIONS));
${checks.join("\n")}
  });
});
`;
  return { path: decisionTestPath(d), content, hash: sha256Hex(content) };
}

export type PitlaneExport = {
  patch: string;
  patchHash: string;
  test: { path: string; content: string; hash: string };
  undoModule: { path: string; content: string; changed: boolean } | null;
  policyHash: string | null;
  manifest: Record<string, unknown>;
  staleBase: string[];
};

export function buildPitlaneExport(base: Record<string, string>, d: Decision, expr: Expr | null, generator = "PlayDiff 0.1.0"): PitlaneExport {
  const test = generateDecisionTest(d);
  const changes: FileChange[] = [{ path: test.path, before: base[test.path] ?? null, after: test.content }];
  let undoModule: PitlaneExport["undoModule"] = null;
  if (expr) {
    const content = emitUndoModule(expr);
    const before = base[UNDO_MODULE_PATH] ?? null;
    undoModule = { path: UNDO_MODULE_PATH, content, changed: before !== content };
    if (before !== content) changes.push({ path: UNDO_MODULE_PATH, before, after: content });
  }
  const patch = unifiedPatch(changes);
  const baseHashes = Object.fromEntries(PITLANE_BASE_PATHS.map((p) => [p, base[p] === undefined ? "missing" : sha256Hex(base[p]!)]));
  const staleBase = Object.entries(d.baseFiles)
    .filter(([p, h]) => baseHashes[p] !== h)
    .map(([p]) => p);
  const manifest = {
    schema: "playdiff.manifest/1",
    generator,
    adapter: d.adapter,
    decision: { id: d.id, revision: d.revision, choice: d.choice, rule: d.rule },
    base: { root: "examples/pitlane-app", files: baseHashes },
    outputs: {
      patch: "playdiff.patch",
      test: test.path,
      fixture: `playdiff/decision-${d.id.slice(0, 12)}.json`,
      policyModule: undoModule ? UNDO_MODULE_PATH : null,
    },
    hashes: { test: test.hash, patch: sha256Hex(patch), policy: expr ? policyHash(expr) : null },
    provenance: d.provenance,
    verify: ["npm ci", "git apply --check playdiff.patch", "git apply playdiff.patch", "npm run typecheck", "npm test"],
  };
  return { patch, patchHash: sha256Hex(patch), test, undoModule, policyHash: expr ? policyHash(expr) : null, manifest, staleBase };
}
