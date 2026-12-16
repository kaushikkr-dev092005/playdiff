import { describe, expect, it } from "vitest";
import { oEnumerate, oGlobal, oSelective, oSnapshot, oSoloExpected, oTable, type OEdit, type OView } from "./reference/oracle.ts";
import { runPitlaneBenchmark } from "../src/adapters/pitlane/benchmark.ts";
import { createPitlaneAdapter } from "../src/adapters/pitlane/adapter.ts";
import { DEFAULT_SPACE, type PitAction, type PitObservation } from "../src/adapters/pitlane/model.ts";
import { GLOBAL_UNDO, SELECTIVE_UNDO, SNAPSHOT_UNDO } from "../src/adapters/pitlane/policies.ts";
import { runTrace } from "../src/engine/execute.ts";
import { baselineCases, pitObservable } from "../src/adapters/pitlane/checks.ts";
import { checkAll } from "../src/export/assertions.ts";

const EXPECTED = [
  { edits: 1, solo: 2, twoActor: 0, abDiffer: 0, allDistinct: 0 },
  { edits: 2, solo: 4, twoActor: 8, abDiffer: 4, allDistinct: 2 },
  { edits: 3, solo: 8, twoActor: 48, abDiffer: 20, allDistinct: 10 },
  { edits: 4, solo: 16, twoActor: 224, abDiffer: 96, allDistinct: 48 },
];

const SLOT: Record<string, { x: number; y: number }> = Object.fromEntries(DEFAULT_SPACE.positionSlots.map((s) => [s.name, s.at]));
const adapter = createPitlaneAdapter(DEFAULT_SPACE);
const OBJ = DEFAULT_SPACE.objects[0]!.id;

function toActions(edits: readonly OEdit[]): PitAction[] {
  return [
    ...edits.map((e): PitAction =>
      e.field === "position"
        ? { type: "setPosition", actor: e.actor, objectId: OBJ, value: SLOT[e.value]! }
        : { type: "setPaint", actor: e.actor, objectId: OBJ, value: e.value },
    ),
    { type: "undo", actor: "You" },
  ];
}

function toView(o: PitObservation): OView {
  const obj = o.objects[0]!;
  const name = DEFAULT_SPACE.positionSlots.find((s) => s.at.x === obj.position.x && s.at.y === obj.position.y)!.name;
  return { position: name, paint: obj.paint };
}

describe("independent reference oracle", () => {
  it("reproduces the published table by itself", () => {
    const rows = [...oTable(4).entries()].map(([edits, r]) => ({ edits, ...r }));
    expect(rows).toEqual(EXPECTED);
  });

  it("matches the production explorer's exhaustive counts", () => {
    const bench = runPitlaneBenchmark();
    expect(bench.table).toEqual(EXPECTED);
    expect(bench.total).toMatchObject({ solo: 30, twoActor: 280, abDiffer: 120, allDistinct: 60 });
    expect(bench.cutShort).toBeNull();
    expect(bench.stats.probeNodes).toBe(310);
  });

  it("agrees with the production interpreter on every trace, per policy", () => {
    const traces = oEnumerate(4);
    expect(traces).toHaveLength(310);
    for (const t of traces) {
      const actions = toActions(t.edits);
      for (const [expr, ref] of [
        [GLOBAL_UNDO, oGlobal],
        [SNAPSHOT_UNDO, oSnapshot],
        [SELECTIVE_UNDO, oSelective],
      ] as const) {
        const r = runTrace(adapter, { initial: adapter.initial(1), actions }, { kind: "policy", expr });
        expect(r.outcome.status).toBe("ok");
        if (r.outcome.status === "ok") expect(toView(r.outcome.observed)).toEqual(ref(t.edits));
      }
    }
  });

  it("turns all 30 solo traces into baseline tests with independent expectations", () => {
    const solo = oEnumerate(4).filter((t) => t.solo);
    expect(solo).toHaveLength(30);
    const cases = baselineCases(DEFAULT_SPACE, 4);
    expect(cases).toHaveLength(30);
    const expectedSet = new Set(solo.map((t) => JSON.stringify([t.edits.map((e) => [e.field, e.value]), oSoloExpected(t.edits)])));
    for (const c of cases) {
      const edits = c.actions.filter((a) => a.type !== "undo") as Exclude<PitAction, { type: "undo" }>[];
      const asOracle = edits.map((e) => [
        e.type === "setPosition" ? "position" : "paint",
        e.type === "setPosition" ? DEFAULT_SPACE.positionSlots.find((s) => s.at.x === e.value.x)!.name : e.value,
      ]);
      const pos = c.assertions.find((a) => a.path.endsWith(".position"))!.expected as { x: number };
      const paint = c.assertions.find((a) => a.path.endsWith(".paint"))!.expected;
      const view = { position: DEFAULT_SPACE.positionSlots.find((s) => s.at.x === pos.x)!.name, paint };
      expect(expectedSet.has(JSON.stringify([asOracle, view]))).toBe(true);
    }
    for (const expr of [GLOBAL_UNDO, SNAPSHOT_UNDO, SELECTIVE_UNDO]) {
      expect(checkAll(adapter, pitObservable, cases, { kind: "policy", expr }).pass).toBe(true);
    }
    // All three agree on every solo trace (per trace, not just by count).
    for (const t of solo) expect(new Set([oGlobal(t.edits), oSnapshot(t.edits), oSelective(t.edits)].map((v) => JSON.stringify(v))).size).toBe(1);
  });
});

