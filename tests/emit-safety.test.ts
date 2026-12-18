/**
 * Decision files are untrusted input, and the exporters turn them into source
 * code that a developer then runs. A decision's hash is only a checksum, so
 * every forged decision here carries a valid one.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/engine/hash.ts";
import { PITLANE_ADAPTER_VERSION } from "../src/adapters/pitlane/adapter.ts";
import { DEFAULT_SPACE, initialState } from "../src/adapters/pitlane/model.ts";
import { validatePitInner } from "../src/adapters/pitlane/schema.ts";
import { finalizeDecision, parseDecision, type Decision } from "../src/export/decision.ts";
import { CALENDAR_ADAPTER_VERSION } from "../src/adapters/calendar/adapter.ts";
import { calExport } from "../src/adapters/calendar/export.ts";
import { calInitial } from "../src/adapters/calendar/model.ts";
import { validateCalendarInner } from "../src/adapters/calendar/schema.ts";
import { CART_ADAPTER_VERSION } from "../src/adapters/cart/adapter.ts";
import { cartExport } from "../src/adapters/cart/export.ts";
import { cartInitial } from "../src/adapters/cart/model.ts";
import { validateCartInner } from "../src/adapters/cart/schema.ts";
import { emitNativeTest } from "../src/adapters/excalidraw/emit.ts";
import { FIVE_SHAPES } from "../src/adapters/excalidraw/scenes.ts";
import { validateExcalidrawInner } from "../src/adapters/excalidraw/schema.ts";

function forge(id: string, version: string, parts: Pick<Decision, "initial" | "actions" | "assertions">): Decision {
  return finalizeDecision({
    revision: 1,
    supersedes: null,
    adapter: { id, version },
    requirement: "looks innocent",
    choice: { kind: "neither", candidateId: null },
    candidates: [],
    selected: null,
    rule: null,
    provenance: { mode: "local", source: "authored", requestedModel: null, returnedModel: null, generationMs: null, note: "" },
    baseFiles: {},
    testHash: null,
    createdAt: "2026-12-17",
    ...parts,
  });
}

const payload = `60); globalThis.pwned = true; (0`;
const shift = { type: "shiftFromHere", actor: "You", id: "occ-2", deltaMin: 60 };
const checkout = { type: "checkout", actor: "You" };

describe("calendar", () => {
  const make = (actions: unknown[], path = "occ-2.start") =>
    forge("calendar", CALENDAR_ADAPTER_VERSION, { initial: calInitial(), actions, assertions: [{ path, expected: 1 }] });
  const read = (d: Decision) => parseDecision(JSON.stringify(d), d.adapter, validateCalendarInner);
  const evil = [
    ["code in deltaMin", [{ ...shift, deltaMin: payload }]],
    ["code in start", [{ type: "reschedule", actor: "You", id: "occ-3", start: payload }, shift]],
  ] as const;

  it.each(evil)("rejects %s at import", (_name, actions) => {
    expect(read(make([...actions]))).toMatchObject({ ok: false });
  });
  it.each(evil)("refuses to emit %s even without the import check", (_name, actions) => {
    expect(() => calExport({}, make([...actions]), null)).toThrow(/times must be integers/);
  });
  it("still accepts and emits a legitimate decision", () => {
    const d = make([shift]);
    expect(read(d)).toMatchObject({ ok: true });
    expect(calExport({}, d, null).test.content).toContain('shiftFromHere(s, "occ-2", 60);');
  });
});

describe("cart", () => {
  const make = (path: string) => forge("cart", CART_ADAPTER_VERSION, { initial: cartInitial(), actions: [checkout], assertions: [{ path, expected: 1 }] });
  const read = (d: Decision) => parseDecision(JSON.stringify(d), d.adapter, validateCartInner);
  const paths = ["receipt.total); globalThis.pwned = true; (0", "receipt.constructor", "receipt.__proto__", "total\nglobalThis.pwned = true"];

  it.each(paths)("rejects assertion path %j at import", (path) => {
    expect(read(make(path))).toMatchObject({ ok: false });
  });
  it.each(paths.filter((p) => p !== "receipt.__proto__"))("refuses to emit assertion path %j", (path) => {
    expect(() => cartExport({}, make(path), null)).toThrow(/unknown receipt field/);
  });
  it("rejects a malformed action", () => {
    expect(
      read(forge("cart", CART_ADAPTER_VERSION, { initial: cartInitial(), actions: [{ type: "exec" }], assertions: [{ path: "receipt.total", expected: 1 }] })),
    ).toMatchObject({ ok: false });
  });
  it("still accepts and emits a legitimate decision", () => {
    const d = make("receipt.total");
    expect(read(d)).toMatchObject({ ok: true });
    expect(cartExport({}, d, null).test.content).toContain('expect(receipt.total, "total").toBe(1);');
  });
});

describe("excalidraw", () => {
  const header = (requirement: string, rule: string | null) => {
    const src = emitNativeTest({ id: "a".repeat(64), requirement, initial: FIVE_SHAPES, expectedIds: [], rule });
    return src.slice(src.indexOf("// Decision"), src.indexOf("unmountComponent();"));
  };
  /** Executes the emitted comment block. It must contain no live code at all. */
  const runs = (source: string) => {
    const g = globalThis as { pwned?: boolean };
    delete g.pwned;
    new Function(source)();
    return g.pwned === true;
  };
  const breaks = [
    ["LF", "\n"],
    ["CR", "\r"],
    ["U+2028", "\u2028"],
    ["U+2029", "\u2029"],
  ] as const;

  it.each(breaks)("a requirement containing %s stays inside its comment", (_name, br) => {
    expect(runs(header(`x${br}globalThis.pwned = true;//`, null))).toBe(false);
  });
  it.each(breaks)("a rule containing %s stays inside its comment", (_name, br) => {
    expect(runs(header("x", `x${br}globalThis.pwned = true;//`))).toBe(false);
  });

  it("emits byte-for-byte the native test recorded in the upstream evidence", () => {
    const ev = JSON.parse(readFileSync("artifacts/excalidraw/evidence.json", "utf8")) as {
      decision: { id: string; requirement: string; approvedLabels: string[]; confirmedRule: string };
      nativeTest: { sha256: string };
    };
    const expectedIds = FIVE_SHAPES.elements
      .filter((e) => ev.decision.approvedLabels.includes(e.label))
      .map((e) => e.id)
      .sort();
    const src = emitNativeTest({
      id: ev.decision.id,
      requirement: ev.decision.requirement,
      initial: FIVE_SHAPES,
      expectedIds,
      rule: ev.decision.confirmedRule,
    });
    expect(sha256Hex(src)).toBe(ev.nativeTest.sha256);
  });

  const read = (initial: unknown, actions: unknown[], expected: unknown) => {
    const d = forge("excalidraw", "v", { initial, actions, assertions: [{ path: "selected", expected }] });
    return parseDecision(JSON.stringify(d), d.adapter, validateExcalidrawInner);
  };
  const probe = { type: "selectSimilar", actor: "You" };
  it("accepts a legitimate scene", () => {
    expect(read(FIVE_SHAPES, [probe], ["el-1"])).toMatchObject({ ok: true });
  });
  it.each([
    ["a scene with a malformed shape", { elements: [null], selected: [], nextId: 1 }, [probe], ["el-1"]],
    ["an unknown action", FIVE_SHAPES, [{ type: "exec" }], ["el-1"]],
    ["a selection that is not a list", FIVE_SHAPES, [probe], 7],
  ])("rejects %s", (_name, initial, actions, expected) => {
    expect(read(initial, actions as unknown[], expected)).toMatchObject({ ok: false });
  });
});

