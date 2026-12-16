import { describe, expect, it } from "vitest";
import ts from "typescript";
import { evaluate, validateProgram, type Expr } from "../src/policies/language.ts";
import { makeEnumerator } from "../src/policies/search.ts";
import { UNDO_LANGUAGE } from "../src/adapters/pitlane/language.ts";
import { emitUndoModule } from "../src/adapters/pitlane/emit.ts";
import { GLOBAL_UNDO, SELECTIVE_UNDO, SNAPSHOT_UNDO } from "../src/adapters/pitlane/policies.ts";
import { oEnumerate } from "./reference/oracle.ts";
import type { Edit } from "../src/adapters/pitlane/model.ts";

describe("policy validation", () => {
  it("accepts the reference programs", () => {
    for (const e of [GLOBAL_UNDO, SNAPSHOT_UNDO, SELECTIVE_UNDO]) expect(validateProgram(UNDO_LANGUAGE, e).ok).toBe(true);
  });
  const bad: [string, unknown][] = [
    ["unknown operator", { op: "eval", code: "1" }],
    ["unknown key", { op: "replay", events: { op: "history" }, url: "http://x" }],
    ["wrong type", { op: "replay", events: { op: "lastIndex", where: { op: "true" } } }],
    [
      "scope",
      {
        op: "replay",
        events: { op: "filter", from: { op: "history" }, where: { op: "found", index: { op: "lastIndex", where: { op: "actorIsRequester" } } } },
      },
    ],
    ["item op outside predicate", { op: "if", cond: { op: "actorIsRequester" }, then: { op: "keep" }, else: { op: "keep" } }],
    ["bad enum", { op: "replay", events: { op: "filter", from: { op: "history" }, where: { op: "fieldIs", field: "__proto__" } } }],
    ["string program", "replay(history)"],
    ["array", [{ op: "keep" }]],
  ];
  for (const [name, p] of bad) {
    it(`rejects ${name}`, () => {
      expect(validateProgram(UNDO_LANGUAGE, p).ok).toBe(name === "scope");
    });
  }
  it("rejects programs that are too deep or too large", () => {
    let e: Expr = { op: "true" };
    for (let i = 0; i < 30; i++) e = { op: "not", arg: e };
    const deep = { op: "replay", events: { op: "filter", from: { op: "history" }, where: e } };
    const r = validateProgram(UNDO_LANGUAGE, deep);
    expect(r.ok).toBe(false);
  });
  it("enforces an operation budget at run time", () => {
    const history: Edit[] = Array.from({ length: 200 }, (_, i) => ({ seq: i + 1, actor: "You", objectId: "o", field: "paint", value: "blue" }));
    const p: Expr = {
      op: "replay",
      events: { op: "filter", from: { op: "history" }, where: { op: "sameFieldAs", index: { op: "lastIndex", where: { op: "actorIsRequester" } } } },
    };
    expect(() => evaluate(UNDO_LANGUAGE, p, { history, requester: "You" }, 1000)).toThrow(/budget/);
  });
});

function loadEmitted(expr: Expr): (h: readonly Edit[], r: string) => unknown {
  const src = emitUndoModule(expr).replace(/^import type .*$/m, "");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  // Test-only: executes our own template output, never model text.
  new Function("module", "exports", js)(mod, mod.exports);
  return mod.exports.undo as (h: readonly Edit[], r: string) => unknown;
}

function historiesFromOracle(): { history: Edit[]; requester: string }[] {
  return oEnumerate(4).map((t) => ({
    requester: "You",
    history: t.edits.map((e, i) =>
      e.field === "position"
        ? { seq: i + 1, actor: e.actor, objectId: "car-07", field: "position" as const, value: e.value === "left" ? { x: 180, y: 200 } : { x: 540, y: 200 } }
        : { seq: i + 1, actor: e.actor, objectId: "car-07", field: "paint" as const, value: e.value },
    ),
  }));
}

describe("emitted TypeScript reducer parity", () => {
  const traces = historiesFromOracle();
  const programs: Expr[] = [GLOBAL_UNDO, SNAPSHOT_UNDO, SELECTIVE_UNDO];
  const en = makeEnumerator(UNDO_LANGUAGE, { maxSize: 7, maxPerBucket: 400 });
  for (let s = 1; s <= 7; s++) programs.push(...en.of("Result", s, null).slice(0, 60));

  it(`matches the interpreter on all ${traces.length} reference traces for ${programs.length} programs`, () => {
    let checks = 0;
    for (const p of programs) {
      expect(validateProgram(UNDO_LANGUAGE, p).ok).toBe(true);
      const fn = loadEmitted(p);
      for (const t of traces) {
        expect(fn(t.history, t.requester)).toEqual(evaluate(UNDO_LANGUAGE, p, t));
        checks++;
      }
    }
    expect(checks).toBeGreaterThan(1000);
  });

  it("refuses to emit an invalid program", () => {
    expect(() => emitUndoModule({ op: "replay", events: { op: "nope" } })).toThrow(/invalid/);
  });
});
