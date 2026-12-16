import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_SPACE, type PitAction } from "../src/adapters/pitlane/model.ts";
import { AUTHORED_PAIR, constantImpostor, SELECTIVE_UNDO } from "../src/adapters/pitlane/policies.ts";
import { asCandidates, checkProgram, decisionCase, discover, makePitDecision, repairLocally } from "../src/adapters/pitlane/session.ts";
import { consistentRules, PIT_RULES } from "../src/adapters/pitlane/checks.ts";
import { buildVariant, defaultBattery, identityParams, runVariant } from "../src/adapters/pitlane/variants.ts";
import { canonicalJson } from "../src/engine/canonical.ts";
import { PITLANE_BASE_PATHS } from "../src/adapters/pitlane/export.ts";

const base = Object.fromEntries(PITLANE_BASE_PATHS.map((p) => [p, readFileSync(`examples/pitlane-app/${p}`, "utf8")]));
const left = DEFAULT_SPACE.positionSlots[0]!.at;

function neitherDecision() {
  const d = discover(DEFAULT_SPACE, AUTHORED_PAIR);
  const actions = d.featured!.actions as PitAction[];
  const assertions = [
    { path: "car-07.position", expected: left },
    { path: "car-07.paint", expected: "orange" },
  ];
  return makePitDecision({
    requirement: "Add Undo to my shared design board.",
    initial: d.initial,
    actions,
    assertions,
    choice: { kind: "neither", candidateId: null },
    candidates: AUTHORED_PAIR,
    selected: null,
    rule: null,
    provenance: { mode: "local", source: "local-search", requestedModel: null, returnedModel: null, generationMs: null, note: "test" },
    base,
    now: "2026-12-15T00:00:00.000Z",
  });
}

describe("Neither → test → repair", () => {
  it("A and B fail the demonstrated correction with field-level failures", () => {
    const dec = neitherDecision();
    const c = decisionCase(dec);
    const a = checkProgram(DEFAULT_SPACE, [c], AUTHORED_PAIR[0]!.expr);
    const b = checkProgram(DEFAULT_SPACE, [c], AUTHORED_PAIR[1]!.expr);
    expect(a.valid && !a.pass && a.firstFailure!.failures.map((f) => f.path)).toEqual(["car-07.position", "car-07.paint"]);
    expect(b.valid && !b.pass && b.firstFailure!.failures.map((f) => f.path)).toEqual(["car-07.paint"]);
  });

  it("local policy search proposes selective undo and it passes", () => {
    const dec = neitherDecision();
    const r = repairLocally(DEFAULT_SPACE, [dec]);
    expect(r.proposal).not.toBeNull();
    expect(canonicalJson(r.proposal!.expr)).toBe(canonicalJson(SELECTIVE_UNDO));
    expect(r.constraints).toBe(31);
  });

  it("offers matching rules without applying them", () => {
    const dec = neitherDecision();
    const rules = consistentRules(dec.initial as never, dec.actions as never, dec.assertions);
    expect(rules.map((r) => r.id)).toEqual(["undo-own-latest-keep-others"]);
  });

  it("a hardcoded impostor passes the opening frame and fails fresh inputs; C passes them", () => {
    const dec = neitherDecision();
    const impostor = constantImpostor(left, "orange");
    const C = asCandidates([{ id: "C", label: "C", assumption: "", expr: SELECTIVE_UNDO }])[0]!;
    const original = buildVariant(DEFAULT_SPACE, dec.initial as never, dec.actions as never, dec.assertions, identityParams(), null, "orig");
    expect("error" in original).toBe(false);
    if ("error" in original) return;
    const o = runVariant(original, "original", [impostor, C]);
    expect(o.results.map((r) => r.pass)).toEqual([true, true]);
    const rule = PIT_RULES[0]!;
    let impostorFailures = 0;
    for (const v of defaultBattery(DEFAULT_SPACE, rule)) {
      const vc = buildVariant(DEFAULT_SPACE, dec.initial as never, dec.actions as never, dec.assertions, v.params, rule, v.name);
      if ("error" in vc) throw new Error(vc.error);
      const r = runVariant(vc, v.name, [impostor, C]);
      expect(r.results[1]!.pass, v.name).toBe(true);
      if (!r.results[0]!.pass) impostorFailures++;
    }
    expect(impostorFailures).toBeGreaterThanOrEqual(2);
  });

  it("structural variants require a confirmed rule", () => {
    const dec = neitherDecision();
    const v = buildVariant(DEFAULT_SPACE, dec.initial as never, dec.actions as never, dec.assertions, { ...identityParams(), othersFirst: true }, null, "x");
    expect("error" in v).toBe(true);
  });

  it("reports conflicting decisions as unsatisfiable instead of rewriting them", () => {
    const dec = neitherDecision();
    const conflicting = { ...dec, id: "f".repeat(64), assertions: [{ path: "car-07.paint", expected: "blue" }] };
    const r = repairLocally(DEFAULT_SPACE, [dec, conflicting], { maxSize: 6, timeBudgetMs: 3000 });
    expect(r.proposal).toBeNull();
  });
});