describe("pitlane", () => {
  const read = (path: string) => {
    const d = forge("pitlane", PITLANE_ADAPTER_VERSION, {
      initial: initialState(DEFAULT_SPACE),
      actions: [{ type: "undo", actor: "You" }],
      assertions: [{ path, expected: "x" }],
    });
    return parseDecision(JSON.stringify(d), d.adapter, validatePitInner);
  };
  it.each(["car-07.bogus", "no-such-object.position", "nodot", "car-07.paint.extra"])("rejects assertion path %j at import", (path) => {
    expect(read(path)).toMatchObject({ ok: false });
  });
  it.each(["car-07.position", "car-07.paint"])("accepts assertion path %j", (path) => {
    expect(read(path)).toMatchObject({ ok: true });
  });
});

describe("decision identity", () => {
  const selected = { id: "C", label: "Version C", hash: "c".repeat(64) };
  const base = forge("pitlane", PITLANE_ADAPTER_VERSION, {
    initial: initialState(DEFAULT_SPACE),
    actions: [{ type: "undo", actor: "You" }],
    assertions: [{ path: "car-07.paint", expected: "orange" }],
  });
  const read = (d: Decision) => parseDecision(JSON.stringify(d), d.adapter, validatePitInner);
  const kept = (() => {
    const { id: _id, schema: _schema, ...draft } = base;
    return finalizeDecision({ ...draft, choice: { kind: "candidate", candidateId: "C" }, selected });
  })();

  it("accepts a neither decision after a repair attached its implementation", () => {
    expect(read({ ...base, selected, testHash: "d".repeat(64) })).toMatchObject({ ok: true, decision: { id: base.id, selected } });
  });
  it("still rejects a repaired neither decision whose answer was changed", () => {
    expect(read({ ...base, selected, assertions: [{ path: "car-07.paint", expected: "blue" }] })).toMatchObject({
      ok: false,
      error: "Decision content does not match its hash.",
    });
  });
  it("still rejects a Keep decision whose selected implementation was changed", () => {
    expect(read(kept)).toMatchObject({ ok: true });
    expect(read({ ...kept, selected: { ...selected, hash: "e".repeat(64) } })).toMatchObject({ ok: false, error: "Decision content does not match its hash." });
  });
});
