import { describe, expect, it } from "vitest";
import { verifyWitness } from "../src/engine/explore.ts";
import { findAmbiguity, type AmbiguityArgs } from "../src/policies/ambiguity.ts";
import { checkAll } from "../src/export/assertions.ts";
import { createPitlaneAdapter } from "../src/adapters/pitlane/adapter.ts";
import { pitObservable } from "../src/adapters/pitlane/checks.ts";
import { UNDO_LANGUAGE } from "../src/adapters/pitlane/language.ts";
import { DEFAULT_SPACE, type PitAction, type PitObservation, type PitState } from "../src/adapters/pitlane/model.ts";
import { SELECTIVE_UNDO, toCandidates } from "../src/adapters/pitlane/policies.ts";
import { baseline } from "../src/adapters/pitlane/session.ts";
import { canonicalJson } from "../src/engine/canonical.ts";

const adapter = createPitlaneAdapter(DEFAULT_SPACE);
const initial = adapter.initial(1);
const [left, right] = DEFAULT_SPACE.positionSlots;
const demo = {
  id: "demo",
  label: "Mira's paint survives my Undo",
  initial,
  actions: [
    { type: "setPosition", actor: "You", objectId: "car-07", value: right!.at },
    { type: "setPaint", actor: "Mira", objectId: "car-07", value: "orange" },
    { type: "undo", actor: "You" },
  ] as PitAction[],
  assertions: [
    { path: "car-07.position", expected: left!.at },
    { path: "car-07.paint", expected: "orange" },
  ],
};
const cases = [demo, ...baseline(DEFAULT_SPACE)];
const run = (over: Partial<AmbiguityArgs<PitState, PitAction, PitObservation>> = {}) =>
  findAmbiguity<PitState, PitAction, PitObservation>({
    adapter,
    observable: pitObservable,
    language: UNDO_LANGUAGE,
    cases,
    chosen: SELECTIVE_UNDO,
    initial,
    search: { maxEdits: 4, nodeCap: 20000 },
    timeBudgetMs: 60_000,
    ...over,
  });

describe("findAmbiguity", () => {
  it("finds a rule that passes the demonstration and the baseline but behaves differently", async () => {
    const r = await run();
    expect(r.kind).toBe("found");
    if (r.kind !== "found") return;
    const program = { kind: "policy" as const, expr: r.rival };
    expect(checkAll(adapter, pitObservable, cases, program).pass).toBe(true);
    const both = toCandidates([
      { id: "chosen", label: "", expr: SELECTIVE_UNDO },
      { id: "rival", label: "", expr: r.rival },
    ]);
    const v = verifyWitness(adapter, both, initial, r.actions);
    expect(v.disagree).toBe(true);
    expect(v.outcomes.every((o) => o.status === "ok")).toBe(true);
  });

  it("is deterministic", async () => {
    const [a, b] = [await run(), await run()];
    const strip = (r: typeof a) => (r.kind === "found" ? { rival: r.rival, actions: r.actions } : r);
    expect(canonicalJson(strip(a))).toBe(canonicalJson(strip(b)));
  });

  it("stops offering a rival once its trace has been decided in the chosen rule's favor", async () => {
    const first = await run();
    if (first.kind !== "found") throw new Error("expected a rival");
    const chosenOnly = verifyWitness(adapter, toCandidates([{ id: "c", label: "", expr: SELECTIVE_UNDO }]), initial, first.actions).outcomes[0]!;
    if (chosenOnly.status !== "ok") throw new Error("chosen rule failed on the trace");
    const answered = {
      id: "follow-up",
      label: "",
      initial,
      actions: first.actions,
      assertions: pitObservable.paths(chosenOnly.observed).map((path) => ({ path, expected: pitObservable.read(chosenOnly.observed, path) })),
    };
    const next = await run({ cases: [...cases, answered] });
    if (next.kind === "found") expect(canonicalJson(next.rival)).not.toBe(canonicalJson(first.rival));
    else expect(next.complete).toBe(true);
  });

  it("reports a complete negative when nothing within the bound can differ", async () => {
    expect(await run({ maxSize: 5 })).toMatchObject({ kind: "none", complete: true, maxSize: 5 });
  });

  it("reports an incomplete negative when it runs out of time", async () => {
    let now = 0;
    expect(await run({ timeBudgetMs: 5, clock: () => (now += 10) })).toMatchObject({ kind: "none", complete: false });
  });

  it("stops when cancelled", async () => {
    expect(await run({ signal: { aborted: true } })).toMatchObject({ kind: "none", compared: 0, complete: false });
  });

  it("yields to the caller while it works", async () => {
    let pauses = 0;
    let now = 0;
    await run({ clock: () => (now += 30), timeBudgetMs: 1e9, maxSize: 6, pause: async () => void pauses++ });
    expect(pauses).toBeGreaterThan(5);
  });
});