describe("edge cases", () => {
  const run = (actions: PitAction[], expr = SELECTIVE_UNDO, space = DEFAULT_SPACE) => {
    const a = createPitlaneAdapter(space);
    return runTrace(a, { initial: a.initial(1), actions }, { kind: "policy", expr }).outcome;
  };
  const right = DEFAULT_SPACE.positionSlots[1]!.at;
  const left = DEFAULT_SPACE.positionSlots[0]!.at;

  it("rejects Undo with an empty history as an illegal probe", () => {
    expect(run([{ type: "undo", actor: "You" }]).status).toBe("invalid");
  });

  it("treats Undo with no own edits as a no-op inside the policy (missing index)", () => {
    const space = { ...DEFAULT_SPACE, probeActors: ["You", "Mira"] };
    const a = createPitlaneAdapter(space);
    const initial = a.initial(1);
    const state = a.step(initial, { type: "setPaint", actor: "Mira", objectId: OBJ, value: "orange" }, { kind: "policy", expr: SNAPSHOT_UNDO });
    // "You" has no edits: lastIndex is missing, prefix/removeAt leave the history unchanged.
    for (const expr of [SNAPSHOT_UNDO, SELECTIVE_UNDO]) {
      const after = a.step(state, { type: "undo", actor: "You" }, { kind: "policy", expr });
      expect(after.history).toHaveLength(1);
      expect(after.objects[0]!.paint).toBe("orange");
    }
  });

  it("rejects an unknown actor", () => {
    expect(
      run([
        { type: "setPaint", actor: "Ghost", objectId: OBJ, value: "orange" },
        { type: "undo", actor: "You" },
      ]).status,
    ).toBe("invalid");
  });

  it("handles repeated assignments and two actors on the same property", () => {
    const o = run([
      { type: "setPosition", actor: "You", objectId: OBJ, value: right },
      { type: "setPosition", actor: "Mira", objectId: OBJ, value: left },
      { type: "setPosition", actor: "Mira", objectId: OBJ, value: right },
      { type: "undo", actor: "You" },
    ]);
    expect(o.status === "ok" && o.observed.objects[0]!.position).toEqual(right);
  });

  it("keeps a second object independent", () => {
    const space = { ...DEFAULT_SPACE, objects: [...DEFAULT_SPACE.objects, { id: "car-12", label: "12", position: { x: 360, y: 320 }, paint: "orange" }] };
    const o = run(
      [
        { type: "setPaint", actor: "Mira", objectId: "car-12", value: "blue" },
        { type: "setPosition", actor: "You", objectId: OBJ, value: right },
        { type: "undo", actor: "You" },
      ],
      GLOBAL_UNDO,
      space,
    );
    expect(o.status).toBe("ok");
    if (o.status === "ok") {
      expect(o.observed.objects.find((x) => x.id === "car-12")!.paint).toBe("blue");
      expect(o.observed.objects.find((x) => x.id === OBJ)!.position).toEqual(left);
    }
  });

  it("distinguishes the same picture reached through different histories", () => {
    // Both reach (right, orange) before Undo, but Undo behaves differently.
    const h1: PitAction[] = [
      { type: "setPosition", actor: "You", objectId: OBJ, value: right },
      { type: "setPaint", actor: "Mira", objectId: OBJ, value: "orange" },
    ];
    const h2: PitAction[] = [
      { type: "setPaint", actor: "Mira", objectId: OBJ, value: "orange" },
      { type: "setPosition", actor: "You", objectId: OBJ, value: right },
    ];
    const pre1 = run([...h1, { type: "undo", actor: "You" }], GLOBAL_UNDO);
    const pre2 = run([...h2, { type: "undo", actor: "You" }], GLOBAL_UNDO);
    expect(pre1.status === "ok" && pre2.status === "ok").toBe(true);
    if (pre1.status === "ok" && pre2.status === "ok") expect(pre1.observed).not.toEqual(pre2.observed);
  });
});
