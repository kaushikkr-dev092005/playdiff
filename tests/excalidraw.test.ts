import { describe, expect, it } from "vitest";
import { explore } from "../src/engine/explore.ts";
import { checkCase } from "../src/export/assertions.ts";
import { canonicalJson } from "../src/engine/canonical.ts";
import { searchPrograms } from "../src/policies/search.ts";
import { validateProgram } from "../src/policies/language.ts";
import { createExcalidrawAdapter, selectSimilar } from "../src/adapters/excalidraw/adapter.ts";
import { SIMILAR_LANGUAGE } from "../src/adapters/excalidraw/language.ts";
import { DEFAULT_X_SPACE } from "../src/adapters/excalidraw/model.ts";
import { constantIdImpostor, X_AUTHORED } from "../src/adapters/excalidraw/policies.ts";
import { FIVE_SHAPES, heldOutScenes, probe, ruleCase, rulesConsistentWith, xBaseline, xObservable, X_RULES } from "../src/adapters/excalidraw/scenes.ts";
import { candidateFiles, emitNativeTest, labelsOf, registrationEdits } from "../src/adapters/excalidraw/emit.ts";
import { compileRule } from "../integrations/excalidraw/compile.ts";

const adapter = createExcalidrawAdapter(DEFAULT_X_SPACE);
const prog = (expr: unknown) => ({ kind: "policy" as const, expr: expr as never });
const [A, B] = X_AUTHORED;

describe("Excalidraw select-similar model", () => {
  it("finds the minimal separating scene (one extra shape) and labels it shortest", () => {
    const r = explore(
      adapter,
      X_AUTHORED.map((c) => ({ id: c.id, label: c.label, program: prog(c.expr) })),
      adapter.initial(1),
      { mode: "shortest", maxEdits: 3 },
    );
    expect(r.firstSeparatingDepth).toBe(2);
    expect(r.shortestProven).toBe(true);
    expect(adapter.describe(r.witnesses[0]!.actions[0]!)).toBe("You add a blue rectangle with a red outline");
  });

  it("reproduces the five-shape table: fill → R,F,T; outline → R,S,T", () => {
    expect(labelsOf(FIVE_SHAPES, selectSimilar(FIVE_SHAPES, prog(A!.expr)))).toEqual(["R", "F", "T"]);
    expect(labelsOf(FIVE_SHAPES, selectSimilar(FIVE_SHAPES, prog(B!.expr)))).toEqual(["R", "S", "T"]);
  });

  it("both candidates pass the baseline", () => {
    for (const c of X_AUTHORED) for (const b of xBaseline()) expect(checkCase(adapter, xObservable, b, prog(c.expr)).pass, `${c.id} ${b.id}`).toBe(true);
  });

  it("selecting only R and T suggests 'both'; R, F, S, T suggests 'either'", () => {
    const ids = (labels: string[]) => FIVE_SHAPES.elements.filter((e) => labels.includes(e.label)).map((e) => e.id);
    expect(rulesConsistentWith(FIVE_SHAPES, ids(["R", "T"])).map((r) => r.id)).toEqual(["same-fill-and-outline"]);
    expect(rulesConsistentWith(FIVE_SHAPES, ids(["R", "F", "S", "T"])).map((r) => r.id)).toEqual(["same-fill-or-outline"]);
    expect(rulesConsistentWith(FIVE_SHAPES, ids(["R", "D"]))).toEqual([]);
  });

  it("local search repairs to fill AND outline; constant-ID impostor fails fresh IDs", () => {
    const expected = FIVE_SHAPES.elements
      .filter((e) => ["R", "T"].includes(e.label))
      .map((e) => e.id)
      .sort();
    const decision = { id: "d", label: "d", initial: FIVE_SHAPES, actions: [probe()], assertions: [{ path: "selected", expected }] };
    const cases = [decision, ...xBaseline()];
    const r = searchPrograms(SIMILAR_LANGUAGE, (e) => cases.every((c) => checkCase(adapter, xObservable, c, prog(e)).pass), {
      maxSize: 6,
      maxTried: 10000,
      timeBudgetMs: 5000,
    });
    expect(r.found).toEqual({
      op: "select",
      where: {
        op: "and",
        args: [
          { op: "sameAs", field: "backgroundColor" },
          { op: "sameAs", field: "strokeColor" },
        ],
      },
    });
    const rule = X_RULES[0]!;
    const imp = constantIdImpostor(expected);
    expect(checkCase(adapter, xObservable, decision, imp.program).pass).toBe(true);
    let impFails = 0;
    for (const [i, h] of heldOutScenes().entries()) {
      const c = ruleCase(rule, `h${i}`, h.name, h.state);
      expect(checkCase(adapter, xObservable, c, prog(r.found)).pass, h.name).toBe(true);
      if (!checkCase(adapter, xObservable, c, imp.program).pass) impFails++;
    }
    expect(impFails).toBeGreaterThan(4);
  });

  it("compiled rule module matches the interpreter on every scene", () => {
    const exprs = [
      A!.expr,
      B!.expr,
      {
        op: "select",
        where: {
          op: "or",
          args: [
            { op: "sameAs", field: "backgroundColor" },
            { op: "not", arg: { op: "sameAs", field: "strokeColor" } },
          ],
        },
      },
    ];
    for (const e of exprs) {
      expect(validateProgram(SIMILAR_LANGUAGE, e).ok).toBe(true);
      const f = compileRule(e as never);
      for (const s of [FIVE_SHAPES, ...heldOutScenes().map((h) => h.state)]) {
        const ref = s.elements.find((x) => s.selected.includes(x.id));
        if (!ref) continue;
        for (const el of s.elements) {
          const interp = canonicalJson(selectSimilar({ ...s, selected: [ref.id] }, prog(e)).includes(el.id));
          if (el.id === ref.id || el.locked || el.isDeleted) continue;
          expect(canonicalJson(f(el, ref)), `${el.label}`).toBe(interp);
        }
      }
    }
  });

  it("registration edits need the upstream anchors", () => {
    const base = { types: '  | "selectAll"\n', index: 'export { actionSelectAll } from "./actionSelectAll";\n', en: '    "selectAll": "Select all",\n' };
    const r = registrationEdits(base);
    expect(r.types).toContain('"selectSimilar"');
    expect(() => registrationEdits({ ...base, types: "" })).toThrow(/anchor/);
    expect(Object.keys(candidateFiles(base, A!.expr))).toHaveLength(5);
    const t = emitNativeTest({ id: "a".repeat(64), requirement: "Select */ shapes", initial: FIVE_SHAPES, expectedIds: ["el-1", "el-4"], rule: null });
    expect(t).toContain('"expected": [\n      "R",\n      "T"\n    ]');
    expect(t).not.toMatch(/playdiff/i);
  });
});
